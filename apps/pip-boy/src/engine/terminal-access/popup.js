import { openShell } from './shell.js';
import { renderTerminalsPanel } from './panel.js';

/**
 * The `TERMINALI` popup behind the `⌨` knob. `ctx` is `{ campaignId,
 * character? }`; the character is set on the sheet only, where its owner (or an
 * admin) gets the personal row. The body is the same panel as the
 * `INFO › Terminali` subtab. Child popups (add, result, share, scanner) open on
 * top of it, so the knob stays lit until this one closes.
 */
export function openTerminalsPopup(ctx, { onClose } = {}) {
    const shell = openShell({ id: 'pb-terminals-popup', title: 'TERMINALI', onClose });
    renderTerminalsPanel(shell.body, ctx);
    return shell;
}
