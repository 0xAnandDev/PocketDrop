// UI pieces used by both the side panel and the library.
import {
  LARGE_FILE_BYTES, saveFiles, updateItem, deleteItem, getFile,
  getBackupState, snoozeReminder, buildBackup, markBackedUp,
} from "./db.js";
import { describe, extensionOf, formatSize, matchInfo } from "./types.js";

// Marks a drag as one of our cards. attach.js checks for the same name.
export const DRAG_TYPE = "application/x-pocketdrop";

// Small element builder. Text is always set as text, never as HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") el.className = value;
    else if (key === "data") Object.assign(el.dataset, value);
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key in el && key !== "list") el[key] = value;
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

const ICONS = {
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  download: "M12 4v11m-5-5 5 5 5-5M5 20h14",
  trash: "M4 7h16M10 11v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3",
};
export function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

// A button that shows only an icon, with its name for screen readers and on hover.
export const iconButton = (name, label, props) =>
  h("button", { type: "button", title: label, "aria-label": label, ...props, class: `icon-button ${props.class || ""}` }, icon(name));

// ---- Dates ----

const exactFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const relativeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export const exactTime = (ms) => exactFormat.format(ms);

export function relativeTime(ms) {
  const minutes = Math.round((ms - Date.now()) / 60000);
  if (minutes > -1) return "just now";
  if (minutes > -60) return relativeFormat.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours > -24) return relativeFormat.format(hours, "hour");
  const days = Math.round(hours / 24);
  if (days > -30) return relativeFormat.format(days, "day");
  if (days > -365) return relativeFormat.format(Math.round(days / 30), "month");
  return relativeFormat.format(Math.round(days / 365), "year");
}

export function dayGroup(ms) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  if (ms >= midnight.getTime()) return "Today";
  midnight.setDate(midnight.getDate() - 1);
  return ms >= midnight.getTime() ? "Yesterday" : "Earlier";
}

export function timeLine(ms) {
  return h("p", { class: "time" },
    h("span", { data: { relative: ms } }, relativeTime(ms)), " · ", exactTime(ms));
}

export const titleOf = (record) => record.label || record.originalFilename;

// The small picture for images, or the type badge for everything else.
export function badge(record) {
  const { badge: text, group } = describe(record);
  const tag = h("span", { class: `badge ${group.toLowerCase()}` }, text);
  return record.thumb
    ? h("span", { class: "thumb" }, h("img", { src: record.thumb, alt: "", draggable: false }), tag)
    : tag;
}

export function fileLine(record) {
  return h("p", { class: "muted filename" }, record.label && `${record.originalFilename} · `, formatSize(record.size));
}

export function lastUsed(record) {
  return record.lastUsedAt
    ? h("p", { class: "used", title: exactTime(record.lastUsedAt) },
      `Added to ${record.lastUsedOn} `, h("span", { data: { relative: record.lastUsedAt } }, relativeTime(record.lastUsedAt)))
    : null;
}

// Keeps "5 minutes ago" current, and redraws the groups when the day changes.
export function keepTimesFresh(onNewDay) {
  let day = new Date().toDateString();
  setInterval(() => {
    for (const el of document.querySelectorAll("[data-relative]")) {
      el.textContent = relativeTime(Number(el.dataset.relative));
    }
    const today = new Date().toDateString();
    if (today !== day) { day = today; onNewDay(); }
  }, 30000);
}

// ---- Messages ----

let toastTimer;
export function toast(message, isError = false) {
  let el = document.getElementById("toast");
  if (!el) {
    el = h("div", { id: "toast", role: "status" });
    document.body.append(el);
  }
  el.textContent = message;
  el.classList.toggle("error", isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 9000 : 4000);
}

// Wraps a handler so a failure is always shown to the person.
export const guard = (action) => async (...args) => {
  try { return await action(...args); }
  catch (error) {
    console.error(error);
    toast(error?.message || "Something went wrong.", true);
  }
};

