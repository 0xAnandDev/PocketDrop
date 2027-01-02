// Storage layer. Everything lives in this extension's own IndexedDB.
//   resumes: searchable details   files: the file contents   meta: backup counters
import { mimeOf, formatSize } from "./types.js";

// These names stay from version 1, when this was a resume tool called ResumeVault,
// so files saved back then are still found.
const DB_NAME = "resumevault";
const DB_VERSION = 2;
export const BACKUP_SCHEMA = 2;
export const REMIND_EVERY = 10;
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const LARGE_FILE_BYTES = 25 * 1024 * 1024;

const text = (value) => (typeof value === "string" ? value : "");

// Versions 1 and 2 kept resumes only, with job details. Details that no longer have
// a field of their own move into the notes, so nothing written is lost.
function fromResumeValet(old) {
  const notes = [
    text(old.jobDescription), text(old.notes),
    old.role && `Role: ${old.role}`,
    old.jobUrl && `Link: ${old.jobUrl}`,
    old.status && old.status !== "Draft" && `Status: ${old.status}`,
  ].filter(Boolean).join("\n\n");
  return {
    id: old.id,
    originalFilename: old.originalFilename,
    mime: old.mime || "application/pdf",
    size: old.size,
    savedAt: old.savedAt,
    label: text(old.company),
    notes,
    pinned: old.starred === true,
    thumb: "",
    lastUsedOn: text(old.lastUsedOn),
    lastUsedAt: old.lastUsedAt || 0,
  };
}

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (event.oldVersion < 1) {
        db.createObjectStore("resumes", { keyPath: "id" });
        db.createObjectStore("files");
        db.createObjectStore("meta");
      } else if (event.oldVersion < 2) {
        // From Resume Valet. Runs in the upgrade itself: either every record moves or none does.
        request.transaction.objectStore("resumes").openCursor().onsuccess = ({ target }) => {
          const cursor = target.result;
          if (!cursor) return;
          cursor.update(fromResumeValet(cursor.value));
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      db.onclose = () => { dbPromise = null; };
      resolve(db);
    };
    request.onerror = () => { dbPromise = null; reject(request.error); };
  });
  return dbPromise;
}

// Runs work(tx, setResult) and resolves only once the transaction has committed.
// Retries once if Chrome closed the cached connection (for example after sleep/wake).
async function transact(stores, mode, work, retried = false) {
  const db = await openDb();
  let tx;
  try {
    tx = db.transaction(stores, mode, { durability: "strict" });
  } catch (error) {
    if (!retried && error?.name === "InvalidStateError") {
      dbPromise = null;
      return transact(stores, mode, work, true);
    }
    throw error;
  }
  return new Promise((resolve, reject) => {
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("The change could not be saved."));
    work(tx, (value) => { result = value; });
  });
}

// ---- Change notifications (keeps side panel and library in step) ----

const channel = new BroadcastChannel("resumevault");
const listeners = new Set();
const emit = () => listeners.forEach((listener) => listener());
channel.onmessage = emit;
function notify() { channel.postMessage("changed"); emit(); }
export function onChange(listener) { listeners.add(listener); }

// ---- Files ----

const pinnedThenNewest = (a, b) => b.pinned - a.pinned || b.savedAt - a.savedAt;

export async function listItems() {
  const all = await transact(["resumes"], "readonly", (tx, done) => {
    const request = tx.objectStore("resumes").getAll();
    request.onsuccess = () => done(request.result);
  });
  return all.sort(pinnedThenNewest);
}

export function getFile(id) {
  return transact(["files"], "readonly", (tx, done) => {
    const request = tx.objectStore("files").get(id);
    request.onsuccess = () => done(request.result || null);
  });
}

// Drops slashes, control characters and the invisible marks that can disguise a file type.
export function safeName(name) {
  return name.replace(/[/\\]/g, "_").replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim() || "file";
}

// A small picture for the card, so lists never have to load whole images.
async function makeThumb(blob) {
  if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(blob.type)) return "";
  try {
    const bitmap = await createImageBitmap(blob);
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(96, 96);
    canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
    bitmap.close();
    const small = await canvas.convertToBlob({ type: "image/webp", quality: 0.7 });
    return `data:image/webp;base64,${await blobToBase64(small)}`;
  } catch {
    return ""; // damaged or unusual image: it is still kept, just without a picture
  }
}

