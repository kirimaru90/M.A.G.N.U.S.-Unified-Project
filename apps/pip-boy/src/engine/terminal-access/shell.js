// The shared popup shell for the terminal-access popups: the app's
// `.pb-popup-overlay > .pb-popup` with `✕`, title and body. Mounted on
// document.body, so back.js finds it as the topmost overlay and closes it by
// clicking the backdrop, which runs the same close path as `✕`.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export { esc };

export function openShell({ id, title, className = '', onClose }) {
    const overlay = document.createElement('div');
    overlay.className = 'pb-popup-overlay';
    overlay.innerHTML = `
        <div class="pb-popup pb-term-popup ${className}" role="dialog" aria-modal="true" id="${id}">
            <button class="pb-popup-close" type="button" data-close aria-label="Chiudi">✕</button>
            <div class="pb-popup-title">${esc(title)}</div>
            <div class="pb-popup-body"></div>
        </div>
    `;
    document.body.appendChild(overlay);
    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        overlay.remove();
        onClose?.();
    };
    overlay.querySelector('[data-close]').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    return { overlay, body: overlay.querySelector('.pb-popup-body'), close, isOpen: () => !closed };
}
