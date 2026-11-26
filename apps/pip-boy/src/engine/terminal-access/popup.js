import { openShell, esc } from './shell.js';
import { listTerminals, resolveTerminal } from '../../api/terminals.js';
import { getUser, isAdmin } from '../../api/session.js';
import { terminalUrl, personalUrl, shareUrl, canShare, parseTerminalUrl } from './urls.js';
import { openInEmulator } from './open.js';
import { openResultPopup, outcomeForError } from './result-popup.js';
import { openSharePopup } from './share-popup.js';
import { openScanner } from './scanner.js';

/**
 * The `TERMINALI` popup behind the `⌨` knob. `ctx` is `{ campaignId,
 * character? }`; the character is set on the sheet only, where its owner (or an
 * admin) gets the personal row. Child popups (result, share, scanner) open on
 * top of it, so the knob stays lit until this one closes.
 */
export function openTerminalsPopup(ctx, { onClose } = {}) {
    const { campaignId, character } = ctx;
    const shell = openShell({ id: 'pb-terminals-popup', title: 'TERMINALI', onClose });
    shell.body.innerHTML = `
        <div class="pb-term-list" data-list><div class="pb-term-status">CARICAMENTO…</div></div>
        <div class="pb-label">ARCHIVIO NASCOSTO</div>
        <form class="pb-term-name-row" data-name-form>
            <input class="pb-input" type="text" data-name placeholder="NOME ARCHIVIO" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Nome archivio">
            <button class="pb-btn" type="submit" aria-label="Cerca archivio">▸</button>
        </form>
        <button class="pb-btn pb-btn--dashed" type="button" data-scan>◎ SCANSIONA QR</button>
    `;
    const listEl = shell.body.querySelector('[data-list]');

    const user = getUser();
    const showPersonal = !!character && (isAdmin() || (user && user.id === character.userId));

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

    async function refresh() {
        let terminals;
        let failed = false;
        try {
            const res = await listTerminals(campaignId);
            terminals = Array.isArray(res) ? res : [];
        } catch (_) {
            failed = true;
            terminals = [];
        }
        if (!shell.isOpen()) return;
        listEl.innerHTML = '';
        if (showPersonal) listEl.appendChild(personalRow());
        terminals.forEach((t) => listEl.appendChild(terminalRow(t)));
        if (failed) {
            listEl.insertAdjacentHTML('beforeend', '<div class="pb-term-status pb-term-status--error" data-error>ERRORE DI COLLEGAMENTO — ELENCO NON DISPONIBILE</div>');
        } else if (!terminals.length) {
            listEl.insertAdjacentHTML('beforeend', '<div class="pb-term-status" data-empty>NESSUN ARCHIVIO NOTO</div>');
        }
    }

    function showResolved(terminal) {
        if (terminal.status === 'added') void refresh();
        openResultPopup({
            outcome: terminal.status === 'added' ? 'added' : 'known',
            terminal,
            onOpen: () => void openInEmulator(terminalUrl(campaignId, terminal.id)),
        });
    }

    async function lookup(body) {
        try {
            showResolved(await resolveTerminal(campaignId, body));
        } catch (err) {
            openResultPopup({ outcome: outcomeForError(err) });
        }
    }

    shell.body.querySelector('[data-name-form]').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = shell.body.querySelector('[data-name]');
        const value = input.value.trim();
        if (!value) {
            openResultPopup({ outcome: 'notfound' });
            return;
        }
        void lookup({ hiddenId: value });
    });

    shell.body.querySelector('[data-scan]').addEventListener('click', () => {
        openScanner({
            onText: (text) => {
                const parsed = parseTerminalUrl(text);
                if (!parsed) return openResultPopup({ outcome: 'invalid' });
                if (parsed.c !== campaignId) return openResultPopup({ outcome: 'othercampaign' });
                void lookup(parsed.h ? { hiddenId: parsed.h } : { terminalId: parsed.t });
            },
        });
    });

    void refresh();
    return shell;
}
