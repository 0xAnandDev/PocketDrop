import { listResumes, onChange } from "./db.js";
import { showSlots } from "./attach.js";
import {
  h, guard, toast, redraw, timeLine, keepTimesFresh, setupAdding, renderReminder,
  starButton, statusTag, lastUsed, downloadResume, createDetailsForm, confirmDelete,
} from "./shared.js";

const RECENT_LIMIT = 15;
const $ = (id) => document.getElementById(id);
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

async function startSlots(record, mode) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const run = (func, args = [], frameId) => chrome.scripting.executeScript({
    target: frameId === undefined ? { tabId: tab.id, allFrames: true } : { tabId: tab.id, frameIds: [frameId] },
    func, args, injectImmediately: true,
  });
  try {
    const frames = await run(showSlots, [{ id: record.id, name: record.originalFilename, mode }]);
    return { run, frames: frames.filter((frame) => frame.result > 0) };
  } catch (error) {
    console.warn(error);
    localStorage.removeItem("accessNotNow");
    await refreshAccess();
    throw new Error("Resume Valet can't reach this page yet. Press Allow above, or click the Resume Valet toolbar icon while on the job page.");
  }
}

const closeSlots = () => globalThis.__resumeValet?.close();
const stopChoosing = () => globalThis.__resumeValet?.stopChoosing();

const attach = guard(async (record) => {
  const { run, frames } = await startSlots(record, "click");
  const total = frames.reduce((sum, frame) => sum + frame.result, 0);
  if (total === 1) {
    await run(() => { globalThis.__resumeValet.fillOnly(); }, [], frames[0].frameId);
  } else if (total) {
    toast("Click the highlighted box on the page where this resume should go.");
  } else {
    await run(closeSlots);
    toast("No PDF upload box found on this page. Open the form's resume step first, or drag the card onto its drop area.", true);
  }
});

let dragging = null;
function startDrag(event, record) {
  event.dataTransfer.setData("application/x-resume-valet", "1");
  event.dataTransfer.effectAllowed = "copy";
  dragging = startSlots(record, "drag");
  dragging.catch((error) => toast(error.message, true));
}
async function endDrag() {
  const drag = await dragging?.catch(() => null);
  dragging = null;
  await drag?.run(stopChoosing).catch(() => {}); // the page may have moved on already
}

$("allow").addEventListener("click", guard(async () => {
  if (await chrome.permissions.request(ALL_SITES)) {
    hideAccessNotice();
    toast("Ready. Drag a resume onto any upload box.");
  }
}));
$("not-now").addEventListener("click", () => { localStorage.setItem("accessNotNow", "yes"); hideAccessNotice(); });

// ---- Recent list ----

function card(record) {
  return h("article", {
    class: "card draggable", draggable: true, data: { id: record.id },
    ondragstart: (event) => startDrag(event, record), ondragend: endDrag,
  },
    h("div", { class: "card-top" },
      h("h3", { class: record.company ? "" : "empty" }, record.company || "No company yet"),
      starButton(record)),
    record.role && h("p", {}, record.role),
    h("p", { class: "muted filename" }, record.originalFilename),
    timeLine(record.savedAt),
    lastUsed(record),
    h("div", { class: "row" },
      h("button", { type: "button", class: "primary", data: { focusKey: `attach-${record.id}` }, onclick: () => attach(record) }, "Attach"),
      h("button", { type: "button", data: { focusKey: `edit-${record.id}` }, onclick: () => showDetails(record) }, "Details"),
      h("button", { type: "button", data: { focusKey: `get-${record.id}` }, onclick: () => downloadResume(record) }, "Download"),
      statusTag(record.status)));
}

const refresh = guard(async () => {
  const all = await listResumes();
  const nodes = all.slice(0, RECENT_LIMIT).map(card);
  if (!all.length) nodes.push(h("p", { class: "muted" }, "Your saved resumes will show here, newest first."));
  if (all.length > RECENT_LIMIT) {
    nodes.push(h("button", { type: "button", onclick: () => openLibrary() }, `See all ${all.length} in the library`));
  }
  redraw($("list"), nodes);
  await renderReminder($("reminder"));
  if (open) {
    const latest = all.find((record) => record.id === open.id);
    if (latest) open.form.sync(latest); else closeDetails();
  }
});

$("open-library").addEventListener("click", () => openLibrary());
setupAdding({ zone: $("zone"), input: $("file"), promptBox: $("prompt") });
keepTimesFresh(refresh);
onChange(refresh);
refresh();
refreshAccess();
