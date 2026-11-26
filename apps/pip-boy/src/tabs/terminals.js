import { renderTerminalsPanel } from '../engine/terminal-access/panel.js';

// INFO › Terminali: the same known-terminals panel as the ⌨ popup, inline.
// The filter text lives for the life of a sheet (keyed by the character object,
// like the codex state), so it survives tab switches and section re-renders.
const states = new WeakMap();

function stateFor(character) {
    let s = states.get(character);
    if (!s) {
        s = { query: '' };
        states.set(character, s);
    }
    return s;
}

export function renderTerminalsTab(container, ctx = {}) {
    const { campaignId, character } = ctx;
    renderTerminalsPanel(container, { campaignId, character }, { state: stateFor(character) });
}