// ---- Downloads ----

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const pad = (n) => String(n).padStart(2, "0");
const isoDate = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Removes characters Windows does not allow in filenames.
const cleanPart = (text) => text
  .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
  .trim().replace(/\s+/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 80);

export function smartName(record) {
  const ext = extensionOf(record.originalFilename) && record.originalFilename.split(".").pop();
  const stem = ext ? record.originalFilename.slice(0, -ext.length - 1) : record.originalFilename;
  return [cleanPart(stem) || "file", cleanPart(record.label), isoDate(record.savedAt)].filter(Boolean).join("_") + (ext ? `.${ext}` : "");
}

async function mustGetFile(record) {
  const blob = await getFile(record.id);
  if (!blob) throw new Error("This file is no longer in PocketDrop.");
  return blob;
}

export const downloadItem = guard(async (record, smart = false) => {
  downloadBlob(await mustGetFile(record), smart ? smartName(record) : record.originalFilename);
});

// ---- Copy ----

const COPY_TEXT_LIMIT = 5 * 1024 * 1024;

export function canCopy(record) {
  const { preview } = describe(record);
  return preview === "image" || (preview === "text" && record.size <= COPY_TEXT_LIMIT);
}

// Chrome's clipboard only takes PNG, so other images are converted on the way.
async function toPng(blob) {
  if (blob.type === "image/png") return blob;
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = h("canvas", { width: image.naturalWidth || 1024, height: image.naturalHeight || 1024 });
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("too large");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const copyItem = guard(async (record) => {
  const isImage = describe(record).preview === "image";
  try {
    if (isImage) {
      // Handing over a promise keeps the click valid while the image is read.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": mustGetFile(record).then(toPng) })]);
    } else {
      await navigator.clipboard.writeText(await (await mustGetFile(record)).text());
    }
  } catch (error) {
    console.warn(error);
    throw new Error(`${record.originalFilename} could not be copied. ${isImage ? "The image may be damaged or too large." : "Click the panel and try again."}`);
  }
  toast(`${isImage ? "Image" : "Text"} copied. Press Ctrl+V to paste it.`);
});

// ---- Backup ----

export const exportBackup = guard(async () => {
  const filename = `PocketDrop-backup-${isoDate(Date.now())}.json`;
  // With the save dialog we know if the person cancelled, and then the reminder stays.
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "PocketDrop backup", accept: { "application/json": [".json"] } }],
      });
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  toast("Preparing backup…");
  const { blob, total, countAtStart } = await buildBackup();
  if (handle) {
    const stream = await handle.createWritable();
    await stream.write(blob);
    await stream.close();
  } else {
    downloadBlob(blob, filename);
  }
  await markBackedUp(countAtStart);
  toast(`Backup saved with ${total} file${total === 1 ? "" : "s"}.`);
});

export async function renderReminder(container) {
  const { count, due } = await getBackupState();
  container.hidden = !due;
  if (!due) return container.replaceChildren();
  container.replaceChildren(
    h("p", {}, h("strong", {}, `${count} new files since your last backup.`),
      " Removing the extension deletes them, so save a backup file."),
    h("div", { class: "row" },
      h("button", { class: "primary", type: "button", onclick: exportBackup }, "Export backup"),
      h("button", { type: "button", onclick: guard(snoozeReminder) }, "Later")));
}

// ---- Delete ----

export function confirmDelete(record) {
  return new Promise((resolve) => {
    const dialog = h("dialog", { class: "confirm" },
      h("form", { method: "dialog" },
        h("h2", {}, "Delete this file?"),
        h("p", {}, [record.label, record.originalFilename].filter(Boolean).join(" · ")),
        h("p", { class: "muted" }, `Saved ${exactTime(record.savedAt)}. You can only get it back from a backup.`),
        h("div", { class: "row end" },
          h("button", { value: "cancel", autofocus: true }, "Keep it"),
          h("button", { value: "delete", class: "danger" }, "Delete"))));
    dialog.addEventListener("close", guard(async () => {
      const confirmed = dialog.returnValue === "delete";
      dialog.remove();
      if (confirmed) {
        await deleteItem(record.id);
        toast("File deleted.");
      }
      resolve(confirmed);
    }));
    document.body.append(dialog);
    dialog.showModal();
  });
}

