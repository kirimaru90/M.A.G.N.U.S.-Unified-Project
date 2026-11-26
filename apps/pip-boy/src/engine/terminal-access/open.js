import { mintHandoff } from '../../api/terminals.js';
import { isRemembered } from '../../api/session.js';

/**
 * Open the emulator at `url` in a new browsing context, logged in as the same
 * user: mint a single-use handoff code, then follow a synthesized
 * `<a target="_blank" rel="noopener">`. Called straight from the tap, so the
 * click still falls inside the tap's transient activation. If minting fails the
 * URL opens without the fragment (the emulator's own session, or anonymous).
 */
export async function openInEmulator(url) {
    let href = url;
    try {
        const res = await mintHandoff(isRemembered());
        if (res && typeof res.code === 'string' && res.code) href = `${url}#handoff=${res.code}`;
    } catch (_) {
        // fall through: open without the handoff
    }
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
}
