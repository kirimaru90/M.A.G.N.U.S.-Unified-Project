// Same-origin: the edge proxy serves the app and proxies /api/* to the API on this host,
// so requests stay on the page's origin (no CORS). Override only for a cross-origin
// deployment (e.g. 'https://api.example.com').
export const API_BASE_URL = '/api';

// The terminal emulator's origin, for the `⌨` TERMINALI popup (opening a
// terminal and the QR codes it shares). Derived by replacing a leading `pipboy.`
// label of this host with `terminal.` (pipboy.example.com → terminal.example.com).
// `window.PIPBOY_TERMINAL_ORIGIN` overrides it, for development and tests; with
// neither, a host without the `pipboy.` label falls back to this origin.
export function resolveTerminalOrigin(loc = self.location, override = self.PIPBOY_TERMINAL_ORIGIN) {
    if (typeof override === 'string' && override) return override.replace(/\/+$/, '');
    if (/^pipboy\./i.test(loc.host)) return `${loc.protocol}//${loc.host.replace(/^pipboy\./i, 'terminal.')}`;
    return loc.origin;
}

export const TERMINAL_ORIGIN = resolveTerminalOrigin();
