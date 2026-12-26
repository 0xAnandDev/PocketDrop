# PocketDrop

A back-pocket file wallet for Chrome. Stash any file in the side panel, then drag or attach it to any form or chat in seconds.

## What it does

- Keeps any file type: PDF, Word, Excel, images, text, code, ZIP and more, up to 100 MB each.
- Takes files by drag and drop, by browsing, or with **Ctrl+V** for screenshots and copied files.
- Keeps every file separately, even when the names are identical.
- Drops a file into upload boxes and chat pages, and says why when a site refuses that type.
- Finds files by name, label, notes or type, with filters and pinned files on top.
- Previews images, PDFs and text, and copies images or text to the clipboard in one click.
- Shows which site each file was last added to.
- Exports and imports a full backup.

Files stay in your browser. The extension has no server, no tracking and no external code.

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

## Permissions

| Permission | Why |
| --- | --- |
| `sidePanel` | Shows the panel that stays open beside the page |
| `unlimitedStorage` | Stops Chrome from clearing saved files when disk space is low |
| `activeTab` | Reaches the page where you clicked the toolbar icon |
| `scripting` | Highlights the upload boxes and puts the file in the one you choose |
| All websites (optional) | Works on every page without clicking the icon first, including forms embedded from another site |

## Upgrading from Resume Valet

Saved resumes carry over. Company becomes the label. The job description, notes, role, link and status move into the notes. Old backups still import.

## Limits

- Chrome cannot show Word, Excel, PowerPoint or ZIP files, so those are downloaded to open them.
- A site that creates its upload box only after opening the file window cannot be filled this way.
- Chrome blocks extensions on its own pages and on the Chrome Web Store.
