// Runs inside the job page, only when a resume is dragged or "Attach" is pressed.
// It is sent to the page as text, so it must not use anything outside this function.
//
// It highlights every upload slot that accepts a PDF. Dropping on (or clicking) one
// puts the resume in it, as if it had been picked in the page's own file dialog.
export function showSlots({ id, name, mode }) {
  globalThis.__resumeValet?.close();

  const MAX_LEVELS = 6;
  const events = new AbortController();
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  // Inline styles keep the page's own CSS and security policy from interfering.
  host.style.cssText = "all:initial;position:fixed;inset:0 auto auto 0;width:0;height:0;overflow:visible;z-index:2147483647;display:block";
  host.popover = "manual";
  // Anything outside an open modal dialog cannot be clicked, so go inside it.
  (document.querySelector("dialog:modal") || document.documentElement).append(host);
  host.showPopover();

  // ---- Finding the slots ----

  function fileInputs(scope) {
    const found = [];
    for (const el of scope.querySelectorAll("*")) {
      if (el.localName === "input" && el.type === "file") found.push(el);
      const shadow = chrome.dom.openOrClosedShadowRoot(el);
      if (shadow) found.push(...fileInputs(shadow));
    }
    return found;
  }

  function takesPdf(input) {
    if (input.matches(":disabled")) return false;
    const accept = input.accept.toLowerCase().split(",").map((part) => part.trim()).filter(Boolean);
    return !accept.length || accept.some((part) =>
      [".pdf", "pdf", "application/pdf", "application/*", "*/*", "*", ".*"].includes(part));
  }

  function isUsable(el) {
    const box = el.getBoundingClientRect();
    return box.width >= 24 && box.height >= 12 && getComputedStyle(el).visibility !== "hidden";
  }

  // Sites usually hide the real file input, so find what the person sees in its place.
  function visiblePart(input, all) {
    for (const el of [input, ...(input.labels || [])]) if (isUsable(el)) return el;
    let el = input;
    for (let level = 0; level < MAX_LEVELS; level++) {
      el = el.parentElement || el.getRootNode().host;
      if (!el || el === document.body || el === document.documentElement) return null;
      if (all.some((other) => other !== input && el.contains(other))) return null;
      const box = el.getBoundingClientRect();
      if (isUsable(el) && box.width * box.height < innerWidth * innerHeight * 0.6) return el;
    }
    return null;
  }

  const inputs = fileInputs(document);
  const slots = inputs.filter(takesPdf)
    .map((input) => ({ input, part: visiblePart(input, inputs) }))
    .filter((slot) => slot.part);

  // ---- Putting the file in ----

  async function loadFile() {
    const reply = await chrome.runtime.sendMessage({ type: "get-file", id });
    if (!reply?.base64) throw new Error("no file");
    const binary = atob(reply.base64);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new File([bytes], name, { type: "application/pdf" });
  }

  function carrier(file) {
    const data = new DataTransfer();
    data.items.add(file);
    return data;
  }

  function putInInput(input, file) {
    input.files = carrier(file).files;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    return true;
  }

  // For drop areas with no file input: replay the drop with the real file.
  function dropOnPage(target, point, file) {
    const dataTransfer = carrier(file);
    const send = (type) => !target.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, composed: true, dataTransfer, clientX: point.x, clientY: point.y,
    }));
    send("dragenter");
    const accepted = send("dragover");
    return send("drop") || accepted;
  }

  async function place(put) {
    stopChoosing();
    let message = `Added ${name}. Check that it shows here before you submit.`;
    try {
      if (put(await loadFile())) chrome.runtime.sendMessage({ type: "attached", id });
      else message = "This spot doesn't take files. Drop on a highlighted box.";
    } catch (error) {
      console.error("Resume Valet:", error);
      message = "The resume could not be added. Reload this page and try again.";
    }
    say(message);
  }

  // ---- What the person sees ----

  function paint(el, css) { el.style.cssText = `all:initial;position:fixed;box-sizing:border-box;${css}`; return el; }

  function say(message) {
    const note = paint(document.createElement("div"),
      "left:50%;top:18px;transform:translateX(-50%);max-width:min(440px,90vw);padding:12px 18px;background:#1b2a41;color:#fff;border-radius:3px;font:15px/1.4 Georgia,serif;box-shadow:0 4px 18px rgb(0 0 0/35%)");
    note.setAttribute("role", "status");
    note.textContent = message;
    root.append(note);
    setTimeout(close, 6000);
  }

  const boxes = slots.map(({ input, part }) => {
    const box = document.createElement("div");
    box.textContent = mode === "drag" ? "Drop resume here" : "Put resume here";
    root.append(box);
    box.addEventListener("click", () => place((file) => putInInput(input, file)));
    return { box, part, input };
  });

  let hovered = null;
  function position() {
    for (const { box, part } of boxes) {
      const at = part.getBoundingClientRect();
      const width = Math.max(at.width, 170);
      const height = Math.max(at.height, 46);
      const on = box === hovered;
      paint(box, `left:${Math.max(0, at.left)}px;top:${at.top + (at.height - height) / 2}px;width:${width}px;height:${height}px;` +
        "display:flex;align-items:center;justify-content:center;text-align:center;cursor:pointer;pointer-events:auto;border-radius:3px;" +
        `border:2px dashed #7a1f2b;font:bold 15px Georgia,serif;color:${on ? "#fff" : "#7a1f2b"};background:${on ? "#7a1f2b" : "rgb(255 253 247/92%)"}`);
    }
  }
  position();
  const follow = setInterval(position, 100); // keeps up with scrolling

  function stopChoosing() {
    events.abort();
    clearInterval(follow);
    for (const { box } of boxes) box.remove();
  }
  function close() {
    stopChoosing();
    host.remove();
  }

  // Listed first and in the capture phase, so the page never sees the half-empty drag.
  const listen = (type, handler) =>
    window.addEventListener(type, handler, { capture: true, signal: events.signal });
  // A drop just outside a box still counts, and the nearest box wins.
  const NEAR = 16;
  function boxAt(event) {
    let best = null;
    for (const entry of boxes) {
      const at = entry.box.getBoundingClientRect();
      const dx = Math.max(at.left - event.clientX, 0, event.clientX - at.right);
      const dy = Math.max(at.top - event.clientY, 0, event.clientY - at.bottom);
      const distance = Math.hypot(dx, dy);
      if (distance <= NEAR && (!best || distance < best.distance)) best = { entry, distance };
    }
    return best?.entry;
  }

  if (mode === "drag") {
    const own = (event) => event.isTrusted && event.dataTransfer?.types.includes("application/x-resume-valet");
    for (const type of ["dragenter", "dragover", "dragleave"]) {
      listen(type, (event) => {
        if (!own(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (type === "dragover") event.dataTransfer.dropEffect = "copy";
        hovered = type === "dragleave" ? null : boxAt(event)?.box || null;
      });
    }
    listen("drop", (event) => {
      if (!own(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const slot = boxAt(event);
      const target = event.composedPath()[0];
      const point = { x: event.clientX, y: event.clientY };
      place((file) => slot ? putInInput(slot.input, file) : dropOnPage(target, point, file));
    });
  } else {
    listen("keydown", (event) => { if (event.key === "Escape") close(); });
    listen("pointerdown", (event) => { if (event.target !== host) close(); });
    listen("pointermove", (event) => { hovered = boxAt(event)?.box || null; });
  }

  globalThis.__resumeValet = {
    close,
    stopChoosing,
    fillOnly: () => place((file) => putInInput(boxes[0].input, file)),
  };
  return boxes.length;
}
