import { getFile, blobToBase64, recordUse } from "./db.js";

// Clicking the toolbar icon opens the side panel.
// The panel is opened from onClicked rather than with openPanelOnActionClick: true,
// because Chrome only grants activeTab (access to the current job page) this way.
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: false })
  .catch((error) => console.error("Resume Valet: could not set side panel behavior", error));

chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ windowId: tab.windowId })
    .catch((error) => console.error("Resume Valet: could not open the side panel", error));
});

async function handle(message, sender) {
  if (message.type === "get-file") {
    const blob = await getFile(message.id);
    return { base64: blob ? await blobToBase64(blob) : null };
  }
  if (message.type === "attached") {
    // An upload form can sit in a frame from another company, so prefer the page's own address.
    await recordUse(message.id, new URL(sender.tab?.url || sender.url).hostname);
  }
  return {};
}

// Only attach.js, running in the page where a resume is being placed, sends these.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, (error) => { console.error(error); reply({}); });
  return true;
});
