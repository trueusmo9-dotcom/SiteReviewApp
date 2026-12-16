# Site Review

A home-screen app for acoustical site visits: take photos in the building and add notes to each one.
It runs in Safari on iPhone and is installed with **Add to Home Screen**, so no App Store is needed.
Everything is stored on the phone (IndexedDB) and works offline once opened.

## What it does

- **Projects** (name, project number, client, address)
- **Folders** per project, set up before you go on site: levels (P1, L6, MPH, Roof…) with rooms or areas
  inside them (Suite 604, Electrical room…). Any depth. They're reused on every visit.
- **Site visits** per project (date, optional purpose)
- **Photos**: open a folder during a visit and tap **Take photo**; the photo goes in that folder.
  After taking it you can change the folder (or make a new one) from a drop-down, and type a title and notes.
- **Word report** per site visit: project name, address, site review number, then a heading for every level
  and room (empty ones too) with compact photos (shrunk for the report) beside their title and notes.
- **Backup to Google Drive**: Settings → Back up now packs everything into one .zip; the share sheet sends it to
  the Drive app. **Restore from a backup file** brings it back on any phone.
- **Documents** per project: add the design report and drawings (any size the phone has room for) from Files or
  Google Drive. Stored on the phone for offline use. PDFs open in a built-in viewer (pdf.js): scroll all pages, pinch or
  double-tap to zoom, **Find** to search the text. **Open in…** hands a file to another app.
  Not included in backups; remove old ones to free space.
- **ASTC tests** per project: pick or add the floor plan PDF, tap a type (Source, Receiver, Ambient, Reverb; each its
  own colour), then tap the drawing where the Norsonic file was taken and enter the file number and an optional sound
  level (dB). Tap a marker to edit or delete it, drag it to move it. Notes for the whole test. Markers and notes are in
  backups; the PDF stays in Documents. **Export marked-up PDF** makes a PDF of the marked pages (markers drawn on,
  title and legend strip on top) plus a summary page with the file list and notes. (Report export comes later; data is in the `astcTests` store, see `js/db.js`.)
- **Settings**: your name, photo size saved.

## Install on iPhone

1. Open the app's web address in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**.
3. Open it from the home screen icon from now on. (Data saved in the home-screen app is separate from Safari tabs.)

## Updates

Push to `main` and the host redeploys automatically. The app checks for new code every time it is opened
with signal (network first, cached copy when offline), so the home-screen app picks up changes on its own.
Photos and notes are never affected by updates.

## Hosting

Live at **https://trueusmo9-dotcom.github.io/SiteReviewApp/** (GitHub Pages).
The workflow in `.github/workflows/pages.yml` redeploys on every push to `main`.
One-time setup: Settings → Pages → Source: **GitHub Actions**.

## Files

- `index.html`: app shell
- `css/app.css`: styles (light and dark mode)
- `js/db.js`: on-device storage and data model
- `js/app.js`: screens, camera, notes
- `js/astc.js`: ASTC tests (markers on drawings); `js/astcpdf.js`: marked-up PDF export
- `js/zip.js`, `js/export.js`: Word report, backup and restore
- `js/pdfviewer.js`, `vendor/pdfjs/`: PDF viewer (pdf.js, Apache-2.0)
- `sw.js`: offline support and updates
- `manifest.webmanifest`, `icons/`: home-screen install
