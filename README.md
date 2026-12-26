# Plank Play

Motion-sensor games for planking on a balance board. A static PWA: no build step, just `index.html`, `manifest.json`, `sw.js` and icons. Served by GitHub Pages from `main`.

Test on a computer: mouse position or arrow keys tilt, A / D twist. Sensors need HTTPS.

## Google Drive copy of stats

`drive.js` can save stats to `Apps/PlankPlay/plank-stats.json` in the player's own Drive. It stays hidden until `CLIENT_ID` at the top of that file is set to a Google OAuth "Web application" client ID whose authorized redirect URI is exactly `https://kjsoftapps.github.io/plank-play/`, in a project with the Google Drive API enabled. The client ID is public. The client secret is not used and must not be committed.
