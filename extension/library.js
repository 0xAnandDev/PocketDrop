import { listItems, importBackup, getFile, onChange } from "./db.js";
import { describe, formatSize } from "./types.js";
import { showPreview } from "./preview.js";
import {
  h, guard, toast, redraw, timeLine, dayGroup, keepTimesFresh, setupAdding, renderReminder,
  matchesSearch, matchesFilter, renderFilters, titleOf, badge, fileLine, lastUsed, pinButton,
  downloadItem, smartName, canCopy, copyItem, exportBackup, createDetailsForm, confirmDelete, createCardDrag,
} from "./shared.js";

const $ = (id) => document.getElementById(id);
let all = [];
let filter = "All";
let selected = null; // { id, form, free }

const cardDrag = createCardDrag();

// ---- List ----

function card(record) {
  const current = selected?.id === record.id;
  return h("article", {
    class: `card selectable draggable${current ? " current" : ""}`, draggable: true,
    data: { id: record.id }, onclick: () => select(record.id),
    ondragstart: (event) => cardDrag.start(event, record), ondragend: cardDrag.end,
  },
    h("div", { class: "card-top" },
      badge(record),
      h("div", { class: "grow" },
        h("h3", {}, h("button", {
          type: "button", class: "plain", "aria-current": String(current), data: { focusKey: `open-${record.id}` },
        }, titleOf(record))),
        fileLine(record),
        timeLine(record.savedAt),
        lastUsed(record)),
      pinButton(record)));
}

function renderList() {
  renderFilters($("filters"), all, filter, (name) => { filter = name; renderList(); });
  const shown = all.filter((record) => matchesFilter(record, filter) && matchesSearch(record, $("search").value));
  const nodes = [];
  let group = null;
  for (const record of shown) {
    const name = record.pinned ? "Pinned" : dayGroup(record.savedAt);
    if (name !== group) { nodes.push(h("h2", {}, name)); group = name; }
    nodes.push(card(record));
  }
  if (!shown.length) {
    nodes.push(h("p", { class: "muted" }, all.length
      ? "No files match. Try another word or filter."
      : "No files yet. Drop one above, or import a backup."));
  }
  redraw($("list"), nodes);
}

async function renderStorage() {
  const used = all.reduce((sum, record) => sum + record.size, 0);
  const { quota = 0, usage = 0 } = await navigator.storage.estimate();
  $("storage").textContent = `${all.length} file${all.length === 1 ? "" : "s"} · ${formatSize(used)} used` +
    (quota > usage ? ` · ${formatSize(quota - usage)} available` : "");
}

// ---- Selected file ----

function clearViewer() {
  $("viewer").replaceChildren(h("p", { class: "muted placeholder" }, "Select a file to preview it."));
  selected?.free();
  selected = null;
}

// Text is opened as plain text, and SVG not at all: either could otherwise run as a web page.
const canOpen = (record) => describe(record).preview && record.mime !== "image/svg+xml";
const openInTab = guard(async (record) => {
  const blob = await getFile(record.id);
  const type = describe(record).preview === "text" ? "text/plain;charset=utf-8" : record.mime;
  const url = URL.createObjectURL(new Blob([blob], { type }));
  await chrome.tabs.create({ url });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
});

const select = guard(async (id) => {
  if (selected?.id === id) return;
  await selected?.form.flush();
  const record = all.find((item) => item.id === id);
  if (!record) return;
  clearViewer();

  const form = createDetailsForm(record);
  const mine = { id, form, free: () => {} };
  selected = mine;
  const latest = () => all.find((item) => item.id === id) || record;
  const box = h("div", { class: "frame" });
  const smart = h("button", { type: "button", id: "download-smart", onclick: async () => { await form.flush(); downloadItem(latest(), true); } }, "Download with label");
  smart.title = smartName(record);
  smart.addEventListener("pointerenter", () => { smart.title = smartName(latest()); });

  $("viewer").replaceChildren(
    h("section", { class: "preview" },
      h("div", { class: "bar" },
        h("div", { class: "grow" }, h("p", { class: "filename" }, record.originalFilename),
          h("p", { class: "time" }, `${formatSize(record.size)} · ${record.mime}`)),
        canCopy(record) && h("button", { type: "button", id: "copy", onclick: () => copyItem(record) }, "Copy"),
        canOpen(record) && h("button", { type: "button", id: "open", onclick: () => openInTab(record) }, "Open in new tab"),
        smart,
        h("button", { type: "button", id: "download", class: "primary", onclick: () => downloadItem(record) }, "Download")),
      box),
    h("section", { class: "side" }, form.el,
      h("button", { type: "button", id: "delete", class: "danger", onclick: () => confirmDelete(latest()) }, "Delete file")));
  history.replaceState(null, "", `#${id}`);
  renderList();

  const free = await showPreview(record, box, () => selected === mine);
  if (selected === mine) mine.free = free; else free();
});

// ---- Wiring ----

const refresh = guard(async () => {
  all = await listItems();
  if (selected) {
    const latest = all.find((record) => record.id === selected.id);
    if (latest) selected.form.sync(latest);
    else { clearViewer(); history.replaceState(null, "", location.pathname); }
  }
  renderList();
  await renderReminder($("reminder"));
  await renderStorage();
});

$("search").addEventListener("input", renderList);
$("export").addEventListener("click", exportBackup);
$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", guard(async () => {
  const [file] = $("import-file").files;
  if (!file) return;
  try {
    toast("Importing…");
    const { added, skipped } = await importBackup(file);
    toast(`Import finished: ${added} added, ${skipped} skipped (already in your library).`);
  } finally {
    $("import-file").value = "";
  }
}));
window.addEventListener("hashchange", () => select(location.hash.slice(1)));
setupAdding({ zone: $("zone"), input: $("file"), promptBox: $("prompt") });
keepTimesFresh(renderList);
onChange(refresh);
clearViewer();
await refresh();
if (location.hash) select(location.hash.slice(1));
