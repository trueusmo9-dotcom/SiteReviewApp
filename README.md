# Site Review

A home-screen app for acoustical site visits: take photos in the building and add notes to each one.
It runs in Safari on iPhone and is installed with **Add to Home Screen**, so no App Store is needed.
Everything is stored on the phone (IndexedDB) and works offline once opened.

## What's in this first version

- **Projects** (name, project number, client, address)
- **Site visits** per project (date, purpose, attendees, general notes)
- **Photos** taken straight from the camera, or picked from the photo library. Each photo is numbered in order.
- **Notes on each photo**: location/room (remembers rooms used in the project and carries the last one forward),
  type (Observation, Deficiency, Recommendation, Follow-up), tags, free-text notes (dictation works),
  and an optional sound level reading (value, dBA/dBC/dBZ, Leq/Lmax/L90/L10/NC/RC).
- **Settings**: your name, editable tag list, photo size saved.
- Fields marked *draft field* in the app are first guesses and will change once the field list is confirmed.

Reports and export are the next phase. The data model in `js/db.js` is already set up for them.

## Install on iPhone

1. Open the app's web address in **Safari**.
2. Tap the **Share** button, then **Add to Home Screen**.
3. Open it from the home screen icon from now on. (Data saved in the home-screen app is separate from Safari tabs.)

## Updates

Push to `main` and the host redeploys automatically. The app checks for new code every time it is opened
with signal (network first, cached copy when offline), so the home-screen app picks up changes on its own.
Photos and notes are never affected by updates.

## Hosting

This repo is private. GitHub Pages only serves private repos on a paid plan, so pick one:

- **Cloudflare Pages (free, recommended for a private repo):** Workers & Pages → Create → Pages → Connect to Git →
  choose this repo. Framework preset: *None*. Build command: *(leave empty)*. Build output directory: `/`.
- **Netlify (free):** Add new site → Import from Git → choose this repo. Build command empty, publish directory `.`.
- **GitHub Pages:** works if the repo is public or on GitHub Pro. Settings → Pages → Source: *GitHub Actions*.
  The workflow in `.github/workflows/pages.yml` deploys on every push to `main`.

Any of them gives an `https://` address, which the camera and offline mode need.

## Files

- `index.html`: app shell
- `css/app.css`: styles (light and dark mode)
- `js/db.js`: on-device storage and data model
- `js/app.js`: screens, camera, notes
- `sw.js`: offline support and updates
- `manifest.webmanifest`, `icons/`: home-screen install