// Each file gets its own transaction, so one bad file never affects the others.
export async function saveFiles(files) {
  const saved = [];
  const rejected = [];
  const now = Date.now();
  for (const [index, file] of [...files].entries()) {
    const name = safeName(file.name);
    try {
      if (file.size > MAX_FILE_BYTES) {
        rejected.push({ name, reason: `${formatSize(file.size)} is over the ${formatSize(MAX_FILE_BYTES)} limit` });
        continue;
      }
      const bytes = await file.arrayBuffer();
      if (!bytes.byteLength) {
        rejected.push({ name, reason: "the file is empty, 0 bytes" });
        continue;
      }
      const mime = mimeOf(name, file.type);
      const blob = new Blob([bytes], { type: mime });
      const record = {
        id: crypto.randomUUID(),
        originalFilename: name,
        mime,
        size: blob.size,
        // One extra millisecond per file keeps the order stable within a single drop.
        savedAt: now + index,
        label: "",
        notes: "",
        pinned: false,
        thumb: await makeThumb(blob),
        lastUsedOn: "",
        lastUsedAt: 0,
      };
      await transact(["resumes", "files", "meta"], "readwrite", (tx) => {
        tx.objectStore("resumes").add(record);
        tx.objectStore("files").add(blob, record.id);
        const meta = tx.objectStore("meta");
        const counter = meta.get("sinceBackup");
        counter.onsuccess = () => meta.put((counter.result || 0) + 1, "sinceBackup");
      });
      saved.push(record);
    } catch (error) {
      console.warn(error);
      const full = error?.name === "QuotaExceededError";
      rejected.push({ name, reason: full ? "your disk is full" : "it could not be read" });
    }
  }
  if (saved.length) notify();
  return { saved, rejected };
}

async function patchItem(id, clean) {
  await transact(["resumes"], "readwrite", (tx) => {
    const store = tx.objectStore("resumes");
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, ...clean });
    };
  });
  notify();
}

export const recordUse = (id, site) => patchItem(id, { lastUsedOn: site, lastUsedAt: Date.now() });

// Changes only the given fields, so two open windows cannot undo each other's edits.
export async function updateItem(id, patch) {
  const clean = {};
  for (const field of ["label", "notes"]) {
    if (field in patch) clean[field] = String(patch[field]);
  }
  if ("pinned" in patch) clean.pinned = Boolean(patch.pinned);
  await patchItem(id, clean);
}

export async function deleteItem(id) {
  await transact(["resumes", "files"], "readwrite", (tx) => {
    tx.objectStore("resumes").delete(id);
    tx.objectStore("files").delete(id);
  });
  notify();
}

// ---- Backup reminder ----

export function getBackupState() {
  return transact(["meta"], "readonly", (tx, done) => {
    const meta = tx.objectStore("meta");
    const since = meta.get("sinceBackup");
    const snoozed = meta.get("snoozedAt");
    snoozed.onsuccess = () => {
      const count = since.result || 0;
      done({ count, due: count - (snoozed.result || 0) >= REMIND_EVERY });
    };
  });
}

// "Later" hides the reminder until another 10 files have been saved.
export async function snoozeReminder() {
  await transact(["meta"], "readwrite", (tx) => {
    const meta = tx.objectStore("meta");
    const since = meta.get("sinceBackup");
    since.onsuccess = () => meta.put(since.result || 0, "snoozedAt");
  });
  notify();
}

// Subtracts what the backup covered, so a file saved mid-export still counts.
export async function markBackedUp(countAtStart) {
  await transact(["meta"], "readwrite", (tx) => {
    const meta = tx.objectStore("meta");
    const since = meta.get("sinceBackup");
    since.onsuccess = () => {
      meta.put(Math.max(0, (since.result || 0) - countAtStart), "sinceBackup");
      meta.put(0, "snoozedAt");
    };
  });
  notify();
}

