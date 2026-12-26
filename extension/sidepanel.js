import { STATUSES, listResumes, getFile, blobToBase64, updateResume, onChange } from "./db.js";
import { showSlots } from "./attach.js";
import {
  DRAG_TYPE, h, guard, toast, redraw, timeLine, keepTimesFresh, setupAdding, renderReminder,
  matchesSearch, starButton, lastUsed, downloadResume, createDetailsForm, confirmDelete,
} from "./shared.js";

const RECENT_LIMIT = 15;
const $ = (id) => document.getElementById(id);
let all = [];
let open = null; // { id, form } while the details view is showing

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
  open = null;
  $("details").hidden = true;
  $("details").replaceChildren();
  $("home").hidden = false;
});

function showDetails(record) {
  const form = createDetailsForm(record, { allowTabUrl: true });
  open = { id: record.id, form };
  $("details").replaceChildren(
    h("header", { class: "bar" },
      h("button", { type: "button", onclick: closeDetails }, "← Back"),
      h("button", { type: "button", onclick: async () => { await form.flush(); openLibrary(record.id); } }, "Preview in library")),
    h("p", { class: "filename" }, record.originalFilename),
    timeLine(record.savedAt),
    form.el,
    h("button", { type: "button", class: "danger", onclick: () => confirmDelete(record) }, "Delete resume"));
  $("home").hidden = true;
  $("details").hidden = false;
  scrollTo(0, 0);
  form.focus("company");
}

// ---- Putting a resume into the job page ----

const ALL_SITES = { origins: ["*://*/*"] };
const hideAccessNotice = () => { $("access").hidden = true; };

async function refreshAccess() {
  const allowed = await chrome.permissions.contains(ALL_SITES);
  $("access").hidden = allowed || localStorage.getItem("accessNotNow") === "yes";
}

class NoAccessError extends Error {}
class PageError extends Error {}

async function startSlots(record, mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const run = (func, args = [], frameId) => chrome.scripting.executeScript({
    target: frameId === undefined ? { tabId: tab.id, allFrames: true } : { tabId: tab.id, frameIds: [frameId] },
    func, args, injectImmediately: true,
  });
  try {
    const frames = await run(showSlots, [{ id: record.id, name: record.originalFilename, mode }]);
    // A crash inside the page comes back as an empty result, not as an error.
    if (!frames.find((frame) => frame.frameId === 0)?.result) throw new PageError("Resume Valet hit a problem on this page. Use Download for now, and report which site it was.");
    return { run, frames: frames.filter((frame) => frame.result) };
  } catch (error) {
    if (error instanceof PageError) throw error;
    console.warn(error);
    if (await chrome.permissions.contains(ALL_SITES)) {
      throw new Error("Chrome doesn't let extensions add files to this page. Open the job form or chat in this tab first.");
    }
    localStorage.removeItem("accessNotNow");
    await refreshAccess();
    scrollTo(0, 0);
    throw new NoAccessError("Chrome blocked this because website access is off. Press Allow access, then try again.");
  }
}

const closeSlots = () => globalThis.__resumeValet?.close();
const stopChoosing = () => globalThis.__resumeValet?.stopChoosing();

