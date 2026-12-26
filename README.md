# Resume Valet

A Chrome extension that keeps every tailored resume by date and company, and puts the right one into a job form by drag and drop.

## What it does

- Saves every PDF separately, even when the filenames are identical.
- Asks for the company after each drop, and keeps the role, job link, notes and full job description with the resume.
- Drags a resume from the side panel into a job form or chat page, with no second download.
- Shows which site each resume was last added to.
- Searches everything, previews PDFs, and exports and imports backups.

Resumes stay in your browser. The extension has no server, no tracking and no external code.

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `extension` folder.
4. Pin Resume Valet from the puzzle icon in the toolbar.

Keep the folder where it is, because Chrome runs the extension from it. After changing any file, press the reload icon on the extension's card.

**Removing the extension deletes its saved resumes.** Export a backup first.

## Put a resume into a job form

1. Open the page with the upload box, then click the Resume Valet icon.
2. Drag a resume card onto a highlighted box, or press **Attach**. In a chat page, open the chat and drop it on the message box.
   For a folder or desktop app on Windows, drag the card's **Download** button instead.
3. Check that the site shows the file before you submit.

## Permissions

| Permission | Why |
| --- | --- |
| `sidePanel` | Shows the panel that stays open beside the page |
| `unlimitedStorage` | Stops Chrome from clearing saved PDFs when disk space is low |
| `activeTab` | Reaches the job page where you clicked the toolbar icon |
| `scripting` | Highlights the upload boxes and puts the PDF in the one you choose |
| All websites (optional) | Works on every job site and chat page without clicking the icon first, including forms embedded from another site |

## Limits

- PDFs only.
- A site that creates its upload box only after opening the file window cannot be filled this way.
- Chrome blocks extensions on its own pages and on the Chrome Web Store.
