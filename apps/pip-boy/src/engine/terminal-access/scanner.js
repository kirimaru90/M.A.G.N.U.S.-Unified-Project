import { openShell } from './shell.js';
import { loadJsQR } from './load-script.js';

const MAX_FRAME = 640;

/**
 * `◎ SCANSIONA QR`: the rear camera inside the screen frame, frames decoded by
 * the vendored jsQR (inverted codes allowed). On the first decode every track
 * stops, the scanner closes and `onText(text)` runs. Tracks also stop when the
 * scanner closes for any reason, and when the page is hidden or unloaded.
 */
export function openScanner({ onText, onClose }) {
    let stream = null;
    let raf = 0;
    let stopped = false;

    const stop = () => {
        stopped = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        stream?.getTracks().forEach((t) => t.stop());
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('pagehide', shell.close);
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') shell.close(); };

    const shell = openShell({
        id: 'pb-term-scanner-popup',
        title: 'SCANSIONA QR',
        onClose: () => { stop(); onClose?.(); },
    });
    shell.body.innerHTML = `
        <div class="pb-term-video-frame"><video class="pb-term-video" playsinline muted autoplay></video></div>
        <div class="pb-term-status" data-status>RICERCA CODICE…</div>
    `;
    const video = shell.body.querySelector('video');
    const statusEl = shell.body.querySelector('[data-status]');
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', shell.close);

    const denied = () => {
        if (!stopped) statusEl.textContent = 'ACCESSO CAMERA NEGATO';
        shell.overlay.querySelector('.pb-popup').dataset.state = 'denied';
    };

    (async () => {
        if (!navigator.mediaDevices?.getUserMedia) return denied();
        let jsQR;
        try {
            [stream, jsQR] = await Promise.all([
                navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }),
                loadJsQR(),
            ]);
        } catch (_) {
            stream?.getTracks().forEach((t) => t.stop());
            return denied();
        }
        // Closed while the permission prompt was up: release at once.
        if (stopped) {
            stream.getTracks().forEach((t) => t.stop());
            return;
        }
        video.srcObject = stream;
        video.play?.().catch(() => {});
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        const tick = () => {
            if (stopped) return;
            if (video.readyState >= 2 && video.videoWidth) {
                const scale = Math.min(1, MAX_FRAME / Math.max(video.videoWidth, video.videoHeight));
                const w = Math.max(1, Math.round(video.videoWidth * scale));
                const h = Math.max(1, Math.round(video.videoHeight * scale));
                canvas.width = w;
                canvas.height = h;
                ctx.drawImage(video, 0, 0, w, h);
                const frame = ctx.getImageData(0, 0, w, h);
                const code = jsQR(frame.data, w, h, { inversionAttempts: 'attemptBoth' });
                if (code && code.data) {
                    shell.close();
                    onText(code.data);
                    return;
                }
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
    })();

    return shell;
}
