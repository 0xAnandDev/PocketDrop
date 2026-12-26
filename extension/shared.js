// UI pieces used by both the side panel and the library.
import {
  STATUSES, saveFiles, updateResume, deleteResume, getFile,
  getBackupState, snoozeReminder, buildBackup, markBackedUp,
} from "./db.js";

// Marks a drag as one of our cards. attach.js checks for the same name.
export const DRAG_TYPE = "application/x-resume-valet";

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
  const base = cleanPart(record.originalFilename.replace(/\.pdf$/i, "")) || "Resume";
  return [base, cleanPart(record.company), isoDate(record.savedAt)].filter(Boolean).join("_") + ".pdf";
}

export const downloadResume = guard(async (record, smart = false) => {
  const blob = await getFile(record.id);
  if (!blob) throw new Error("This resume is no longer in the library.");
  downloadBlob(blob, smart ? smartName(record) : record.originalFilename);
});

// ---- Backup ----

export const exportBackup = guard(async () => {
  const filename = `ResumeValet-backup-${isoDate(Date.now())}.json`;
  // With the save dialog we know if the person cancelled, and then the reminder stays.
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "Resume Valet backup", accept: { "application/json": [".json"] } }],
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
  toast(`Backup saved with ${total} resume${total === 1 ? "" : "s"}.`);
});

export async function renderReminder(container) {
  const { count, due } = await getBackupState();
  container.hidden = !due;
  if (!due) return container.replaceChildren();
  container.replaceChildren(
    h("p", {}, h("strong", {}, `${count} new resumes since your last backup.`),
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
        h("h2", {}, "Delete this resume?"),
        h("p", {}, `${record.company || "No company"} · ${record.originalFilename}`),
        h("p", { class: "muted" }, `Saved ${exactTime(record.savedAt)}. You can only get it back from a backup.`),
        h("div", { class: "row end" },
          h("button", { value: "cancel", autofocus: true }, "Keep it"),
          h("button", { value: "delete", class: "danger" }, "Delete"))));
    dialog.addEventListener("close", guard(async () => {
      const confirmed = dialog.returnValue === "delete";
      dialog.remove();
      if (confirmed) {
        await deleteResume(record.id);
        toast("Resume deleted.");
      }
      resolve(confirmed);
    }));
    document.body.append(dialog);
    dialog.showModal();
  });
}

// ---- Adding PDFs, then asking for the company ----

export function setupAdding({ zone, input, promptBox }) {
  let queue = [];
  let total = 0;
  let field = null;

  const storeTyped = async () => {
    const value = field?.value.trim();
    if (value && queue[0]) await updateResume(queue[0].id, { company: value });
  };

  const show = () => {
    const record = queue[0];
    promptBox.hidden = !record;
    if (!record) { field = null; return promptBox.replaceChildren(); }
    field = h("input", { type: "text", id: "company-prompt", autocomplete: "off", placeholder: "e.g. Infosys" });
    const step = total > 1 ? ` (${total - queue.length + 1} of ${total})` : "";
    const form = h("form", {},
      h("label", { htmlFor: "company-prompt" }, `Saved. Which company is it for?${step}`),
      h("p", { class: "muted filename" }, record.originalFilename),
      field,
      h("div", { class: "row" },
        h("button", { class: "primary" }, "Save company"),
        h("button", { type: "button", onclick: () => next(false) }, "Skip")),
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

  const add = guard(async (files) => {
    if (!files.length) return;
    const { saved, rejected } = await saveFiles(files);
    if (saved.length) {
      await storeTyped(); // keep a half-typed name with the resume it belongs to
      queue = [...saved];
      total = saved.length;
      show();
    }
    if (rejected.length) {
      toast(`Not saved: ${rejected.map((r) => `${r.name} (${r.reason})`).join(", ")}`, true);
    } else {
      toast(saved.length === 1 ? "Resume saved." : `${saved.length} resumes saved.`);
    }
  });

  // The whole page accepts drops, so a near miss never navigates away to the PDF.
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
    add([...event.dataTransfer.files]);
  });
  zone.addEventListener("click", () => input.click());
  input.addEventListener("change", () => { add([...input.files]); input.value = ""; });
  // Dragging from File Explorer can leave Explorer active; land in the field on return.
  window.addEventListener("focus", () => {
    if (field && (document.activeElement === document.body || !document.activeElement)) field.focus();
  });
}

