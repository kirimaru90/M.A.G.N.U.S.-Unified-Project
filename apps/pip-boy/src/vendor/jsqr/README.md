# jsQR (vendored)

**Pinned version: 1.4.0**, Apache-2.0, see `LICENSE`.

The QR decoder behind the Pip-Boy's `◎ SCANSIONA QR` scanner
(`src/engine/terminal-access/scanner.js`). It is the only decode path; the app
does not use `BarcodeDetector`. It is a UMD build, loaded on first use with an
injected classic `<script>` (`src/engine/terminal-access/load-script.js`), which
sets `window.jsQR`. It is precached by `sw.js` so the scanner works offline.

| File | Source (from the npm package) |
|---|---|
| `jsQR.js` | `dist/jsQR.js` |
| `LICENSE` | `LICENSE` |

Upgrades are manual: copy the files from a matching release and re-run
`tests/terminal-access.spec.ts`.