// ---- Adding files, then offering a label ----

function pastedName(file, index) {
  // Screenshots and copied images all arrive with the same made-up name.
  if (!/^image\.\w+$/i.test(file.name)) return file.name;
  const d = new Date();
  const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map(pad).join(".");
  return `Pasted image ${isoDate(d)} ${time}${index ? ` (${index + 1})` : ""}.${extensionOf(file.name)}`;
}

export function setupAdding({ zone, input, promptBox }) {
  let queue = [];
  let total = 0;
  let field = null;

  const storeTyped = async () => {
    const value = field?.value.trim();
    if (value && queue[0]) await updateItem(queue[0].id, { label: value });
  };

  const show = () => {
    const record = queue[0];
    promptBox.hidden = !record;
    if (!record) { field = null; return promptBox.replaceChildren(); }
    field = h("input", { type: "text", id: "label-prompt", autocomplete: "off", placeholder: "Label or tag, e.g. Capgemini" });
    const step = total > 1 ? ` (${total - queue.length + 1} of ${total})` : "";
    const form = h("form", {},
      h("label", { htmlFor: "label-prompt" }, `Saved. Add a label?${step}`),
      h("p", { class: "muted filename" }, `${record.originalFilename} · ${formatSize(record.size)}`),
      field,
      h("div", { class: "row" },
        h("button", { class: "primary" }, "Save label"),
        h("button", { type: "button", onclick: () => next(false) }, "Skip"),
        queue.length > 1 && h("button", { type: "button", onclick: () => { queue = []; show(); } }, "Skip all")),
      h("p", { class: "muted hint" }, "Enter to save, Esc to skip"));
    form.addEventListener("submit", (event) => { event.preventDefault(); next(true); });
    field.addEventListener("keydown", (event) => {
      if (event.key === "Escape") { event.preventDefault(); next(false); }
    });
    promptBox.replaceChildren(form);
    window.focus();
    field.focus();
  };

  const next = guard(async (save) => {
    if (save) await storeTyped();
    queue.shift();
    show();
  });

  const add = guard(async (files, folders = []) => {
    if (!files.length && !folders.length) return;
    if (files.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024) toast("Saving…");
    const { saved, rejected } = await saveFiles(files);
    rejected.push(...folders.map((name) => ({ name, reason: "it is a folder, so zip it first" })));
    if (saved.length) {
      await storeTyped(); // keep a half-typed label with the file it belongs to
      queue = [...saved];
      total = saved.length;
      show();
    }
    const large = saved.filter((record) => record.size > LARGE_FILE_BYTES);
    if (rejected.length) {
      toast(`Not saved: ${rejected.map((r) => `${r.name} (${r.reason})`).join(", ")}`, true);
    } else if (large.length) {
      toast(`Saved. ${large[0].originalFilename} is ${formatSize(large[0].size)}, and many sites refuse files that large.`);
    } else {
      toast(saved.length === 1 ? "File saved." : `${saved.length} files saved.`);
    }
  });

  // The whole page accepts drops, so a near miss never navigates away to the file.
  // Our own cards are ignored, so dropping one back never saves a copy.
  const hasFiles = (event) => event.dataTransfer?.types.includes("Files") && !event.dataTransfer.types.includes(DRAG_TYPE);
  let leaveTimer;
  window.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    zone.classList.add("over");
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => zone.classList.remove("over"), 200);
  });
  window.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    zone.classList.remove("over");
    const files = [];
    const folders = [];
    for (const item of event.dataTransfer.items) {
      if (item.kind !== "file") continue;
      const entry = item.webkitGetAsEntry();
      if (entry?.isDirectory) folders.push(entry.name);
      else files.push(item.getAsFile());
    }
    add(files.filter(Boolean), folders);
  });
  document.addEventListener("paste", (event) => {
    const files = [...event.clipboardData.files];
    // Text copied from Word or Excel also carries a picture of itself: in a text box, keep the text.
    const typing = event.target.closest?.("input, textarea") && event.clipboardData.types.includes("text/plain");
    if (!files.length || typing) return;
    event.preventDefault();
    add(files.map((file, index) => new File([file], pastedName(file, index), { type: file.type })));
  });
  zone.addEventListener("click", () => input.click());
  input.addEventListener("change", () => { add([...input.files]); input.value = ""; });
  // Dragging from File Explorer can leave Explorer active; land in the field on return.
  window.addEventListener("focus", () => {
    if (field && (document.activeElement === document.body || !document.activeElement)) field.focus();
  });
}