// ---- Search ----

export function matchesSearch(record, query) {
  const text = [record.company, record.role, record.jobDescription, record.notes, record.status, record.lastUsedOn, record.originalFilename]
    .join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

// ---- Star, status and the details form ----

export function starButton(record) {
  const label = record.starred ? "Remove star" : "Star this resume";
  return h("button", {
    type: "button", class: `star${record.starred ? " on" : ""}`, title: label,
    "aria-label": label, "aria-pressed": String(record.starred), data: { focusKey: `star-${record.id}` },
    onclick: guard((event) => { event.stopPropagation(); return updateResume(record.id, { starred: !record.starred }); }),
  }, record.starred ? "★" : "☆");
}

export const statusTag = (status) => h("span", { class: `status ${status.toLowerCase()}` }, status);

export function webUrl(text) {
  try {
    const url = new URL(text.trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

async function currentTabUrl() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = webUrl(tab?.url || "");
  if (!url) {
    throw new Error("Chrome hasn't shared this tab's address. Go to the job page, click the Resume Valet toolbar icon there and try again, or paste the link.");
  }
  return url;
}

// Every field saves by itself shortly after typing stops, or on leaving the field.
export function createDetailsForm(record, { allowTabUrl = false } = {}) {
  const state = h("p", { class: "muted save-state", role: "status" }, "Changes save automatically");
  const controls = {};
  const timers = {};

  const save = guard(async (name) => {
    clearTimeout(timers[name]);
    delete timers[name];
    try { await updateResume(record.id, { [name]: controls[name].value }); }
    catch (error) { state.textContent = "Not saved"; throw error; }
    state.textContent = "Saved";
  });

  const field = (name, label, control, extra) => {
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
    return h("div", { class: `field ${name}` }, h("label", { htmlFor: control.id }, label), control, extra);
  };

  const input = (placeholder = "") => h("input", { type: "text", autocomplete: "off", placeholder });
  const link = h("a", { target: "_blank", rel: "noopener noreferrer" }, "Open job link");
  const refreshLink = () => {
    const url = webUrl(controls.jobUrl.value);
    link.hidden = !url;
    if (url) link.href = url; else link.removeAttribute("href");
  };
  const useTab = allowTabUrl && h("button", {
    type: "button",
    onclick: guard(async () => {
      controls.jobUrl.value = await currentTabUrl();
      refreshLink();
      await save("jobUrl");
    }),
  }, "Use current tab URL");

  const el = h("div", { class: "details-form" },
    field("company", "Company", input("Add company")),
    field("role", "Job role", input("e.g. Frontend Developer")),
    field("status", "Status", h("select", {}, ...STATUSES.map((status) => h("option", {}, status)))),
    field("jobUrl", "Job link", input("https://"), h("div", { class: "row" }, useTab, link)),
    field("notes", "Notes", h("textarea", { rows: 3 })),
    field("jobDescription", "Full job description",
      h("textarea", { rows: 10, placeholder: "Paste the whole job post, so you still have it if the page is taken down." })),
    state);
  controls.jobUrl.addEventListener("input", refreshLink);
  refreshLink();

  return {
    el,
    focus: (name) => controls[name].focus(),
    // Shows edits made in another window without touching a field being typed in.
    sync(latest) {
      for (const [name, control] of Object.entries(controls)) {
        if (!timers[name] && control !== document.activeElement && control.value !== latest[name]) {
          control.value = latest[name];
        }
      }
      refreshLink();
    },
    flush: () => Promise.all(Object.keys(timers).map(save)),
  };
}

// Redraws a list while keeping keyboard focus on the same button.
export function redraw(container, nodes) {
  const key = container.contains(document.activeElement) && document.activeElement.dataset.focusKey;
  container.replaceChildren(...nodes);
  if (key) container.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
}
