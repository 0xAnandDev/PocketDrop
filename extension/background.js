import { getFile, blobToBase64, recordUse } from "./db.js";
import { replayInPage } from "./attach.js";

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

async function handle(message, sender) {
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
