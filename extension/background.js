import { getFile, blobToBase64, recordUse } from "./db.js";
import { showSlots, replayInPage } from "./attach.js";

// Clicking the toolbar icon opens the side panel.
// The panel is opened from onClicked rather than with openPanelOnActionClick: true,
// because Chrome only grants activeTab (access to the current page) this way.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch((error) => console.error("PocketDrop: could not set side panel behavior", error));

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId })
    .catch((error) => console.error("PocketDrop: could not open the side panel", error));
});

const PART_BYTES = 6 * 1024 * 1024; // well under Chrome's 64 MB limit for one message
const ALL_SITES = { origins: ["*://*/*"] };
const closeIfIdle = () => globalThis.__pocketDrop?.closeIfIdle();
const isRestrictedError = (error) => /cannot access|missing host permission|chrome:\/\/|extensions gallery/i.test(error?.message || "");

// ---- Cross-tab / cross-window drag session ----
// Tracks one active card drag so it works when switching tabs, Chrome Split View panes,
// or other Chrome windows (including windows on another virtual desktop).
let activeDrag = null;
const endedSessions = new Set();
const handledSessions = new Set();

function remember(set, sessionId) {
  set.add(sessionId);
  if (set.size > 30) set.delete(set.values().next().value);
}

// Finds paired tabs when Chrome Split View is active (two tabs visible side by side).
async function withSplitSiblings(tabs) {
  const none = chrome.tabs.SPLIT_VIEW_ID_NONE;
  if (typeof none !== "number") return tabs;
  const splitIds = new Set(tabs.map((tab) => tab.splitViewId).filter((id) => typeof id === "number" && id !== none));
  if (!splitIds.size) return tabs;
  try {
    const all = await chrome.tabs.query({});
    const seen = new Set(tabs.map((tab) => tab.id));
    const result = [...tabs];
    for (const tab of all) {
      if (!seen.has(tab.id) && splitIds.has(tab.splitViewId)) {
        seen.add(tab.id);
        result.push(tab);
      }
    }
    return result;
  } catch {
    return tabs;
  }
}

async function runShowSlots(tabId, args) {
  try {
    return await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: showSlots,
      args,
      injectImmediately: true,
    });
  } catch (error) {
    if (isRestrictedError(error)) throw error;
    // A single restricted or broken subframe should not block injecting the main page.
    return chrome.scripting.executeScript({
      target: { tabId },
      func: showSlots,
      args,
      injectImmediately: true,
    });
  }
}

async function injectDragIntoTab(drag, tabId) {
  if (!tabId || drag.settled || activeDrag !== drag) return;
  if (drag.injectedTabs.has(tabId) || drag.pendingTabs.has(tabId)) return;
  drag.pendingTabs.add(tabId);
  try {
    const frames = await runShowSlots(tabId, [{ ...drag.record, mode: "drag", sessionId: drag.id }]);
    if (drag.settled || activeDrag !== drag) {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: closeIfIdle,
        injectImmediately: true,
      }).catch(() => {});
      return;
    }
    if (frames.find((frame) => frame.frameId === 0)?.result) {
      drag.injectedTabs.add(tabId);
    } else if (tabId === drag.originTabId) {
      drag.originError = "PocketDrop hit a problem on this page. Use Download for now, and report which site it was.";
    }
  } catch (error) {
    if (tabId === drag.originTabId) {
      console.warn(error);
      drag.originError = drag.allowAllSites
        ? "Chrome doesn't let extensions add files to this page. Open the form or chat first."
        : "Chrome blocked this because website access is off. Press Allow access, then try again.";
    }
  } finally {
    drag.pendingTabs.delete(tabId);
  }
}

async function cleanupDrag(drag, exceptTabId = null) {
  drag.settled = true;
  if (activeDrag === drag) activeDrag = null;
  const targets = [...drag.injectedTabs].filter((tabId) => tabId !== exceptTabId);
  await Promise.allSettled(targets.map((tabId) =>
    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: closeIfIdle,
      injectImmediately: true,
    }).catch(() => {}),
  ));
}

