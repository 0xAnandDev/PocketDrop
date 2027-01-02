import { listItems, getFile, blobToBase64, onChange } from "./db.js";
import { matchInfo } from "./types.js";
import { showPreview } from "./preview.js";
import { showSlots } from "./attach.js";
import {
  DRAG_TYPE, h, guard, toast, redraw, timeLine, keepTimesFresh, setupAdding, renderReminder,
  matchesSearch, matchesFilter, renderFilters, titleOf, badge, fileLine, lastUsed, pinButton, iconButton,
  downloadItem, canCopy, copyItem, createDetailsForm, confirmDelete, createCardDrag,
} from "./shared.js";

const RECENT_LIMIT = 30;
const $ = (id) => document.getElementById(id);
let all = [];
let filter = "All";
let open = null; // { id, form, free } while the details view is showing

// Goes to the library tab if one is already open, otherwise opens one.
const openLibrary = guard(async (id = "") => {
  const url = chrome.runtime.getURL("library.html") + (id ? `#${id}` : "");
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
  const existing = contexts.find((c) => c.documentUrl?.startsWith(chrome.runtime.getURL("library.html")));
  if (existing) {
    await chrome.tabs.update(existing.tabId, id ? { active: true, url } : { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
});

const closeDetails = guard(async () => {
  await open?.form.flush();
  open?.free();
  open = null;
  $("details").hidden = true;
  $("details").replaceChildren();
  $("home").hidden = false;
});

const showDetails = guard(async (record) => {
  const form = createDetailsForm(record);
  const mine = { id: record.id, form, free: () => {} };
  open = mine;
  const box = h("div", { class: "frame" });
  $("details").replaceChildren(
    h("header", { class: "bar" },
      h("button", { type: "button", onclick: closeDetails }, "← Back"),
      h("button", { type: "button", onclick: async () => { await form.flush(); openLibrary(record.id); } }, "Open in library")),
    h("p", { class: "filename" }, h("strong", {}, record.originalFilename)),
    fileLine({ ...record, label: "" }),
    timeLine(record.savedAt),
    form.el,
    box,
    h("div", { class: "row" },
      canCopy(record) && h("button", { type: "button", onclick: () => copyItem(record) }, "Copy"),
      h("button", { type: "button", onclick: () => downloadItem(record) }, "Download"),
      h("button", { type: "button", class: "danger", onclick: () => confirmDelete(record) }, "Delete")));
  $("home").hidden = true;
  $("details").hidden = false;
  scrollTo(0, 0);
  form.focus("label");
  const free = await showPreview(record, box, () => open === mine);
  if (open === mine) mine.free = free; else free();
});

// ---- Putting a file into the page ----

const ALL_SITES = { origins: ["*://*/*"] };
const hideAccessNotice = () => { $("access").hidden = true; };

async function refreshAccess() {
  const allowed = await chrome.permissions.contains(ALL_SITES);
  $("access").hidden = allowed || sessionStorage.getItem("accessNotNow") === "yes";
}

class NoAccessError extends Error {}
class PageError extends Error {}

const isRestrictedError = (error) => /cannot access|missing host permission|chrome:\/\/|extensions gallery/i.test(error?.message || "");

async function startSlots(record, mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("Open the form or chat in this tab first.");
  const run = (func, args = [], frameId) => chrome.scripting.executeScript({
    target: frameId === undefined ? { tabId: tab.id, allFrames: true } : { tabId: tab.id, frameIds: [frameId] },
    func, args, injectImmediately: true,
  });
  const runMain = (func, args = []) => chrome.scripting.executeScript({
    target: { tabId: tab.id }, func, args, injectImmediately: true,
  });
  try {
    const args = [{ id: record.id, name: record.originalFilename, mime: record.mime, ...matchInfo(record), mode }];
    let frames;
    let runner = run;
    try {
      frames = await run(showSlots, args);
    } catch (error) {
      if (isRestrictedError(error)) throw error;
      frames = await runMain(showSlots, args);
      runner = (func, a = []) => runMain(func, a);
    }
    // A crash inside the page comes back as an empty result, not as an error.
    if (!frames.find((frame) => frame.frameId === 0)?.result) throw new PageError("PocketDrop hit a problem on this page. Use Download for now, and report which site it was.");
    return { run: runner, frames: frames.filter((frame) => frame.result) };
  } catch (error) {
    if (error instanceof PageError) throw error;
    console.warn(error);
    if (await chrome.permissions.contains(ALL_SITES)) {
      throw new Error("Chrome doesn't let extensions add files to this page. Open the form or chat in this tab first.");
    }
    sessionStorage.removeItem("accessNotNow");
    await refreshAccess();
    scrollTo(0, 0);
    throw new NoAccessError("Chrome blocked this because website access is off. Press Allow access, then try again.");
  }
}

const closeSlots = () => globalThis.__pocketDrop?.close();

const attach = guard(async (record) => {
  let started;
  try {
    started = await startSlots(record, "click");
  } catch (error) {
    // Ask for access right here, then carry on with the same file.
    if (!(error instanceof NoAccessError) || !(await chrome.permissions.request(ALL_SITES))) throw error;
    await refreshAccess();
    started = await startSlots(record, "click");
  }
  const { run, frames } = started;
  const total = frames.reduce((sum, frame) => sum + frame.result.slots, 0);
  const only = total === 1 ? frames.find((frame) => frame.result.slots)
    : total === 0 ? frames.find((frame) => frame.result.fallback) : null;
  if (only) {
    await run(() => { globalThis.__pocketDrop.fillOnly(); }, [], only.frameId);
  } else if (total) {
    toast("Click the highlighted box on the page where this file should go.");
  } else {
    await run(closeSlots);
    const refusal = frames.map((frame) => frame.result.refusal).find(Boolean);
    toast(refusal || "No place for a file found on this page. Open the upload step first, or drag the card to where it should go.", true);
  }
});

// Dragging the Download button (Windows only) hands the file to a folder or desktop app.
// It is separate from dragging the card, so it cannot interfere with web pages.
// Those take the file through a download link, which has
// to be ready the moment a drag starts. So it is prepared when the pointer reaches a card.
const MAX_LINK_BYTES = 1.4 * 1024 * 1024; // Chrome limits links to about 2 MB of text
let ready = null; // { id, link }
const prepareFile = guard(async (record) => {
  if (ready?.id === record.id || record.size > MAX_LINK_BYTES) return;
  const blob = await getFile(record.id);
  if (blob) ready = { id: record.id, link: `data:${record.mime};base64,${await blobToBase64(blob)}` };
});

function startFileDrag(event, record) {
  event.stopPropagation(); // not a card drag
  if (ready?.id !== record.id) {
    event.preventDefault();
    toast("This file is too large to drag out. Click Download instead.", true);
    return;
  }
  event.dataTransfer.setData("DownloadURL", `${record.mime}:${record.originalFilename.replaceAll(":", "_")}:${ready.link}`);
  event.dataTransfer.setData(DRAG_TYPE, "1");
  event.dataTransfer.effectAllowed = "copy";
}

const cardDrag = createCardDrag({
  onNeedAccess: () => {
    sessionStorage.removeItem("accessNotNow");
    refreshAccess();
    scrollTo(0, 0);
  },
});

$("allow").addEventListener("click", guard(async () => {
  if (await chrome.permissions.request(ALL_SITES)) {
    hideAccessNotice();
    toast("Ready. Drag a file into any form or chat.");
  }
}));
$("not-now").addEventListener("click", () => { sessionStorage.setItem("accessNotNow", "yes"); hideAccessNotice(); });
chrome.permissions.onAdded?.addListener(refreshAccess);
chrome.permissions.onRemoved?.addListener(refreshAccess);

// ---- List ----

function card(record) {
  return h("article", {
    class: "card draggable", draggable: true, data: { id: record.id },
    ondragstart: (event) => cardDrag.start(event, record), ondragend: cardDrag.end,
    onpointerenter: () => prepareFile(record),
  },
    h("div", { class: "card-top" },
      badge(record),
      h("div", { class: "grow" },
        h("h3", {}, titleOf(record)),
        fileLine(record),
        timeLine(record.savedAt),
        lastUsed(record)),
      pinButton(record)),
    h("div", { class: "row" },
      h("button", { type: "button", class: "primary", data: { focusKey: `attach-${record.id}` }, onclick: () => attach(record) }, "Attach"),
      h("button", { type: "button", data: { focusKey: `edit-${record.id}` }, onclick: () => showDetails(record) }, "Details"),
      h("span", { class: "grow" }),
      canCopy(record) && iconButton("copy", "Copy", { data: { focusKey: `copy-${record.id}` }, onclick: () => copyItem(record) }),
      iconButton("download", "Download, or drag to a folder or desktop app", {
        draggable: true, data: { focusKey: `get-${record.id}` }, onclick: () => downloadItem(record),
        ondragstart: (event) => startFileDrag(event, record), ondragend: (event) => event.stopPropagation(),
      }),
      iconButton("trash", "Delete", { class: "danger", data: { focusKey: `delete-${record.id}` }, onclick: () => confirmDelete(record) })));
}

function renderList() {
  renderFilters($("filters"), all, filter, (name) => { filter = name; renderList(); });
  const found = all.filter((record) => matchesFilter(record, filter) && matchesSearch(record, $("search").value));
  const nodes = found.slice(0, RECENT_LIMIT).map(card);
  $("filters").hidden = !all.length;
  $("tip").hidden = !all.length;
  $("zone").classList.toggle("small", all.length > 0);
  if (all.length && !found.length) nodes.push(h("p", { class: "muted" }, "No files match. Try another word or filter."));
  if (!all.length) nodes.push(h("p", { class: "muted" }, "Files you save show here, ready to drag into any page."));
  if (found.length > RECENT_LIMIT) {
    nodes.push(h("button", { type: "button", onclick: () => openLibrary() }, `See all ${all.length} in the library`));
  }
  redraw($("list"), nodes);
}

const refresh = guard(async () => {
  all = await listItems();
  renderList();
  await renderReminder($("reminder"));
  if (open) {
    const latest = all.find((record) => record.id === open.id);
    if (latest) open.form.sync(latest); else closeDetails();
  }
});

$("search").addEventListener("input", renderList);
$("open-library").addEventListener("click", () => openLibrary());
setupAdding({ zone: $("zone"), input: $("file"), promptBox: $("prompt") });
keepTimesFresh(renderList);
onChange(refresh);
refresh();
refreshAccess();
