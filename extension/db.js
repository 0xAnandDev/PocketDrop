// Storage layer. Everything lives in this extension's own IndexedDB.
//   resumes: searchable details   files: the PDF blobs   meta: backup counters

// The storage name stays from version 1, when this was called ResumeVault,
// so resumes saved back then are still found.
const DB_NAME = "resumevault";
const DB_VERSION = 1;
export const BACKUP_SCHEMA = 1;
export const REMIND_EVERY = 10;
export const STATUSES = ["Draft", "Applied", "Shortlisted", "Interview"];
const TEXT_FIELDS = ["company", "role", "jobUrl", "notes", "jobDescription"];
// Where the resume was last put into an upload form. Older resumes may lack these.
const NEVER_USED = { lastUsedOn: "", lastUsedAt: 0 };

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("resumes", { keyPath: "id" });
      db.createObjectStore("files");
      db.createObjectStore("meta");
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
async function transact(stores, mode, work) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode, { durability: "strict" });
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

// ---- Resumes ----

const newestFirst = (a, b) => b.savedAt - a.savedAt;

export async function listResumes() {
  const all = await transact(["resumes"], "readonly", (tx, done) => {
    const request = tx.objectStore("resumes").getAll();
    request.onsuccess = () => done(request.result);
  });
  return all.sort(newestFirst);
}

export function getFile(id) {
  return transact(["files"], "readonly", (tx, done) => {
    const request = tx.objectStore("files").get(id);
    request.onsuccess = () => done(request.result || null);
  });
}

function looksLikePdf(bytes) {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");
}

// Each file gets its own transaction, so one bad file never affects the others.
export async function saveFiles(files) {
  const saved = [];
  const rejected = [];
  const now = Date.now();
  for (const [index, file] of [...files].entries()) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!looksLikePdf(bytes)) {
        rejected.push({ name: file.name, reason: "not a PDF" });
        continue;
      }
      const record = {
        id: crypto.randomUUID(),
        originalFilename: file.name,
        // One extra millisecond per file keeps the order stable within a single drop.
        savedAt: now + index,
        size: bytes.length,
        company: "", role: "", jobUrl: "", notes: "", jobDescription: "",
        status: "Draft",
        starred: false,
        ...NEVER_USED,
      };
      await transact(["resumes", "files", "meta"], "readwrite", (tx) => {
        tx.objectStore("resumes").add(record);
        tx.objectStore("files").add(new Blob([bytes], { type: "application/pdf" }), record.id);
        const meta = tx.objectStore("meta");
        const counter = meta.get("sinceBackup");
        counter.onsuccess = () => meta.put((counter.result || 0) + 1, "sinceBackup");
      });
      saved.push(record);
    } catch (error) {
      const full = error?.name === "QuotaExceededError";
      rejected.push({ name: file.name, reason: full ? "your disk is full" : "could not be read or saved" });
    }
  }
  if (saved.length) notify();
  return { saved, rejected };
}

async function patchResume(id, clean) {
  await transact(["resumes"], "readwrite", (tx) => {
    const store = tx.objectStore("resumes");
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, ...clean });
    };
  });
  notify();
}

export const recordUse = (id, site) => patchResume(id, { lastUsedOn: site, lastUsedAt: Date.now() });

// Changes only the given fields, so two open windows cannot undo each other's edits.
export async function updateResume(id, patch) {
  const clean = {};
  for (const field of TEXT_FIELDS) {
    if (field in patch) clean[field] = String(patch[field]);
  }
  if ("starred" in patch) clean.starred = Boolean(patch.starred);
  if (STATUSES.includes(patch.status)) clean.status = patch.status;
  await patchResume(id, clean);
}

export async function deleteResume(id) {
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

// "Later" hides the reminder until another 10 resumes have been saved.
export async function snoozeReminder() {
  await transact(["meta"], "readwrite", (tx) => {
    const meta = tx.objectStore("meta");
    const since = meta.get("sinceBackup");
    since.onsuccess = () => meta.put(since.result || 0, "snoozedAt");
  });
  notify();
}

// Subtracts what the backup covered, so a resume saved mid-export still counts.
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

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function buildBackup() {
  const { count: countAtStart } = await getBackupState();
  const resumes = await listResumes();
  const head = { app: "ResumeValet", schemaVersion: BACKUP_SCHEMA, exportedAt: new Date().toISOString() };
  const parts = [JSON.stringify(head).slice(0, -1), ',"resumes":[\n'];
  let total = 0;
  for (const record of resumes) {
    const blob = await getFile(record.id);
    if (!blob) continue; // deleted in another window while exporting
    const pdfBase64 = await blobToBase64(blob);
    parts.push(total ? ",\n" : "", JSON.stringify({ ...record, pdfBase64 }));
    total++;
  }
  parts.push("\n]}\n");
  return { blob: new Blob(parts, { type: "application/json" }), total, countAtStart };
}

function parseEntry(entry, position) {
  const problem = () => new Error(`Resume ${position} in this backup is damaged. Nothing was imported.`);
  if (!entry || typeof entry.id !== "string" || !entry.id || !Number.isFinite(entry.savedAt) ||
      typeof entry.originalFilename !== "string" || typeof entry.pdfBase64 !== "string") throw problem();
  let bytes;
  try { bytes = base64ToBytes(entry.pdfBase64); } catch { throw problem(); }
  if (!looksLikePdf(bytes) || (Number.isFinite(entry.size) && entry.size !== bytes.length)) throw problem();
  const record = {
    id: entry.id,
    originalFilename: entry.originalFilename,
    savedAt: entry.savedAt,
    size: bytes.length,
    status: STATUSES.includes(entry.status) ? entry.status : "Draft",
    starred: entry.starred === true,
    lastUsedOn: typeof entry.lastUsedOn === "string" ? entry.lastUsedOn : "",
    lastUsedAt: Number.isFinite(entry.lastUsedAt) ? entry.lastUsedAt : 0,
  };
  for (const field of TEXT_FIELDS) record[field] = typeof entry[field] === "string" ? entry[field] : "";
  return { record, blob: new Blob([bytes], { type: "application/pdf" }) };
}

// All or nothing: the whole file is checked before anything is written.
// Resumes whose ID already exists are left exactly as they are.
export async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); }
  catch { throw new Error("This file is not a readable Resume Valet backup."); }
  if (!["ResumeValet", "ResumeVault"].includes(data?.app) || !Array.isArray(data.resumes)) {
    throw new Error("This file is not a Resume Valet backup.");
  }
  if (data.schemaVersion !== BACKUP_SCHEMA) {
    throw new Error("This backup was made by a different version of Resume Valet.");
  }
  const entries = data.resumes.map((entry, index) => parseEntry(entry, index + 1));
  const result = await transact(["resumes", "files"], "readwrite", (tx, done) => {
    const resumes = tx.objectStore("resumes");
    const files = tx.objectStore("files");
    const tally = { added: 0, skipped: 0 };
    done(tally);
    const keys = resumes.getAllKeys();
    keys.onsuccess = () => {
      const known = new Set(keys.result);
      for (const { record, blob } of entries) {
        if (known.has(record.id)) { tally.skipped++; continue; }
        known.add(record.id);
        resumes.add(record);
        files.add(blob, record.id);
        tally.added++;
      }
    };
  });
  if (result.added) notify();
  return result;
}
