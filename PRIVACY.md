# PocketDrop Privacy Policy

_Last updated: 26 December 2026_

PocketDrop has a single purpose: to keep your files in the browser's side panel so you can quickly add them to web pages.

**In short:** everything you save stays in your own browser. PocketDrop makes no external network requests, collects no analytics or telemetry, and never transmits your data to the developer or any third-party server.

## What is stored, and where

All of this is kept locally in your browser profile, on your device:

| Data | Where |
| --- | --- |
| The files you add, with their name, type, size and the time you saved them | IndexedDB |
| Small preview pictures of the images you add | IndexedDB |
| Labels, notes and pins | IndexedDB |
| The name of the site each file was last added to, such as `web.whatsapp.com`, and when | IndexedDB |
| A count of files saved since your last backup | IndexedDB |
| Whether you dismissed the website access notice | `localStorage` |

There is no account and no sign-in. PocketDrop does not record your browsing history. Stored data is not encrypted by PocketDrop, so anyone who can use your browser profile can open it.

## When a file leaves local storage

Only when you choose to:

- **drag or attach** it to a website
- **copy** it to your clipboard
- **download** it, drag it to a folder or desktop app, or **export** a backup

Once you add a file to a website, that site receives it and its own privacy policy applies. Backup files are not encrypted, so keep them somewhere private.

## What PocketDrop does on web pages

PocketDrop runs code in a page only when you drag or attach a file. That code finds upload boxes and message boxes, highlights them, and places your file in the one you choose. It does not collect or save the page's content. Only the site's name is saved, to show you where a file was last used.

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `sidePanel` | Shows PocketDrop in the side panel, beside the page you are using |
| `unlimitedStorage` | Lets you keep larger files locally, and stops the browser from clearing them when disk space is low |
| `activeTab` | Gives access to the current page after you click the PocketDrop icon, so a file can be added to it |
| `scripting` | Runs the code that highlights upload boxes and places your file |
| `*://*/*` (optional website access) | Lets you add files to any site without clicking the icon on each page first, including forms embedded from another site. It is off until you allow it, and you can remove it at any time in the browser's extension settings |

## Data use

PocketDrop does not sell or share your data, use it for advertising or credit decisions, or let anyone read it. Any use of information complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Deleting your data

Delete any file from its card in the side panel. Removing the extension deletes everything it stored. Files you downloaded, backups you exported and files you added to websites are not affected.

## Changes

If this policy changes, the new version will be posted here with a new date.

## Contact

Questions or concerns: https://github.com/0xAnandDev/PocketDrop/issues