// ---- Search and filters ----

export function matchesSearch(record, query) {
  const text = [record.label, record.notes, record.originalFilename, record.lastUsedOn, describe(record).badge]
    .join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

const FILTERS = ["All", "Pinned", "Docs", "Images", "Other"];
export const matchesFilter = (record, name) =>
  name === "All" || (name === "Pinned" ? record.pinned : describe(record).group === name);

export function renderFilters(container, items, current, choose) {
  redraw(container, FILTERS.map((name) => h("button", {
    type: "button", "aria-pressed": String(name === current), data: { focusKey: `filter-${name}` },
    onclick: () => choose(name),
  }, name, " ", h("span", { class: "count" }, String(items.filter((record) => matchesFilter(record, name)).length)))));
}

// ---- Pin and the details form ----

export function pinButton(record) {
  const label = record.pinned ? "Unpin" : "Pin to top";
  return h("button", {
    type: "button", class: `star${record.pinned ? " on" : ""}`, title: label,
    "aria-label": label, "aria-pressed": String(record.pinned), data: { focusKey: `pin-${record.id}` },
    onclick: guard((event) => { event.stopPropagation(); return updateItem(record.id, { pinned: !record.pinned }); }),
  }, record.pinned ? "★" : "☆");
}

// Both fields save by themselves shortly after typing stops, or on leaving the field.
export function createDetailsForm(record) {
  const state = h("p", { class: "muted save-state", role: "status" }, "Changes save automatically");
  const controls = {};
  const timers = {};

  const save = guard(async (name) => {
    clearTimeout(timers[name]);
    delete timers[name];
    try { await updateItem(record.id, { [name]: controls[name].value }); }
    catch (error) { state.textContent = "Not saved"; throw error; }
    state.textContent = "Saved";
  });

  const field = (name, label, control) => {
    control.id = `field-${name}`;
    control.value = record[name];
    controls[name] = control;
    control.addEventListener("input", () => {
      state.textContent = "Saving…";
      clearTimeout(timers[name]);
      timers[name] = setTimeout(() => save(name), 300);
    });
    control.addEventListener("blur", () => { if (timers[name]) save(name); });
    if (control.tagName === "INPUT") {
      control.addEventListener("keydown", (event) => { if (event.key === "Enter") save(name); });
    }
    return h("div", { class: `field ${name}` }, h("label", { htmlFor: control.id }, label), control);
  };

  return {
    el: h("div", { class: "details-form" },
      field("label", "Label or tag", h("input", { type: "text", autocomplete: "off", placeholder: "Add a label" })),
      field("notes", "Notes", h("textarea", { rows: 8, placeholder: "Anything you want to find this file by later" })),
      state),
    focus: (name) => controls[name].focus(),
    // Shows edits made in another window without touching a field being typed in.
    sync(latest) {
      for (const [name, control] of Object.entries(controls)) {
        if (!timers[name] && control !== document.activeElement && control.value !== latest[name]) {
          control.value = latest[name];
        }
      }
    },
    flush: () => Promise.all(Object.keys(timers).map(save)),
  };
}

// Coordinates card drags through background.js so dropping works on other tabs,
// Chrome Split View panes, and other Chrome windows (including other virtual desktops).
export function createCardDrag({ onNeedAccess } = {}) {
  let originWindowId = null;
  chrome.windows?.getCurrent().then((win) => { originWindowId = win?.id ?? null; }).catch(() => {});
  let active = null; // { sessionId, port, startPromise }

  function start(event, record) {
    event.dataTransfer.setData(DRAG_TYPE, "1");
    event.dataTransfer.effectAllowed = "copy";
    if (!chrome.runtime?.id) {
      active = null;
      toast("PocketDrop was updated or restarted. Close and reopen the side panel, then try again.", true);
      return;
    }
    const sessionId = crypto.randomUUID();
    // Port is a keep-alive / cleanup optimization; never let it abort drag-start.
    let port = null;
    try {
      port = chrome.runtime.connect({ name: "pocketdrop-drag" });
      port.postMessage({ type: "bind", sessionId });
    } catch (error) {
      console.warn(error);
      port = null;
    }
    let startPromise;
    try {
      startPromise = chrome.runtime.sendMessage({
        type: "drag-start",
        sessionId,
        originWindowId,
        record: { id: record.id, name: record.originalFilename, mime: record.mime, ...matchInfo(record) },
      }).catch((error) => {
        console.warn(error);
        const invalidated = /invalidated/i.test(error?.message || "");
        return {
          allowAllSites: invalidated ? undefined : false,
          injectedCount: 0,
          originError: invalidated
            ? "PocketDrop was updated or restarted. Close and reopen the side panel, then try again."
            : (error?.message || ""),
        };
      });
    } catch (error) {
      console.warn(error);
      startPromise = Promise.resolve({
        injectedCount: 0,
        originError: "PocketDrop was updated or restarted. Close and reopen the side panel, then try again.",
      });
    }
    active = { sessionId, port, startPromise };
  }

  async function end(event) {
    const missed = event.dataTransfer.dropEffect === "none";
    const current = active;
    active = null;
    if (!current) return;
    const endSummary = await chrome.runtime.sendMessage({ type: "drag-end", sessionId: current.sessionId }).catch(() => null);
    try { current.port?.disconnect(); } catch {}
    // If drag-end arrived before drag-start finished, merge startPromise so permission/injection info isn't lost.
    const summary = endSummary?.known ? endSummary : { ...(await current.startPromise), ...endSummary };
    if (summary?.handled) return;
    // Always warn when zero tabs could be injected — contenteditable chat boxes set dropEffect to
    // "copy"/"move" even for an empty drag, which otherwise hides the failure completely.
    if (summary?.injectedCount === 0) {
      if (summary.allowAllSites === false) onNeedAccess?.();
      toast(
        summary.originError ||
          (summary.allowAllSites === false
            ? "To drag files into websites (and keep access after restarts), press Allow access first."
            : "Chrome doesn't let extensions add files to this page. Open the form or chat first."),
        true,
      );
      return;
    }
    if (!missed) return;
    if (summary?.allowAllSites === false) {
      onNeedAccess?.();
      toast("The page didn't get the file. To drag into other tabs or windows, press Allow access first.", true);
    } else {
      toast("The page didn't get the file. For a desktop folder, app, or another Chrome profile, drag the Download icon instead.", true);
    }
  }

  return { start, end };
}

// Redraws a list while keeping keyboard focus on the same button.
export function redraw(container, nodes) {
  const key = container.contains(document.activeElement) && document.activeElement.dataset.focusKey;
  container.replaceChildren(...nodes);
  if (key) container.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
}
