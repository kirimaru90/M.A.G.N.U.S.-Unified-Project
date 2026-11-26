import { TERMINAL_ORIGIN } from '../../api/config.js';

// Emulator deep-link URLs (emulator-deep-link-boot): `?c=<campaign>` plus one
// target, `t` (terminal id), `personal` (character id) or `h` (hidden id).
// These URLs never carry a token or a handoff code; the code is appended as a
// fragment only at the moment of opening (open.js).

function build(params, origin = TERMINAL_ORIGIN) {
    const q = new URLSearchParams(params);
    return `${origin}/?${q.toString()}`;
}

export const terminalUrl = (campaignId, terminalId, origin) => build({ c: campaignId, t: terminalId }, origin);
export const personalUrl = (campaignId, characterId, origin) => build({ c: campaignId, personal: characterId }, origin);
export const hiddenUrl = (campaignId, hiddenId, origin) => build({ c: campaignId, h: hiddenId }, origin);

/** The QR text for a terminal summary, or null when it cannot be shared by URL. */
export function shareUrl(campaignId, terminal, origin) {
    if (terminal.isPublic) return terminalUrl(campaignId, terminal.id, origin);
    if (terminal.hiddenId) return hiddenUrl(campaignId, terminal.hiddenId, origin);
    return null;
}

/** Whether a listed terminal gets a `◈` share control. */
export function canShare(terminal) {
    if (terminal.shareable === false) return false;
    return !!(terminal.isPublic || terminal.hiddenId);
}

/**
 * Parse scanned QR text. Returns `{ c, t?, h? }` for an emulator URL carrying
 * `c` and `t` or `h`, else null.
 */
export function parseTerminalUrl(text, origin = TERMINAL_ORIGIN) {
    let url;
    try {
        url = new URL(String(text).trim());
    } catch (_) {
        return null;
    }
    if (url.origin !== new URL(origin).origin) return null;
    const c = url.searchParams.get('c');
    const t = url.searchParams.get('t');
    const h = url.searchParams.get('h');
    if (!c || !(t || h)) return null;
    return { c, ...(t ? { t } : {}), ...(h ? { h } : {}) };
}