const attach = guard(async (record) => {
  let started;
  try {
    started = await startSlots(record, "click");
  } catch (error) {
    // Ask for access right here, then carry on with the same resume.
    if (!(error instanceof NoAccessError) || !(await chrome.permissions.request(ALL_SITES))) throw error;
    await refreshAccess();
    started = await startSlots(record, "click");
  }
  const { run, frames } = started;
  const total = frames.reduce((sum, frame) => sum + frame.result.slots, 0);
  const only = total === 1 ? frames.find((frame) => frame.result.slots)
    : total === 0 ? frames.find((frame) => frame.result.fallback) : null;
  if (only) {
    await run(() => { globalThis.__resumeValet.fillOnly(); }, [], only.frameId);
  } else if (total) {
    toast("Click the highlighted box on the page where this resume should go.");
  } else {
    await run(closeSlots);
    toast("No place for a PDF found on this page. Open the upload step first, or drag the card to where it should go.", true);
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
  if (blob) ready = { id: record.id, link: `data:application/pdf;base64,${await blobToBase64(blob)}` };
});

function startFileDrag(event, record) {
  event.stopPropagation(); // not a card drag
  if (ready?.id !== record.id) {
    event.preventDefault();
    toast("This file can't be dragged out. Click Download instead.", true);
    return;
  }
  event.dataTransfer.setData("DownloadURL", `application/pdf:${record.originalFilename}:${ready.link}`);
  event.dataTransfer.setData(DRAG_TYPE, "1");
  event.dataTransfer.effectAllowed = "copy";
}

let dragging = null;
function startDrag(event, record) {
  event.dataTransfer.setData(DRAG_TYPE, "1");
  event.dataTransfer.effectAllowed = "copy";
  dragging = startSlots(record, "drag");
  dragging.catch((error) => toast(error.message, true));
}
async function endDrag(event) {
  const missed = event.dataTransfer.dropEffect === "none";
  const drag = await dragging?.catch(() => null);
  dragging = null;
  if (drag && missed) {
    toast("The page didn't get the resume. Press Attach instead, or drag the Download button for a desktop app or folder.", true);
  }
  await drag?.run(stopChoosing).catch(() => {}); // the page may have moved on already
}

$("allow").addEventListener("click", guard(async () => {
  if (await chrome.permissions.request(ALL_SITES)) {
    hideAccessNotice();
    toast("Ready. Drag a resume into any form or chat.");
  }
}));
$("not-now").addEventListener("click", () => { localStorage.setItem("accessNotNow", "yes"); hideAccessNotice(); });

// ---- Recent list ----

function statusPicker(record) {
  const picker = h("select", {
    class: `status-picker ${record.status.toLowerCase()}`, "aria-label": "Status", data: { focusKey: `status-${record.id}` },
    onchange: guard(() => updateResume(record.id, { status: picker.value })),
  }, ...STATUSES.map((status) => h("option", {}, status)));
  picker.value = record.status;
  return picker;
}

function card(record) {
  return h("article", {
    class: "card draggable", draggable: true, data: { id: record.id },
    ondragstart: (event) => startDrag(event, record), ondragend: endDrag,
    onpointerenter: () => prepareFile(record),
  },
    h("div", { class: "card-top" },
      h("h3", { class: record.company ? "" : "empty" }, record.company || "No company yet"),
      statusPicker(record), starButton(record)),
    record.role && h("p", {}, record.role),
    h("p", { class: "muted filename" }, record.originalFilename),
    timeLine(record.savedAt),
    lastUsed(record),
    h("div", { class: "row" },
      h("button", { type: "button", class: "primary", data: { focusKey: `attach-${record.id}` }, onclick: () => attach(record) }, "Attach"),
      h("button", { type: "button", data: { focusKey: `edit-${record.id}` }, onclick: () => showDetails(record) }, "Details"),
      h("button", {
        type: "button", draggable: true, title: "Click to download, or drag to a folder or desktop app", data: { focusKey: `get-${record.id}` },
        onclick: () => downloadResume(record),
        ondragstart: (event) => startFileDrag(event, record), ondragend: (event) => event.stopPropagation(),
      }, "Download"),
      h("button", { type: "button", class: "danger", data: { focusKey: `delete-${record.id}` }, onclick: () => confirmDelete(record) }, "Delete")));
}

function renderList() {
  const query = $("search").value.trim();
  const found = query ? all.filter((record) => matchesSearch(record, query)) : all;
  const nodes = found.slice(0, RECENT_LIMIT).map(card);
  $("list-title").textContent = query ? `${found.length} found` : "Recent";
  $("tip").hidden = !all.length;
  $("zone").classList.toggle("small", all.length > 0);
  if (all.length && !found.length) nodes.push(h("p", { class: "muted" }, "No resumes match. Try a company, role or a word from the job description."));
  if (!all.length) nodes.push(h("p", { class: "muted" }, "Your saved resumes will show here, newest first."));
  if (found.length > RECENT_LIMIT) {
    nodes.push(h("button", { type: "button", onclick: () => openLibrary() }, `See all ${all.length} in the library`));
  }
  redraw($("list"), nodes);
}

const refresh = guard(async () => {
  all = await listResumes();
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
