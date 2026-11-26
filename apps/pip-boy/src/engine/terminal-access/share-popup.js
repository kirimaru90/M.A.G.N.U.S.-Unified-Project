import { openShell, esc } from './shell.js';
import { loadQrEncoder } from './load-script.js';

const QUIET_ZONE = 4;

/**
 * The QR as SVG: square modules in the dark screen ink on a panel filled with
 * the active phosphor colour (dark on light, which every phone camera reads),
 * error correction M, a 4-module quiet zone, no blur or glow. One <path>.
 */
export function qrSvg(qrcode, text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const size = n + QUIET_ZONE * 2;
    let d = '';
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
            if (qr.isDark(r, c)) d += `M${c + QUIET_ZONE} ${r + QUIET_ZONE}h1v1h-1z`;
        }
    }
    return `<svg class="pb-term-qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Codice QR" data-size="${size}">`
        + `<rect width="${size}" height="${size}" style="fill: var(--phosphor)"/>`
        + `<path d="${d}" style="fill: var(--screen-bg)"/></svg>`;
}

/** `CONDIVIDI ARCHIVIO`: the QR for `url`, which never carries a handoff code. */
export function openSharePopup({ title, url, onClose }) {
    const shell = openShell({ id: 'pb-term-share-popup', title: 'CONDIVIDI ARCHIVIO', onClose });
    shell.body.innerHTML = `
        <div class="pb-term-result-title">${esc(title)}</div>
        <div class="pb-term-qr-panel" data-qr><div class="pb-term-status">GENERAZIONE…</div></div>
        <div class="pb-term-caption">INQUADRA CON IL PIP-BOY</div>
    `;
    const panel = shell.body.querySelector('[data-qr]');
    panel.dataset.url = url;
    loadQrEncoder()
        .then((qrcode) => {
            if (shell.isOpen()) panel.innerHTML = qrSvg(qrcode, url);
        })
        .catch(() => {
            if (shell.isOpen()) panel.innerHTML = '<div class="pb-term-status">CODICE NON DISPONIBILE</div>';
        });
    return shell;
}
