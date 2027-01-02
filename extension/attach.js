// Runs inside the web page, only when a file is dragged or "Attach" is pressed.
// It is sent to the page as text, so it must not use anything outside this function.
//
// It highlights every upload slot on the page. Dropping on (or clicking) one that takes
// this type puts the file in it, as if it had been picked in the page's own file dialog.
// Slots that refuse the type are marked too, with the reason.
export function showSlots({ id, name, mime, kind, exts, mimes, mode, sessionId }) {
  try { globalThis.__pocketDrop?.close(); } catch {}

  const MAX_LEVELS = 6;
  const DRAG_MAX_MS = 120_000;
  const startedAt = Date.now();
  const events = new AbortController();
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  // Inline styles keep the page's own CSS and security policy from interfering.
  host.style.cssText = "all:initial;position:fixed;inset:0 auto auto 0;width:0;height:0;overflow:visible;z-index:2147483647;display:block";
  host.popover = "manual";
  // Anything outside an open modal dialog cannot be clicked, so go inside it.
  (document.querySelector("dialog:modal") || document.documentElement).append(host);
  try { host.showPopover(); } catch {}

  // ---- Finding the slots ----

  function fileInputs(scope) {
    const found = [];
    for (const el of scope.querySelectorAll("*")) {
      if (el.localName === "input" && el.type === "file") found.push(el);
      // Chrome throws here for anything but HTML elements, such as SVG icons.
      let shadow = null;
      if (el instanceof HTMLElement && chrome.dom?.openOrClosedShadowRoot) {
        try { shadow = chrome.dom.openOrClosedShadowRoot(el); } catch {}
      }
      if (shadow) found.push(...fileInputs(shadow));
    }
    return found;
  }

  const acceptList = (input) =>
    input.accept.toLowerCase().split(",").map((part) => part.trim()).filter(Boolean);

  function takesFile(input) {
    const accept = acceptList(input);
    return !accept.length || accept.some((part) =>
      ["*", "*/*", "*.*", ".*"].includes(part) || exts.includes(part) || exts.includes(`.${part}`) || mimes.includes(part) ||
      (part.endsWith("/*") && mimes.some((type) => type.startsWith(part.slice(0, -1)))));
  }

  function whyNot(input) {
    const names = { "image/*": "images", "video/*": "videos", "audio/*": "audio" };
    const takes = [...new Set(acceptList(input).map((part) =>
      names[part] || part.replace(/^\./, "").replace(/^.*[/.]/, "").toUpperCase()))];
    const list = takes.length > 5 ? `${takes.slice(0, 5).join(", ")} and similar` : takes.join(", ");
    return `only takes ${list}`;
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

  const inputs = fileInputs(document).filter((input) => !input.matches(":disabled"));
  const slots = inputs
    .map((input) => ({ input, part: visiblePart(input, inputs), fits: takesFile(input) }))
    .filter((slot) => slot.part && (slot.fits || mode === "drag"));
  const refusing = inputs.filter((input) => !takesFile(input));

  // Chat apps often have no visible upload box, only a hidden file input or a message box.
  const fitting = inputs.filter(takesFile);
  const onlyInput = fitting.length === 1 ? fitting[0] : null;
  const hasMessageBox = [...document.querySelectorAll("textarea, [contenteditable]")].some(isUsable);

  // ---- Putting the file in ----

  // Chrome limits the size of one message, so the file arrives in pieces.
  async function loadFile() {
    const parts = [];
    let size = Infinity;
    for (let start = 0; start < size;) {
      const reply = await chrome.runtime.sendMessage({ type: "file-part", id, start });
      if (!reply?.base64) throw new Error("The file could not be read.");
      const binary = atob(reply.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      parts.push(bytes);
      start += bytes.length;
      size = reply.size;
      if (start < size) say(`Adding ${name}… ${Math.round((start / size) * 100)}%`, false);
    }
    return new File(parts, name, { type: mime, lastModified: Date.now() });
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
    return "added";
  }

  // Watches for a new connected element (or extraCheck turning true) after an action runs.
  async function watchForChange(action, extraCheck) {
    const added = new Set();
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (host.contains(change.target)) continue;
        for (const node of change.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) added.add(node);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    action();
    let ok = false;
    for (let i = 0; i < 15; i++) {
      ok = [...added].some((node) => node.isConnected) || Boolean(extraCheck?.());
      if (ok) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    observer.disconnect();
    return ok;
  }

  // Hidden file input fallback: only claim success if the page reacts or clears the input.
  async function putInHiddenInput(input, file) {
    const changed = await watchForChange(() => {
      input.files = carrier(file).files;
      input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      input.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    }, () => input.files.length === 0 && input.value === "");
    return changed ? "added" : "uncertain";
  }

  // Away from the highlighted boxes, the page's own code has to take the file (see replayInPage).
  async function handToPage(point, file) {
    // A file input in the page is how the file itself crosses over, with no copying.
    const token = crypto.randomUUID();
    const courier = document.createElement("input");
    courier.type = "file";
    courier.dataset.pocketdrop = token;
    courier.files = carrier(file).files;
    host.append(courier);
    const reply = await chrome.runtime.sendMessage({ type: "replay", token, point });
    courier.remove();
    const status = reply?.status || (reply?.taken ? "added" : "none");
    if (status === "added") return "added";
    if (onlyInput) {
      const inputStatus = await putInHiddenInput(onlyInput, file);
      if (inputStatus === "added") return "added";
      return status === "uncertain" ? "uncertain" : inputStatus;
    }
    return status;
  }

  const refusal = (input) => `${name} is ${/^[AEFHILMNORSX8]/.test(kind) ? "an" : "a"} ${kind} file, but this upload box ${whyNot(input)}.`;

  async function place(put, slot) {
    stopChoosing();
    if (slot && !slot.fits) return say(refusal(slot.input), true, "error");
    let message = `Added ${name}. Check that it shows here before you send.`;
    let tone = "ok";
    try {
      const result = await put(await loadFile());
      const status = result === true ? "added" : result === false ? "none" : result;
      if (status === "added") {
        chrome.runtime.sendMessage({ type: "attached", id }).catch(() => {});
      } else if (status === "uncertain") {
        message = `Couldn't confirm ${name} was added. Check the page — if it isn't there, use the page's upload button.`;
        tone = "warn";
      } else if (refusing.length) {
        message = refusal(refusing[0]);
        tone = "error";
      } else if (boxes.length) {
        message = "This spot doesn't take files. Drop on a highlighted box.";
        tone = "warn";
      } else {
        message = `This page didn't take ${name}. Open the chat or upload step first, then try again.`;
        tone = "error";
      }
    } catch (error) {
      console.error("PocketDrop:", error);
      message = `${name} could not be added. Reload this page and try again.`;
      tone = "error";
    }
    say(message, true, tone);
  }

  // ---- What the person sees ----

  function paint(el, css) { el.style.cssText = `all:initial;position:fixed;box-sizing:border-box;${css}`; return el; }

  let note = null;
  let hideTimer = null;
  function say(message, final = true, tone = "ok") {
    clearTimeout(hideTimer);
    const bg = tone === "warn" ? "#8a5a00" : tone === "error" ? "#9b2c24" : "#1f3f6b";
    note ||= root.appendChild(paint(document.createElement("div"),
      `left:50%;top:18px;transform:translateX(-50%);max-width:min(440px,90vw);padding:12px 18px;background:${bg};color:#fff;border-radius:8px;overflow-wrap:anywhere;font:14px/1.45 Segoe UI,system-ui,sans-serif;box-shadow:0 4px 18px rgb(0 0 0/35%)`));
    note.style.background = bg;
    note.setAttribute("role", "status");
    note.textContent = message;
    if (final) hideTimer = setTimeout(close, tone === "ok" ? 6000 : 8000);
  }

  const boxes = slots.map((slot) => {
    const box = document.createElement("div");
    const why = slot.fits ? "" : whyNot(slot.input);
    box.textContent = slot.fits ? "Drop file here" : why[0].toUpperCase() + why.slice(1);
    if (slot.fits && mode !== "drag") box.textContent = "Put file here";
    root.append(box);
    box.addEventListener("click", () => place((file) => putInInput(slot.input, file), slot));
    return { ...slot, box };
  });

  let hovered = null;
  function position() {
    for (const { box, part, fits } of boxes) {
      const at = part.getBoundingClientRect();
      const width = Math.max(at.width, 170);
      const height = Math.max(at.height, 46);
      const on = box === hovered;
      const color = fits ? "#1f3f6b" : "#9b2c24";
      paint(box, `left:${Math.max(0, at.left)}px;top:${at.top + (at.height - height) / 2}px;width:${width}px;height:${height}px;` +
        "display:flex;align-items:center;justify-content:center;text-align:center;cursor:pointer;pointer-events:auto;border-radius:8px;" +
        `border:2px dashed ${color};font:600 14px Segoe UI,system-ui,sans-serif;color:${on ? "#fff" : color};background:${on ? color : "rgb(255 255 255/94%)"}`);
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
    clearTimeout(hideTimer);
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
    const own = (event) => {
      if (Date.now() - startedAt > DRAG_MAX_MS) { close(); return false; }
      if (!event.isTrusted || !event.dataTransfer) return false;
      const types = [...event.dataTransfer.types];
      if (types.includes("Files")) return false;
      // Across separate Chrome windows on Windows, Chromium can strip custom MIME types
      // during OLE marshaling; while this drag session is active, only our drag is live.
      return types.includes("application/x-pocketdrop") || Boolean(sessionId);
    };
    for (const type of ["dragenter", "dragover", "dragleave"]) {
      listen(type, (event) => {
        if (!own(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (type !== "dragleave") event.dataTransfer.dropEffect = "copy";
        hovered = type === "dragleave" ? null : boxAt(event)?.box || null;
      });
    }
    listen("drop", (event) => {
      if (!own(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const slot = boxAt(event);
      const point = { x: event.clientX, y: event.clientY };
      if (sessionId) chrome.runtime.sendMessage({ type: "drag-handled", sessionId }).catch(() => {});
      place((file) => slot ? putInInput(slot.input, file) : handToPage(point, file), slot);
    });
  } else {
    listen("keydown", (event) => { if (event.key === "Escape") close(); });
    listen("pointerdown", (event) => { if (event.target !== host) close(); });
    listen("pointermove", (event) => { hovered = boxAt(event)?.box || null; });
  }

  globalThis.__pocketDrop = {
    close,
    stopChoosing,
    closeIfIdle: () => { if (!note) close(); },
    fillOnly: () => place((file) => boxes.length ? putInInput(boxes[0].input, file) : handToPage(null, file)),
  };
  return {
    slots: boxes.filter((box) => box.fits).length,
    fallback: Boolean(onlyInput) || hasMessageBox,
    refusal: refusing.length ? refusal(refusing[0]) : "",
  };
}

// Runs among the page's own scripts, and must not use anything outside this function.
// Replays a paste or a drop with the real file. The file is watched, because many pages
// cancel every drop just to stop Chrome opening the file: only a page that actually
// looks inside and shows something new (after hover/focus settle) counts as "added".
// Resolves to "added", "uncertain" (read the file, no new element confirmed), or "none".
export async function replayInPage({ token, point }) {
  const EDITABLE = 'textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
  const courier = document.querySelector(`input[data-pocketdrop="${token}"]`);
  const file = courier?.files[0];
  courier?.remove();
  if (!file) return "none";

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function watched() {
    const data = new DataTransfer();
    data.items.add(file);
    const state = { data, read: false };
    for (const key of ["files", "items"]) {
      const real = data[key];
      Object.defineProperty(data, key, { get() { state.read = true; return real; } });
    }
    return state;
  }

  function elementAt({ x, y }) {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el || document.body;
  }

  // The message box is the lowest visible text box on a chat page; search boxes sit above it.
  function messageBox() {
    const visible = [...document.querySelectorAll(EDITABLE)]
      .map((el) => ({ el, at: el.getBoundingClientRect() }))
      .filter(({ el, at }) => at.width >= 24 && at.height >= 12 && at.top < innerHeight && at.bottom > 0 && el.getAttribute("role") !== "searchbox");
    return visible.sort((a, b) => b.at.bottom - a.at.bottom)[0]?.el;
  }

  // Did the page show a new connected element (such as a file preview) strictly after action()?
  async function watch(action, ignore) {
    const added = new Set();
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (ignore?.contains(change.target)) continue;
        for (const node of change.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) added.add(node);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    const looked = action();
    let changed = false;
    if (looked) {
      for (let i = 0; i < 15; i++) {
        changed = [...added].some((node) => node.isConnected && !ignore?.contains(node));
        if (changed) break;
        await wait(100);
      }
    }
    observer.disconnect();
    return { looked, done: looked && changed };
  }

  async function paste(el) {
    if (document.activeElement !== el) {
      el.focus({ preventScroll: true });
      // Let focus-driven UI changes settle before observing for the attachment.
      await wait(50);
    }
    const state = watched();
    return watch(() => {
      const event = new ClipboardEvent("paste", {
        bubbles: true, cancelable: true, composed: true, clipboardData: state.data,
      });
      el.dispatchEvent(event);
      return state.read;
    }, el);
  }

  async function drop() {
    const state = watched();
    const send = (el, type) => el.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, composed: true, dataTransfer: state.data, clientX: point.x, clientY: point.y,
    }));
    const target = elementAt(point);
    send(target, "dragenter");
    send(target, "dragover");
    // Many chat apps only reveal their drop area once a drag has arrived.
    await wait(300);
    const spot = elementAt(point);
    if (spot !== target) send(spot, "dragenter");
    send(spot, "dragover");
    // Let hover overlays ("Drop files here") finish rendering before observing for the attachment.
    await wait(50);
    const result = await watch(() => {
      state.read = false; // looking during the hover does not count
      send(spot, "drop");
      return state.read;
    });
    if (!result.done) {
      // Dismiss any hover overlay that stayed open.
      if (spot.isConnected) send(spot, "dragleave");
      if (spot !== target && target.isConnected) send(target, "dragleave");
    }
    return result;
  }

  const over = point && elementAt(point).closest(EDITABLE);
  const box = over || messageBox();
  const ways = [];
  if (point) ways.push(drop);
  if (box) ways[over ? "unshift" : "push"](() => paste(box));
  let looked = false;
  for (const way of ways) {
    const result = await way();
    if (result.done) return "added";
    looked ||= result.looked;
  }
  return looked ? "uncertain" : "none";
}