async function startDragSession({ sessionId, record, originWindowId }, sender) {
  if (!sessionId || endedSessions.has(sessionId)) return { skipped: true };
  if (activeDrag && activeDrag.id !== sessionId) await cleanupDrag(activeDrag);

  const allowAllSites = await chrome.permissions.contains(ALL_SITES);
  let originTabId = sender.tab?.id ?? null;
  if (originTabId === null && originWindowId !== undefined && originWindowId !== null) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, windowId: originWindowId });
      originTabId = tab?.id ?? null;
    } catch {
      originTabId = null;
    }
  }
  if (originTabId === null) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      originTabId = tab?.id ?? null;
    } catch {
      originTabId = null;
    }
  }

  const drag = {
    id: sessionId,
    record,
    originTabId,
    allowAllSites,
    injectedTabs: new Set(),
    pendingTabs: new Set(),
    handled: false,
    handledTabId: null,
    settled: false,
    originError: "",
    port: null,
    starting: null,
  };
  activeDrag = drag;

  drag.starting = (async () => {
    const tasks = [];
    // Inject the origin tab first so the current page responds immediately.
    if (originTabId !== null) tasks.push(injectDragIntoTab(drag, originTabId));
    if (allowAllSites && !drag.settled) {
      const activeTabs = await chrome.tabs.query({ active: true });
      const targets = await withSplitSiblings(activeTabs);
      for (const tab of targets) {
        if (tab.id !== originTabId) tasks.push(injectDragIntoTab(drag, tab.id));
      }
    }
    await Promise.allSettled(tasks);
  })();

  await drag.starting;
  return {
    sessionId,
    allowAllSites,
    injectedCount: drag.injectedTabs.size,
    originError: drag.originError,
  };
}

// Keep injecting on the fly if the user switches tabs (Ctrl+Tab / tab hover)
// or switches Chrome windows / virtual desktops (Alt+Tab / Win+Ctrl+Arrows) mid-drag.
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  const drag = activeDrag;
  if (!drag || drag.settled || !drag.allowAllSites) return;
  injectDragIntoTab(drag, tabId);
  chrome.tabs.query({ windowId, active: true })
    .then(withSplitSiblings)
    .then((tabs) => {
      if (activeDrag !== drag || drag.settled) return;
      for (const tab of tabs) injectDragIntoTab(drag, tab.id);
    })
    .catch(() => {});
});

chrome.windows.onFocusChanged.addListener((windowId) => {
  const drag = activeDrag;
  if (!drag || drag.settled || !drag.allowAllSites || windowId === chrome.windows.WINDOW_ID_NONE) return;
  chrome.tabs.query({ windowId, active: true })
    .then(withSplitSiblings)
    .then((tabs) => {
      if (activeDrag !== drag || drag.settled) return;
      for (const tab of tabs) injectDragIntoTab(drag, tab.id);
    })
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  activeDrag?.injectedTabs.delete(tabId);
  activeDrag?.pendingTabs.delete(tabId);
});

// A live port keeps the service worker awake during a drag and cleans up overlays
// immediately if the side panel or library tab is closed mid-drag.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "pocketdrop-drag") return;
  let sessionId = null;
  port.onMessage.addListener((message) => {
    if (message?.type === "bind" && message.sessionId) {
      sessionId = message.sessionId;
      if (activeDrag?.id === sessionId) activeDrag.port = port;
    }
  });
  port.onDisconnect.addListener(() => {
    if (sessionId && activeDrag?.id === sessionId && !activeDrag.settled) {
      remember(endedSessions, sessionId);
      cleanupDrag(activeDrag, activeDrag.handledTabId);
    }
  });
});

async function handle(message, sender) {
  if (message.type === "drag-start") {
    return startDragSession(message, sender);
  }
  if (message.type === "drag-handled") {
    if (message.sessionId) remember(handledSessions, message.sessionId);
    if (activeDrag && activeDrag.id === message.sessionId) {
      activeDrag.handled = true;
      activeDrag.handledTabId = sender.tab?.id ?? null;
      await cleanupDrag(activeDrag, activeDrag.handledTabId);
    }
    return { ok: true };
  }
  if (message.type === "drag-end") {
    if (message.sessionId) remember(endedSessions, message.sessionId);
    const drag = activeDrag?.id === message.sessionId ? activeDrag : null;
    if (!drag) return { handled: handledSessions.has(message.sessionId), known: handledSessions.has(message.sessionId) };
    drag.settled = true;
    await drag.starting?.catch(() => {});
    const summary = {
      known: true,
      handled: drag.handled || handledSessions.has(message.sessionId),
      allowAllSites: drag.allowAllSites,
      injectedCount: drag.injectedTabs.size,
      originError: drag.originError,
    };
    await cleanupDrag(drag, drag.handledTabId);
    return summary;
  }
  if (message.type === "file-part") {
    const blob = await getFile(message.id);
    if (!blob) return {};
    const part = blob.slice(message.start, message.start + PART_BYTES);
    return { base64: await blobToBase64(part), size: blob.size };
  }
  if (message.type === "replay") {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, frameIds: [sender.frameId] },
      world: "MAIN",
      injectImmediately: true,
      func: replayInPage,
      args: [{ token: message.token, point: message.point }],
    });
    return { status: frame?.result || "none" };
  }
  if (message.type === "attached") {
    // An upload form can sit in a frame from another company, so prefer the page's own address.
    await recordUse(message.id, new URL(sender.tab?.url || sender.url).hostname);
  }
  return {};
}

// Only attach.js, running in the page where a file is being placed, sends these.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, (error) => { console.error(error); reply({}); });
  return true;
});
