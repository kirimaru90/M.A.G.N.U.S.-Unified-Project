import { apiGet, apiPost } from './client.js';

/** Terminals the caller can see in a campaign: public plus unlocked hidden ones. */
export function listTerminals(campaignId) {
    return apiGet(`/campaigns/${encodeURIComponent(campaignId)}/terminals`);
}

/**
 * Look a terminal up by `{ hiddenId }` or `{ terminalId }`. Records a hidden
 * unlock for players; returns `{ id, title, isPublic, hiddenId?, shareable,
 * status: 'added' | 'known' }`, never the playback payload.
 */
export function resolveTerminal(campaignId, body) {
    return apiPost(`/campaigns/${encodeURIComponent(campaignId)}/terminals/resolve`, body);
}

/** Single-use, 60-second login handoff code for the terminal emulator. */
export function mintHandoff(remember) {
    return apiPost('/auth/handoff', { remember: !!remember });
}
