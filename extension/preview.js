// Shows a file inside the panel or library, or its details when Chrome cannot.
import { getFile } from "./db.js";
import { describe, formatSize } from "./types.js";
import { h } from "./shared.js";

const TEXT_LIMIT = 300 * 1024;

function decodeText(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

const noPreview = (record, reason) => h("div", { class: "no-preview" },
  h("span", { class: "badge big" }, describe(record).badge),
  h("p", {}, reason),
  h("p", { class: "muted" }, `${formatSize(record.size)} · ${record.mime}`));

// Fills the box and returns a function that frees the memory behind the preview.
// stillWanted() is checked after loading, in case another file was opened meanwhile.
export async function showPreview(record, box, stillWanted = () => true) {
  const { preview } = describe(record);
  const ext = record.originalFilename.split(".").pop().toUpperCase();
  if (!preview) {
    box.replaceChildren(noPreview(record, `Chrome can't show ${record.originalFilename.includes(".") ? `${ext} files` : "this file"}. Download it to open it in its own app.`));
    return () => {};
  }
  const blob = await getFile(record.id);
  if (!stillWanted()) return () => {};
  if (!blob) throw new Error("This file is no longer in PocketDrop.");

  if (preview === "text") {
    const text = decodeText(new Uint8Array(await blob.slice(0, TEXT_LIMIT).arrayBuffer()));
    if (!stillWanted()) return () => {};
    box.replaceChildren(h("pre", { tabIndex: 0 }, text,
      blob.size > TEXT_LIMIT && `\n\n… Showing the first ${formatSize(TEXT_LIMIT)} of ${formatSize(blob.size)}.`));
    return () => {};
  }

  // The type is set here, so nothing stored can ever run as a web page.
  const type = preview === "pdf" ? "application/pdf" : record.mime;
  const url = URL.createObjectURL(new Blob([blob], { type }));
  box.replaceChildren(preview === "pdf"
    ? h("iframe", { src: url, title: `Preview of ${record.originalFilename}` })
    : h("img", {
      src: url, alt: `Preview of ${record.originalFilename}`, draggable: false,
      onerror: () => box.replaceChildren(noPreview(record, "This image can't be shown. It may be damaged.")),
    }));
  return () => URL.revokeObjectURL(url);
}
