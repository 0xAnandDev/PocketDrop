// What we know about file types: badge, filter group, preview and matching.

const DOCX = "application/vnd.openxmlformats-officedocument.";
// extension: [MIME type, badge, group, preview]
const TYPES = {
  pdf: ["application/pdf", "PDF", "Docs", "pdf"],
  doc: ["application/msword", "DOC", "Docs"],
  docx: [`${DOCX}wordprocessingml.document`, "DOC", "Docs"],
  odt: ["application/vnd.oasis.opendocument.text", "DOC", "Docs"],
  rtf: ["application/rtf", "DOC", "Docs"],
  xls: ["application/vnd.ms-excel", "XLS", "Docs"],
  xlsx: [`${DOCX}spreadsheetml.sheet`, "XLS", "Docs"],
  ods: ["application/vnd.oasis.opendocument.spreadsheet", "XLS", "Docs"],
  ppt: ["application/vnd.ms-powerpoint", "PPT", "Docs"],
  pptx: [`${DOCX}presentationml.presentation`, "PPT", "Docs"],
  odp: ["application/vnd.oasis.opendocument.presentation", "PPT", "Docs"],
  epub: ["application/epub+zip", "EPUB", "Docs"],
  txt: ["text/plain", "TXT", "Docs", "text"],
  md: ["text/markdown", "MD", "Docs", "text"],
  csv: ["text/csv", "CSV", "Docs", "text"],
  tsv: ["text/tab-separated-values", "TSV", "Docs", "text"],
  png: ["image/png", "IMG", "Images", "image"],
  jpg: ["image/jpeg", "IMG", "Images", "image"],
  jpeg: ["image/jpeg", "IMG", "Images", "image"],
  jfif: ["image/jpeg", "IMG", "Images", "image"],
  webp: ["image/webp", "IMG", "Images", "image"],
  gif: ["image/gif", "IMG", "Images", "image"],
  avif: ["image/avif", "IMG", "Images", "image"],
  bmp: ["image/bmp", "IMG", "Images", "image"],
  ico: ["image/x-icon", "IMG", "Images", "image"],
  svg: ["image/svg+xml", "SVG", "Images", "image"],
  heic: ["image/heic", "IMG", "Images"],
  tif: ["image/tiff", "IMG", "Images"],
  tiff: ["image/tiff", "IMG", "Images"],
  zip: ["application/zip", "ZIP", "Other"],
  rar: ["application/vnd.rar", "RAR", "Other"],
  "7z": ["application/x-7z-compressed", "7Z", "Other"],
  gz: ["application/gzip", "GZ", "Other"],
  tar: ["application/x-tar", "TAR", "Other"],
  mp3: ["audio/mpeg", "MP3", "Other"],
  wav: ["audio/wav", "WAV", "Other"],
  mp4: ["video/mp4", "MP4", "Other"],
  webm: ["video/webm", "WEBM", "Other"],
  mov: ["video/quicktime", "MOV", "Other"],
  json: ["application/json", "JSON", "Other", "text"],
  xml: ["text/xml", "XML", "Other", "text"],
  html: ["text/html", "HTML", "Other", "text"],
  css: ["text/css", "CSS", "Other", "text"],
  js: ["text/javascript", "JS", "Other", "text"],
};
for (const ext of ["log", "yml", "yaml", "toml", "ini", "ts", "tsx", "jsx", "py", "java", "c", "h", "cpp", "cs",
  "go", "rs", "rb", "php", "sh", "ps1", "bat", "sql", "sol", "tex"]) {
  TYPES[ext] = ["text/plain", ext.toUpperCase(), "Other", "text"];
}

// Other names that sites use for the same thing.
const SAME_EXTENSIONS = [["jpg", "jpeg", "jfif"], ["tif", "tiff"], ["htm", "html"], ["yml", "yaml"], ["md", "markdown"]];
const SAME_TYPES = [
  ["application/zip", "application/x-zip-compressed", "application/x-zip"],
  ["application/vnd.rar", "application/x-rar-compressed"],
  ["image/jpeg", "image/jpg", "image/pjpeg"],
  ["text/csv", "application/csv", "application/vnd.ms-excel.csv"],
  ["text/markdown", "text/x-markdown"],
  ["text/javascript", "application/javascript"],
  ["text/xml", "application/xml"],
  ["image/x-icon", "image/vnd.microsoft.icon"],
  ["application/rtf", "text/rtf"],
];
const family = (groups, value) => groups.find((group) => group.includes(value)) || [value];

export function extensionOf(name) {
  const match = /[^.]\.([a-z0-9]{1,10})$/i.exec(name);
  const ext = match ? match[1].toLowerCase() : "";
  return ext === "htm" ? "html" : ext === "markdown" ? "md" : ext;
}

// The extension is the better guide: Windows often reports no type, or an odd one.
export function mimeOf(name, reported = "") {
  const given = reported.split(";")[0].trim().toLowerCase();
  return TYPES[extensionOf(name)]?.[0] || (/^[\w.+-]+\/[\w.+-]+$/.test(given) ? given : "application/octet-stream");
}

export function describe({ originalFilename, mime }) {
  const ext = extensionOf(originalFilename);
  const known = TYPES[ext] || Object.values(TYPES).find((type) => type[0] === mime && mime !== "text/plain");
  if (known) return { badge: known[1], group: known[2], preview: known[3] || null };
  if (mime.startsWith("image/")) return { badge: "IMG", group: "Images", preview: null };
  if (mime.startsWith("text/")) return { badge: "TXT", group: "Docs", preview: "text" };
  return { badge: ext && ext.length <= 5 ? ext.toUpperCase() : "FILE", group: "Other", preview: null };
}

// Everything attach.js needs to compare a file with a page's accept="…" list.
export function matchInfo({ originalFilename, mime }) {
  const ext = extensionOf(originalFilename);
  return {
    kind: ext ? ext.toUpperCase() : describe({ originalFilename, mime }).badge,
    exts: ext ? family(SAME_EXTENSIONS, ext).map((name) => `.${name}`) : [],
    mimes: family(SAME_TYPES, mime),
  };
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1023.95 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value)} ${units[unit]}`;
}
