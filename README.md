# PocketDrop

A back-pocket file wallet for Chrome. Stash any file in the side panel, then drag or attach it to any form or chat in seconds.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-1f3f6b) ![Chrome 116+](https://img.shields.io/badge/Chrome-116%2B-1f3f6b) ![Zero dependencies](https://img.shields.io/badge/dependencies-0-1f3f6b)

[What it does](#what-it-does) · [Screenshots](#screenshots) · [Install](#install) · [Use a file](#use-a-file) · [Tech Stack](#tech-stack) · [Privacy & Permissions](#privacy--permissions) · [Limits](#limits)

## What it does

- Keeps any file type: PDF, Word, Excel, images, text, code, ZIP and more, up to 100 MB each.
- Takes files by drag and drop, by browsing, or with **Ctrl+V** for screenshots and copied files.
- Keeps every file separately, even when the names are identical.
- Drops a file into upload boxes and chat pages, and says why when a site refuses that type.
- Finds files by name, label, notes or type, with filters and pinned files on top.
- Previews images, PDFs and text, and copies images or text to the clipboard in one click.
- Shows which site each file was last added to.
- Exports and imports a full backup.

## Screenshots

| First open | With saved files |
| :---: | :---: |
| <img src="docs/screenshots/PocketDrop_1.png" alt="Empty PocketDrop side panel with a search box, the website access notice and a drop area" width="360"> | <img src="docs/screenshots/PocketDrop_2.png" alt="PocketDrop side panel with filters and two saved files, a PNG image and a PDF" width="360"> |
| Drop, browse or paste to add your first file | Filter, pin, attach, copy or download from each card |

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder.
4. Pin PocketDrop from the puzzle icon in the toolbar.

Keep the folder where it is, because Chrome runs the extension from it. After changing any file, press the reload icon on the extension's card.

**Removing the extension deletes its saved files.** Export a backup first. Backups are not encrypted, so keep them somewhere private.

## Use a file

1. Open the page with the upload box or chat, then click the PocketDrop icon.
2. Drag a card onto a highlighted box or the message box, or press **Attach**.
   For a folder or desktop app on Windows, drag the card's download icon instead (files up to 1.4 MB).
3. Check that the site shows the file before you send.

To paste a screenshot, click the panel once and press **Ctrl+V**.

## Tech Stack

Plain HTML, CSS and JavaScript (ES modules). There are no dependencies, no framework, no package manager and no build step: the `extension` folder is exactly what Chrome runs.

| Area | Built with |
| --- | --- |
| Platform | Chrome Extension Manifest V3 with a module service worker, Chrome 116 or later |
| Interface | Side Panel API (`chrome.sidePanel`), plus a full-page library |
| Storage | IndexedDB for files and details, `localStorage` for one display preference |
| Adding files to pages | `chrome.scripting`, `chrome.permissions`, `chrome.runtime` messaging, `chrome.tabs`, `chrome.dom`, Shadow DOM |
| Drag, drop and paste | HTML Drag and Drop, `DataTransfer`, Clipboard API |
| Thumbnails | `createImageBitmap`, `OffscreenCanvas` |
| Backups | Streams API, File System Access save dialog, SHA-256 checks with Web Crypto |
| Keeping windows in step | `BroadcastChannel` |

<details>
<summary>Project structure</summary>

```text
extension/
├── manifest.json     # Permissions and entry points
├── background.js     # Opens the panel, passes files to the page
├── attach.js         # Runs in the page: finds upload boxes, places the file
├── db.js             # IndexedDB storage, upgrades, backup and restore
├── types.js          # File types, badges, matching against accept="…"
├── preview.js        # Image, PDF and text previews
├── shared.js         # UI pieces used by both the panel and the library
├── sidepanel.html / .js
├── library.html / .js
├── styles.css        # Light and dark theme, follows the system
└── icons/
```

</details>

## Privacy & Permissions

Your files are stored only in your browser, on your computer. There is no server, no account, no analytics and no tracking, and the extension makes no network requests of its own. A file leaves PocketDrop only when you drop, attach, copy, download or export it. Once you add it to a website, that site's own privacy policy applies.

| Permission | Why it is needed |
| --- | --- |
| `sidePanel` | Shows the panel that stays open beside the page |
| `unlimitedStorage` | Stops Chrome from clearing saved files when disk space is low |
| `activeTab` | Reaches the page where you clicked the toolbar icon |
| `scripting` | Highlights the upload boxes and puts the file in the one you choose |
| All websites (optional) | Works on every page without clicking the icon first, including forms embedded from another site |

Chrome asks for website access only if you press **Allow access** or **Attach**. PocketDrop runs code in a page only when you drag or attach a file.

Read the full [Privacy Policy](PRIVACY.md).

## Upgrading from Resume Valet

Saved resumes carry over. Company becomes the label. The job description, notes, role, link and status move into the notes. Old backups still import.

## Limits

- Chrome cannot show Word, Excel, PowerPoint or ZIP files, so those are downloaded to open them.
- A site that creates its upload box only after opening the file window cannot be filled this way.
- Chrome blocks extensions on its own pages and on the Chrome Web Store.

## License

[MIT](LICENSE) © 2026 Anand Doddi
