# BillManager — desktop file manager
Private - Anabaptist Brotherhood internal use only

A Windows desktop app (built with Electron) that browses a real folder on your
computer, previews PDFs/JPGs/PNGs, and lets you tag and comment on each
file. Tags and comments are written directly into each file's own native
metadata (PDF Info dictionary Keywords/Subject; JPG/PNG Keywords/Comment) via
[ExifTool](https://exiftool.org), so nothing extra is created in the folder
and the tags/comments travel with the file itself. A file can hold multiple
comments — they're stored together in the same metadata field, separated
internally so they round-trip cleanly.

## Reports

**Reports** in the left rail opens a second window with two tabs, both
reporting on the open folder.

**Volume by bill type** counts how many files were put in each top-level
folder between two dates (presets for today, yesterday, this week and so on,
or any range), with a by-day breakdown, CSV export and print. Click a folder,
a day or a single cell to list those files and where each one is now.

It counts from a permanent record of placements, so a file still counts after
it's moved on, archived or deleted. Whenever the main window refreshes (every
few minutes, and after a move) on any computer with BillManager open, and
whenever Reports scans, BillManager notes every file that has appeared in a
folder since, whoever put it there: this app, File Explorer, a scanner or a
coworker's computer. A file new to the catalog is dated by its earliest
created date; one moved in from another folder by when it was moved (Windows
updates a file's change time on a move). A file moved from one folder to
another counts in both. One that comes back to a folder it was in before
isn't counted there again, which keeps the counts steady while OneDrive is
still syncing a move. Subfolders roll up into their top-level folder, and
archive folders aren't counted. Before tracking started, only the files still
in the folders then are counted, dated by when they reached the catalog.

The record is `.catalog-volume-log.json`, beside `.catalog-tags.json`, one
placement per line, merged with what's on disk on every write. The rules are
in `volume-core.js`.

**Bill aging** reports on the open folder against the payment commitment (10 business days by default):
what's open, overdue and coming due, the age spread, staff workload, a daily
trend, and a filterable report you can export to CSV or print. Clicking a
bill's name selects it in the main window. It replaces the standalone Python
"Bill Aging Dashboard" and follows the same rules (see `aging-core.js`):

- **Open** = not tagged *Entered*. **Main** = the tracked folders (UB-04, 1500,
  Member facing by default); **Waiting** = tagged Waiting there;
  **Collections** = the Collections folder or tag; everything else is
  **Other**. The archive folder and any `archive` subfolder are skipped.
- **Received** = the file's created date, or the earliest one any computer
  has seen for the same content, or a manual override (the **Date** button).

Its settings, overrides, first-seen dates and history are shared by everyone
using the folder, in two hidden files beside `.catalog-tags.json`:
`.catalog-aging.json` (settings and overrides) and `.catalog-aging-log.json`
(first-seen dates and daily history, merged rather than overwritten when
two computers write at once). Saved reports and filters stay on each computer.

## Prerequisites

- [Node.js](https://nodejs.org) (LTS version). This includes `npm`, which
  you'll use to install dependencies and build the app.

## 1. Run it in development mode

Open a terminal (Command Prompt or PowerShell) in this folder and run:

```
npm install
npm start
npm test    # the build settings AB Apps and releases depend on
```

This installs Electron and launches the app in a window. Use "Choose folder"
to pick a directory containing PDFs, JPGs, or PNGs.

## 2. Build a standalone Windows app (.exe installer)

Once you're happy with it, build an installer:

```
npm run dist
```

This uses `electron-builder` to produce a Windows installer (NSIS `.exe`) in
the `dist/` folder. The first run needs an internet connection, since
electron-builder downloads a small packaging tool. Double-click the generated
installer to install BillManager like any other Windows app — it'll show up in
your Start Menu and can be uninstalled from Windows Settings normally.

## Releasing

Releases are automated via [.github/workflows/release.yml](.github/workflows/release.yml).
Once your changes are committed:

```
npm version patch       # or minor / major: runs the tests, bumps the version, commits, and tags vX.Y.Z
git push --follow-tags  # or run `git config push.followTags true` once, then plain `git push`
```

GitHub Actions then builds the Windows installer and publishes it to the
GitHub Release for that tag as `BillManager-Setup-X.Y.Z.exe`, with its
`.blockmap` and a `latest.yml` beside it. The release is created as a draft
and published only once all three files are attached, so the in-app updater
and AB Apps never find a latest release without `latest.yml`. The build stops
without publishing if the tag doesn't match the version in `package.json`, or
if a test fails.

- `npm version` stops without changing anything if there are uncommitted
  changes.
- Keep the tag as `vX.Y.Z` and leave `artifactName` in `package.json` as it
  is: the workflow uploads the installer by that name, and `latest.yml`
  points the updater at it.

## Notes

- Tags and comments are written into each file's native metadata, so they
  move, copy, and rename with the file automatically — even outside the app.
  Files already tagged elsewhere (Windows Explorer's "Tags" field, Adobe
  apps, etc.) will show those tags in BillManager too.
- Comments are signed with the name of whoever is signed in to AB Apps
  (read from AB Apps' `identity.json`, and updated within a couple of seconds
  when someone signs in or out there). Without AB Apps, they use the comment
  name set on this computer, which the app asks for on first launch and can
  be changed under Options.
- **Autoexport** saves a PDF copy of the selected file (photos are converted
  and turned the right way up) into this computer's autoexport folder, named
  with the current date and time (`yyyyMMdd_HHmmss`), and renames the
  original in the folder to match. The autoexport folder is asked for the
  first time and can be changed under Options. Undo removes the copy and
  restores the original name.
- **Long-term archive** (under Options) keeps the catalog's archive folder
  from growing forever, so new computers have less to download. Choose the
  archive folder inside the catalog, a long-term archive folder outside it,
  and a number of days: "Archive now" moves the bills in the archive folder
  that haven't been modified in that many days out to the long-term archive,
  keeping any subfolders. It can also run once a week at a set day and time,
  on whichever computer has BillManager open then (or the next one opened, if
  none was). The settings belong to the catalog and are shared by everyone,
  in a hidden `.catalog-archive.json` beside `.catalog-tags.json`. A computer
  that can't reach the long-term archive folder says so and moves nothing.
- **Autorename** renames the selected files to the current date and time,
  keeping their extensions, to clear a name clash before moving them. Several
  files renamed together get ` (1)`, ` (2)` and so on.
- Editing metadata rewrites the file in place. `-overwrite_original` is used
  so ExifTool doesn't leave a `_original` backup copy behind.
- The predefined-tag vocabulary (names, colors, keyboard shortcuts — managed
  via "Manage" in the sidebar) is stored in a hidden `.catalog-tags.json` file
  written into the chosen folder itself, so it travels with the folder rather
  than staying tied to one machine's install of the app. It's skipped by the
  file grid and folder tree like any other dotfile.
- Deleting a file (with a confirmation prompt first), moving a file, editing
  its tags/comments, or renaming/deleting a predefined tag in the tag manager
  can all be undone with the "Undo" button in the top bar (or Ctrl+Z), one step
  at a time. A deleted file goes to the Recycle Bin, where it can be restored
  as usual; the app also keeps a private copy until it's closed and reopened,
  so Undo can bring it back.
  Checkbox-select several files to move or delete them as one batch (and undo
  the whole batch as one step) from the bulk-actions bar above the grid.
- The installer icon lives in `build/icon.ico`, referenced under `"win"` in
  `package.json`. `build/icon.png`
  is a flat 512px reference PNG of the same mark, not consumed by the build.
- "About" in the sidebar (below the version number) shows the app version,
  update status, a short description, credits, and a link to this repo.
- Only `.pdf`, `.jpg`, `.jpeg`, and `.png` files are shown.
- "All files" browses the chosen folder and every subfolder recursively. The
  sidebar lists the subfolder tree underneath it — click a subfolder to
  narrow the grid down to the files directly in it (files in its own
  subfolders aren't shown until you select those); click "All files"
  again to clear the filter. Folders and files starting with a dot (e.g.
  `.git`) are skipped.
