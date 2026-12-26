# Cash flow

A small web app for a phone's Home Screen. You type what you paid, one short line at a time (`lunch 10`, `toll 2.5+3`), and it sorts each line, asks about unclear ones, and copies a month as text.

- **Private:** lines, answers and sorting rules stay in the device's own storage. The page has no server and its content policy blocks every outside connection.
- **No sorting rules here:** the app loads them from a file that its owner keeps. `tests/sample-rules.json` is a made-up set for trying it out.
- **Works offline:** `sw.js` keeps the app on the device.

| File | What it does |
| --- | --- |
| `engine.js` | Reads a line, works out the amount and the row, writes and reads a month as text |
| `app.js` | The screen, saving, backup |
| `sw.js` | Keeps the app available with no signal. Change `CACHE` in it, and `VERSION` in `app.js`, with every release |

Try it: serve this folder (`python3 -m http.server`), open it, and load `tests/sample-rules.json`.
Test it: `node tests/engine.test.js`, with nothing to install.

The typeface is Archivo, under the SIL Open Font License (`archivo-licence.txt`).
