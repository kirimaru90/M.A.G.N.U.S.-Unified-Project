import { esc } from './shell.js';
import { listTerminals } from '../../api/terminals.js';
import { getUser, isAdmin } from '../../api/session.js';
import { terminalUrl, personalUrl, shareUrl, canShare } from './urls.js';
import { openInEmulator } from './open.js';
import { openResultPopup } from './result-popup.js';
import { openSharePopup } from './share-popup.js';
import { openAddTerminalPopup } from './add-popup.js';

// Fired on document whenever a lookup adds an archive, so every mounted panel
// (the ⌨ popup and the INFO › Terminali subtab can both be up) re-fetches.
export const TERMINALS_CHANGED = 'pb:terminals-changed';

// Accent- and case-insensitive match, same folding as the codex search.
const fold = (s) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * The known-terminals panel shared by the `TERMINALI` popup and the
 * `INFO › Terminali` subtab: a `cerca…` filter, the `+ AGGIUNGI TERMINALE`
 * button (name lookup and QR scanner live behind it), and the list. `ctx` is
 * `{ campaignId, character? }`; with a character, its owner (or an admin) gets
 * the personal row, pinned first and never filtered. `state` (`{ query }`) lets
 * a caller keep the filter across re-renders.
 */
export function renderTerminalsPanel(container, ctx, { state = { query: '' } } = {}) {
    const { campaignId, character } = ctx;
    container.innerHTML = `
        <div class="pb-term-panel" data-terminals-panel>
            <input class="pb-input pb-term-search" type="search" data-term-search placeholder="cerca…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Filtra terminali" value="${esc(state.query)}">
            <button class="pb-btn pb-btn--dashed pb-btn--block" type="button" data-term-add>+ AGGIUNGI TERMINALE</button>
            <div class="pb-term-list" data-list><div class="pb-term-status">CARICAMENTO…</div></div>
        </div>
    `;
    const panelEl = container.querySelector('[data-terminals-panel]');
    const listEl = panelEl.querySelector('[data-list]');
    const isLive = () => panelEl.isConnected;

    const user = getUser();
    const showPersonal = !!character && (isAdmin() || (user && user.id === character.userId));

    let terminals = null; // null while loading
    let failed = false;

    function personalRow() {
        const row = document.createElement('div');
        row.className = 'pb-term-row';
        row.dataset.personal = '';
        row.innerHTML = `<button class="pb-term-open" type="button">▸ SCHEDA PERSONALE · ${esc(String(character.name ?? '').toUpperCase())}</button>`;
        row.querySelector('button').addEventListener('click', () => {
            void openInEmulator(personalUrl(campaignId, character.id));
        });
        return row;
    }

    function terminalRow(t) {
        const row = document.createElement('div');
        row.className = 'pb-term-row';
        row.dataset.terminalId = t.id;
        row.innerHTML = `
            <button class="pb-term-open" type="button">▸ ${esc(t.title)}${t.isPublic ? '' : ' <span class="pb-term-mark" aria-label="nascosto">◉</span>'}</button>
            ${canShare(t) ? `<button class="pb-term-share" type="button" data-share aria-label="Condividi ${esc(t.title)}">◈</button>` : ''}
        `;
        row.querySelector('.pb-term-open').addEventListener('click', () => {
            void openInEmulator(terminalUrl(campaignId, t.id));
        });
        row.querySelector('[data-share]')?.addEventListener('click', () => {
            const url = shareUrl(campaignId, t);
            if (url) openSharePopup({ title: t.title, url });
        });
        return row;
    }

    // Typing repaints only the rows, so the filter input keeps its focus.
    function paint() {
        if (terminals === null) return;
        listEl.innerHTML = '';
        if (showPersonal) listEl.appendChild(personalRow());
        const q = fold(state.query);
        const shown = q ? terminals.filter((t) => fold(t.title).includes(q)) : terminals;
        shown.forEach((t) => listEl.appendChild(terminalRow(t)));
        if (failed) {
            listEl.insertAdjacentHTML('beforeend', '<div class="pb-term-status pb-term-status--error" data-error>ERRORE DI COLLEGAMENTO — ELENCO NON DISPONIBILE</div>');
        } else if (!terminals.length) {
            listEl.insertAdjacentHTML('beforeend', '<div class="pb-term-status" data-empty>NESSUN ARCHIVIO NOTO</div>');
        } else if (!shown.length) {
            listEl.insertAdjacentHTML('beforeend', '<div class="pb-term-status" data-no-results>NESSUN RISULTATO</div>');
        }
    }

    async function refresh() {
        let next;
        let nextFailed = false;
        try {
            const res = await listTerminals(campaignId);
            next = Array.isArray(res) ? res : [];
        } catch (_) {
            nextFailed = true;
            next = [];
        }
        if (!isLive()) return;
        terminals = next;
        failed = nextFailed;
        paint();
    }

    panelEl.querySelector('[data-term-search]').addEventListener('input', (e) => {
        state.query = e.target.value;
        paint();
    });

    panelEl.querySelector('[data-term-add]').addEventListener('click', () => {
        openAddTerminalPopup({
            campaignId,
            onResolved: (terminal) => {
                if (terminal.status === 'added') document.dispatchEvent(new CustomEvent(TERMINALS_CHANGED));
                openResultPopup({
                    outcome: terminal.status === 'added' ? 'added' : 'known',
                    terminal,
                    onOpen: () => void openInEmulator(terminalUrl(campaignId, terminal.id)),
                });
            },
        });
    });

    // Self-removing once the panel leaves the DOM (popup closed, tab switched).
    const onChanged = () => {
        if (!isLive()) {
            document.removeEventListener(TERMINALS_CHANGED, onChanged);
            return;
        }
        void refresh();
    };
    document.addEventListener(TERMINALS_CHANGED, onChanged);

    void refresh();
    return { refresh };
}
