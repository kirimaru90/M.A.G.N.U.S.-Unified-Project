import { openShell, esc } from './shell.js';

// One result popup for every lookup outcome (typed name or scanned QR).
const OUTCOMES = {
    added: { line: '◉ ARCHIVIO AGGIUNTO', open: true },
    known: { line: 'ARCHIVIO GIÀ NOTO', open: true },
    notfound: { line: 'ARCHIVIO NON TROVATO' },
    network: { line: 'COLLEGAMENTO FALLITO' },
    othercampaign: { line: 'ALTRA CAMPAGNA' },
    invalid: { line: 'QR NON VALIDO' },
};

/** Map a resolve failure to its outcome: auth/not-found vs. transport. */
export function outcomeForError(err) {
    const status = err?.status;
    if (status === 404 || status === 401 || status === 403 || status === 400) return 'notfound';
    return 'network';
}

/**
 * `outcome` is a key of OUTCOMES; `terminal` (added/known) the resolve result;
 * `onOpen` runs `▸ APRI ORA`.
 */
export function openResultPopup({ outcome, terminal, onOpen, onClose }) {
    const spec = OUTCOMES[outcome] ?? OUTCOMES.network;
    const shell = openShell({ id: 'pb-term-result-popup', title: 'ARCHIVIO', onClose });
    shell.overlay.querySelector('.pb-popup').dataset.outcome = outcome;
    shell.body.innerHTML = `
        <div class="pb-term-status" data-status>${esc(spec.line)}</div>
        ${spec.open && terminal?.title ? `<div class="pb-term-result-title">${esc(terminal.title)}</div>` : ''}
        <div class="pb-term-actions">
            ${spec.open
                ? '<button class="pb-btn pb-btn--primary" type="button" data-open>▸ APRI ORA</button><button class="pb-btn" type="button" data-later>✕ PIÙ TARDI</button>'
                : '<button class="pb-btn" type="button" data-later>✕ CHIUDI</button>'}
        </div>
    `;
    shell.body.querySelector('[data-later]').addEventListener('click', shell.close);
    shell.body.querySelector('[data-open]')?.addEventListener('click', () => {
        // Open first, inside the tap; then dismiss.
        onOpen?.();
        shell.close();
    });
    return shell;
}
