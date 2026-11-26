# qrcode-generator (vendored)

**Pinned version: 1.4.4**, MIT, see `LICENSE`.

The QR encoder behind the Pip-Boy's `CONDIVIDI ARCHIVIO` popup
(`src/engine/terminal-access/share-popup.js`). It is plain JavaScript with no
dependencies. Loaded as a classic script it defines the global `qrcode`. It is
loaded on first use (`src/engine/terminal-access/load-script.js`) and precached
by `sw.js`. The app reads the module matrix (`getModuleCount` / `isDark`) and
draws its own SVG, so none of the library's own renderers are used.

| File | Source (from the npm package) |
|---|---|
| `qrcode.js` | `qrcode.js` |

The upstream package has no separate licence file: the MIT notice is in the
header of `qrcode.js`, and `LICENSE` here restates it.
