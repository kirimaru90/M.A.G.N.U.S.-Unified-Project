// Lazy loader for the vendored classic (UMD) scripts the terminal-access popups
// need: jsQR for the scanner, qrcode-generator for the share popup. Each loads
// once, on first use, through an injected <script>; both are precached by sw.js.

const pending = new Map();

function load(src, globalName) {
    if (self[globalName]) return Promise.resolve(self[globalName]);
    if (!pending.has(src)) {
        pending.set(src, new Promise((resolve, reject) => {
            const el = document.createElement('script');
            el.src = new URL(src, import.meta.url).href;
            el.async = true;
            el.onload = () => (self[globalName] ? resolve(self[globalName]) : reject(new Error(`${globalName} missing`)));
            el.onerror = () => {
                pending.delete(src);
                el.remove();
                reject(new Error(`failed to load ${src}`));
            };
            document.head.appendChild(el);
        }));
    }
    return pending.get(src);
}

export const loadJsQR = () => load('../../vendor/jsqr/jsQR.js', 'jsQR');
export const loadQrEncoder = () => load('../../vendor/qrcode/qrcode.js', 'qrcode');
