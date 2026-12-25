import { STATUSES, listResumes, getFile, importBackup, onChange } from "./db.js";
import {
  h, guard, toast, redraw, timeLine, dayGroup, keepTimesFresh, setupAdding, renderReminder,
  starButton, statusTag, lastUsed, downloadResume, smartName, exportBackup, createDetailsForm, confirmDelete,
} from "./shared.js";

const $ = (id) => document.getElementById(id);
const FILTERS = ["All", "Starred", ...STATUSES];
let all = [];
let filter = "All";
let selected = null; // { id, form, url }

// ---- List ----

const matchesFilter = (record, name) =>
  name === "All" || (name === "Starred" ? record.starred : record.status === name);

function matchesSearch(record, words) {
  const text = [record.company, record.role, record.jobDescription, record.notes, record.status, record.lastUsedOn, record.originalFilename]
    .join("\n").toLowerCase();
  return words.every((word) => text.includes(word));
}

function card(record) {
  const current = selected?.id === record.id;
  return h("article", { class: `card selectable${current ? " current" : ""}`, data: { id: record.id }, onclick: () => select(record.id) },
    h("div", { class: "card-top" },
      h("h3", { class: record.company ? "" : "empty" },
        h("button", {
          type: "button", class: "plain", "aria-current": String(current), data: { focusKey: `open-${record.id}` },
        }, record.company || "No company yet")),
      starButton(record)),
    record.role && h("p", {}, record.role),
    h("p", { class: "muted filename" }, record.originalFilename),
    lastUsed(record),
    h("div", { class: "card-foot" }, timeLine(record.savedAt), statusTag(record.status)));
}

function renderList() {
  redraw($("filters"), FILTERS.map((name) => h("button", {
    type: "button", "aria-pressed": String(name === filter), data: { focusKey: `filter-${name}` },
    onclick: () => { filter = name; renderList(); },
  }, `${name} ${all.filter((record) => matchesFilter(record, name)).length}`)));

  const words = $("search").value.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter((record) => matchesFilter(record, filter) && matchesSearch(record, words));
  const nodes = [];
  let group = null;
  for (const record of shown) {
    const name = dayGroup(record.savedAt);
    if (name !== group) { nodes.push(h("h2", {}, name)); group = name; }
    nodes.push(card(record));
  }
  if (!shown.length) {
    nodes.push(h("p", { class: "muted" }, all.length
      ? "No resumes match. Try a different word or filter."
      : "No resumes yet. Drop a PDF above, or import a backup."));
  }
  redraw($("list"), nodes);
}

// ---- Selected resume ----

function clearViewer() {
  $("viewer").replaceChildren(h("p", { class: "muted placeholder" }, "Select a resume to preview it."));
  if (selected?.url) URL.revokeObjectURL(selected.url);
  selected = null;
}

const select = guard(async (id) => {
  if (selected?.id === id) return;
  await selected?.form.flush();
  const record = all.find((item) => item.id === id);
  if (!record) return;
  clearViewer();

  const form = createDetailsForm(record);
  const mine = { id, form, url: null };
  selected = mine;
  const latest = () => all.find((item) => item.id === id) || record;
  const frameBox = h("div", { class: "frame" });
  const smart = h("button", { type: "button", id: "download-smart", onclick: async () => { await form.flush(); downloadResume(latest(), true); } }, "Download with company name");
  smart.title = smartName(record);
  smart.addEventListener("pointerenter", () => { smart.title = smartName(latest()); });

  $("viewer").replaceChildren(
    h("section", { class: "preview" },
      h("div", { class: "bar" },
        h("div", { class: "grow" }, h("p", { class: "filename" }, record.originalFilename), timeLine(record.savedAt)),
        h("button", { type: "button", id: "download", class: "primary", onclick: () => downloadResume(latest()) }, "Download"),
        smart),
      frameBox),
    h("section", { class: "side" }, form.el,
      h("button", { type: "button", id: "delete", class: "danger", onclick: () => confirmDelete(latest()) }, "Delete resume")));
  history.replaceState(null, "", `#${id}`);
  renderList();

  const blob = await getFile(id);
  if (selected !== mine || !blob) return; // another resume was picked meanwhile
  mine.url = URL.createObjectURL(blob);
  frameBox.replaceChildren(h("iframe", { src: mine.url, title: `Preview of ${record.originalFilename}` }));
});

// ---- Wiring ----

const refresh = guard(async () => {
  all = await listResumes();
  if (selected) {
    const latest = all.find((record) => record.id === selected.id);
    if (latest) selected.form.sync(latest);
    else { clearViewer(); history.replaceState(null, "", location.pathname); }
  }
  renderList();
  await renderReminder($("reminder"));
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