// ---- Backup and restore ----
// A backup is JSON with one file per line. Reading it line by line keeps large
// backups within what Chrome can hold as a single piece of text.

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBytes(encoded) {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function fingerprint(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function buildBackup() {
  const { count: countAtStart } = await getBackupState();
  const items = await listItems();
  const head = { app: "PocketDrop", schemaVersion: BACKUP_SCHEMA, exportedAt: new Date().toISOString() };
  const parts = [`${JSON.stringify(head).slice(0, -1)},"files":[\n`];
  let total = 0;
  for (const record of items) {
    const blob = await getFile(record.id);
    if (!blob) continue; // deleted in another window while exporting
    const sha256 = await fingerprint(await blob.arrayBuffer());
    const line = JSON.stringify({ ...record, sha256, base64: await blobToBase64(blob) });
    parts.push(new Blob([total ? ",\n" : "", line])); // a Blob, so the text can leave memory
    total++;
  }
  parts.push("\n]}\n");
  return { blob: new Blob(parts, { type: "application/json" }), total, countAtStart };
}

async function* readLines(file) {
  const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let held = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const pieces = value.split("\n");
    held.push(pieces[0]);
    for (const piece of pieces.slice(1)) {
      yield held.join("").trim();
      held = [piece];
    }
  }
  yield held.join("").trim();
}

const tryParse = (json) => { try { return JSON.parse(json); } catch { return undefined; } };

// Yields the details line first, then each file's entry.
async function* readBackup(file) {
  const lines = readLines(file);
  const { value: first } = await lines.next();
  const head = tryParse(`${first}]}`);
  if (!head) {
    // Not in our one-line-per-file layout, for example after another program re-saved it.
    const whole = file.size < 300 * 1024 * 1024 ? tryParse(await file.text()) : undefined;
    yield whole;
    yield* whole?.files || whole?.resumes || [];
    return;
  }
  yield head;
  let ended = false;
  for await (const line of lines) {
    if (line === "]}") ended = true;
    else if (line && line !== ",") yield tryParse(line.replace(/,$/, ""));
  }
  if (!ended) throw new Error("This backup is cut off at the end. Nothing was imported.");
}

async function parseEntry(entry, position) {
  const problem = () => new Error(`File ${position} in this backup is damaged. Nothing was imported.`);
  const encoded = entry?.base64 ?? entry?.pdfBase64;
  if (!entry || typeof entry.id !== "string" || !entry.id || !Number.isFinite(entry.savedAt) ||
      typeof entry.originalFilename !== "string" || typeof encoded !== "string") throw problem();
  let bytes;
  try { bytes = base64ToBytes(encoded); } catch { throw problem(); }
  if (!bytes.length || (Number.isFinite(entry.size) && entry.size !== bytes.length)) throw problem();
  if (entry.sha256 && entry.sha256 !== await fingerprint(bytes)) throw problem();
  const from = "pdfBase64" in entry ? fromResumeValet(entry) : entry;
  const name = safeName(entry.originalFilename);
  const mime = mimeOf(name, text(from.mime));
  const record = {
    id: entry.id,
    originalFilename: name,
    mime,
    size: bytes.length,
    savedAt: entry.savedAt,
    label: text(from.label),
    notes: text(from.notes),
    pinned: from.pinned === true,
    thumb: /^data:image\/webp;base64,[A-Za-z0-9+/=]*$/.test(text(from.thumb)) ? from.thumb : "",
    lastUsedOn: text(from.lastUsedOn),
    lastUsedAt: Number.isFinite(from.lastUsedAt) ? from.lastUsedAt : 0,
  };
  return { record, blob: new Blob([bytes], { type: mime }) };
}

// All or nothing: the whole backup is checked before anything is written.
// Files whose ID already exists are left exactly as they are.
export async function importBackup(file) {
  const reading = readBackup(file);
  const { value: head } = await reading.next();
  if (!["PocketDrop", "ResumeValet", "ResumeVault"].includes(head?.app)) {
    throw new Error("This file is not a PocketDrop backup.");
  }
  if (!(head.schemaVersion <= BACKUP_SCHEMA)) {
    throw new Error("This backup was made by a newer version of PocketDrop. Update the extension first.");
  }
  const entries = [];
  for await (const entry of reading) entries.push(await parseEntry(entry, entries.length + 1));
  const result = await transact(["resumes", "files"], "readwrite", (tx, done) => {
    const details = tx.objectStore("resumes");
    const files = tx.objectStore("files");
    const tally = { added: 0, skipped: 0 };
    done(tally);
    const keys = details.getAllKeys();
    keys.onsuccess = () => {
      const known = new Set(keys.result);
      for (const { record, blob } of entries) {
        if (known.has(record.id)) { tally.skipped++; continue; }
        known.add(record.id);
        details.add(record);
        files.add(blob, record.id);
        tally.added++;
      }
    };
  });
  if (result.added) notify();
  return result;
}
