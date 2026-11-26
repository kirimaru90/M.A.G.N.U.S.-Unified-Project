import { openShell } from './shell.js';
import { resolveTerminal } from '../../api/terminals.js';
import { parseTerminalUrl } from './urls.js';
import { openResultPopup, outcomeForError } from './result-popup.js';
import { openScanner } from './scanner.js';

/**
 * The `AGGIUNGI ARCHIVIO` popup behind `+ AGGIUNGI TERMINALE`: the hidden-archive
 * name input and `◎ SCANSIONA QR`. A lookup that finds an archive closes this
 * popup and hands the resolve result to `onResolved`, so the result popup sits
 * over the refreshed list. Every other outcome opens the result popup on top of
 * this one, so the user can correct the name and retry.
 */
export function openAddTerminalPopup({ campaignId, onResolved, onClose }) {
    const shell = openShell({ id: 'pb-term-add-popup', title: 'AGGIUNGI ARCHIVIO', onClose });
    shell.body.innerHTML = `
        <div class="pb-label">ARCHIVIO NASCOSTO</div>
        <form class="pb-term-name-row" data-name-form>
            <input class="pb-input" type="text" data-name placeholder="NOME ARCHIVIO" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Nome archivio">
            <button class="pb-btn" type="submit" aria-label="Cerca archivio">▸</button>
        </form>
        <button class="pb-btn pb-btn--dashed" type="button" data-scan>◎ SCANSIONA QR</button>
    `;

    async function lookup(body) {
        let terminal;
        try {
            terminal = await resolveTerminal(campaignId, body);
        } catch (err) {
            openResultPopup({ outcome: outcomeForError(err) });
            return;
        }
        shell.close();
        onResolved?.(terminal);
    }

    shell.body.querySelector('[data-name-form]').addEventListener('submit', (e) => {
        e.preventDefault();
        const value = shell.body.querySelector('[data-name]').value.trim();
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

    return shell;
}
