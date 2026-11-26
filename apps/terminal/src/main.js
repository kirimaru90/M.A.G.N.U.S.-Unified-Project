import { abortCurrentTyping } from './engine/typewriter.js';
import { dataTerminalSound } from './engine/sounds.js';
import { makeNavHandler } from './engine/keynav.js';
import { getLoggedInUser, getRememberedPassword } from './engine/login-fictional.js';
import { apiGet } from './api/client.js';
import { rehydrate, logout as sessionLogout, getUser, adoptToken, redeemHandoff } from './api/session.js';
import { mountCampaignSelect } from './screens/campaign-select.js';
import { mountTerminalList } from './screens/terminal-list.js';
import { mountCharacterSelect } from './screens/character-select.js';
import { mountTerminal } from './screens/terminal.js';
import { mountLoginFictional } from './screens/login-fictional.js';
import { mountLoginReal } from './screens/login-real.js';
import * as store from './state/store.js';
import { API_BASE_URL } from './api/config.js';
import { DEFAULT_CONFIG } from './config.js';
import { mountCrtWave } from './engine/crt-wave.js';
import { setCrtWaveHandle, applyConfig, resetToDefaults, getConfig } from './state/config.js';
import { getUserConfig, getCampaignConfig } from './api/configuration.js';
import { mountOptions } from './screens/options.js';
import { openWaveTuner } from './screens/wave-tuner.js';

// Boot URL: an optional `#handoff=<code>` (single-use login from the Pip-Boy)
// and deep-link query parameters `c` (campaign) plus at most one target
// `t` (terminal) > `personal` (character) > `h` (hidden id).
function readHandoffCode() {
    const hash = location.hash.replace(/^#/, '');
    if (!hash) return null;
    return new URLSearchParams(hash).get('handoff') || null;
}

function readDeepLink() {
    const q = new URLSearchParams(location.search);
    const c = q.get('c');
    if (!c) return null;
    const t = q.get('t');
    const personal = q.get('personal');
    const h = q.get('h');
    if (t) return { c, target: 't', value: t };
    if (personal) return { c, target: 'personal', value: personal };
    if (h) return { c, target: 'h', value: h };
    return { c, target: null, value: null };
}

document.addEventListener('DOMContentLoaded', () => {
    // Task 3.4: No token and no campaign on cold boot → apply defaults immediately.
    applyConfig(DEFAULT_CONFIG);

    // Mount the CRT wave engine and register it with the config service.
    // Overlays and the phosphor-wave rows are scoped to the terminal container
    // (spec: injected overlays are direct children of #terminal-container).
    const terminalContainer = document.getElementById('terminal-container');
    const crtWave = mountCrtWave(terminalContainer, {}, { startEnabled: DEFAULT_CONFIG.crtEffectsEnabled });
    setCrtWaveHandle(crtWave);

    let currentCampaign = null;

    // Wire the Options screen ('o' key handler registered inside mountOptions).
    mountOptions({
        onOpenTuner: () => openWaveTuner(),
        getCampaignId: () => currentCampaign && currentCampaign.id,
    });

    const campaignSelectEl = document.getElementById('campaign-select-screen');
    const bootEl           = document.getElementById('boot-screen');
    const loginEl          = document.getElementById('login-screen');
    const loginRealEl      = document.getElementById('login-real-screen');
    const terminalEl       = document.getElementById('terminal-container');
    const contentEl        = document.getElementById('screen-content');
    const choicesEl        = document.getElementById('choices-container');

    let _currentKeyHandler = null;
    function setKeyHandler(handler) {
        if (_currentKeyHandler) document.removeEventListener('keydown', _currentKeyHandler);
        _currentKeyHandler = handler;
        if (handler) document.addEventListener('keydown', handler);
    }

    const terminal = mountTerminal(contentEl, choicesEl, terminalEl, {
        onDisconnect: showTerminalList,
        onRequestLogin(loginBlock, terminalId, onSuccess, onBack, prefill = null) {
            loginEl.style.display = 'flex';
            terminalEl.style.display = 'none';
            login.showLogin(loginBlock, terminalId, (username) => {
                loginEl.style.display = 'none';
                terminalEl.style.display = 'block';
                onSuccess(username);
            }, () => {
                loginEl.style.display = 'none';
                terminalEl.style.display = 'block';
                onBack();
            }, prefill);
        },
        setKeyHandler,
    });

    const login     = mountLoginFictional(loginEl, { setKeyHandler });
    const loginReal = mountLoginReal(loginRealEl, { setKeyHandler });

    // Returns an onLogin() that resolves after the user logs in or cancels.
    // landAfterLogin: if true and login succeeds, attempt last-campaign landing before resolving.
    function makeOnLogin(screenEl, { landAfterLogin = false } = {}) {
        return () => new Promise(resolve => {
            screenEl.style.display = 'none';
            loginRealEl.style.display = 'flex';
            loginReal.showLogin(
                async () => {
                    loginRealEl.style.display = 'none';
                    // Task 3.1: On login success → load user config.
                    try {
                        const cfg = await getUserConfig();
                        if (cfg) applyConfig(cfg);
                    } catch (_) {}
                    if (landAfterLogin && await tryLandOnLastCampaign(getUser())) {
                        resolve();
                        return;
                    }
                    screenEl.style.display = 'flex';
                    resolve();
                },
                () => { loginRealEl.style.display = 'none'; screenEl.style.display = 'flex'; resolve(); },
            );
        });
    }

    // Attempts to land on the user's last campaign. Returns the campaign object if
    // landing succeeded, falsy otherwise. Falls back silently on any error.
    async function tryLandOnLastCampaign(user) {
        if (!user || !user.lastCampaignId) return null;
        try {
            const campaigns = await apiGet('/campaigns');
            const campaign = campaigns.find(c => c.id === user.lastCampaignId);
            if (!campaign) return null;
            await onCampaignSelected(campaign);
            return campaign;
        } catch (_) {
            return null;
        }
    }

    // Task 3.3: On logout → reset to defaults, no API call.
    async function onLogout() {
        store.clear();
        await sessionLogout();
        resetToDefaults();
        applyConfig(getConfig());
    }

    function showCampaignSelect() {
        store.clear();
        abortCurrentTyping();
        terminalEl.style.display = 'none';
        loginEl.style.display = 'none';
        loginRealEl.style.display = 'none';
        bootEl.style.display = 'none';
        campaignSelectEl.style.display = 'flex';
        mountCampaignSelect(campaignSelectEl, {
            onCampaignSelected, setKeyHandler,
            onLogin: makeOnLogin(campaignSelectEl, { landAfterLogin: true }), onLogout,
        });
    }

    // `listOpts` (deep-link `h` failure only): { prefillHidden, showNotFound }.
    function showTerminalList(listOpts = {}) {
        if (listOpts && listOpts.type) listOpts = {}; // ignore DOM events passed as handlers
        store.clear();
        campaignSelectEl.style.display = 'none';
        loginEl.style.display = 'none';
        terminalEl.style.display = 'none';
        bootEl.style.display = 'flex';
        mountTerminalList(bootEl, {
            campaignId: currentCampaign.id,
            campaignName: currentCampaign.name,
            campaignIsPublic: currentCampaign.isPublic,
            onTerminalSelected: handleTerminalSelected,
            onTerminalDataLoaded: playTerminalData,
            onPersonalTerminal: showCharacterSelect,
            onBack: showCampaignSelect,
            onLogin: makeOnLogin(bootEl),
            onLogout,
            setKeyHandler,
            prefillHidden: listOpts.prefillHidden,
            showNotFound: listOpts.showNotFound,
        });
    }

    // Personal-terminal flow: the authenticated-only list entry opens a character
    // picker (rendered into the same boot container), and choosing a character
    // plays its server-generated terminal through the normal playback engine.
    function showCharacterSelect() {
        store.clear();
        abortCurrentTyping();
        campaignSelectEl.style.display = 'none';
        loginEl.style.display = 'none';
        terminalEl.style.display = 'none';
        bootEl.style.display = 'flex';
        mountCharacterSelect(bootEl, {
            campaignId: currentCampaign.id,
            onCharacterSelected: handleCharacterSelected,
            onBack: showTerminalList,
            setKeyHandler,
        });
    }

    async function handleCharacterSelected(character) {
        try {
            const rawData = await apiGet(
                '/campaigns/' + encodeURIComponent(currentCampaign.id) +
                '/characters/' + encodeURIComponent(character.id) + '/terminal'
            );
            playTerminalData(rawData);
        } catch (error) {
            abortCurrentTyping();
            bootEl.innerHTML = `<h2 style="color:red">ERRORE LETTURA</h2><p>${error.message}</p>`;
            const backBtn = document.createElement('button');
            backBtn.className = 'choice-btn';
            backBtn.textContent = '[ Torna al menu ]';
            backBtn.onclick = showTerminalList;
            bootEl.appendChild(backBtn);
            setKeyHandler(makeNavHandler([backBtn]));
            backBtn.focus();
        }
    }

    // Task 3.2: On campaign load → fetch campaign config and apply.
    // `skipList`: a deep link is about to open a target, so do not mount the list.
    async function onCampaignSelected(campaign, { skipList = false } = {}) {
        currentCampaign = campaign;
        try {
            const cfg = await getCampaignConfig(campaign.id);
            if (cfg) applyConfig(cfg);
        } catch (_) {}
        if (!skipList) showTerminalList();
    }

    // Deep-link routing. Returns true when the campaign resolved (the target,
    // if any, has been dispatched); false means fall back to campaign select.
    async function routeDeepLink(link) {
        let campaign = null;
        try {
            const campaigns = await apiGet('/campaigns');
            campaign = Array.isArray(campaigns) ? campaigns.find(c => c.id === link.c) : null;
        } catch (_) {}
        if (!campaign) return false;

        await onCampaignSelected(campaign, { skipList: !!link.target });
        if (link.target === 't') {
            handleTerminalSelected(link.value);
        } else if (link.target === 'personal') {
            handleCharacterSelected({ id: link.value });
        } else if (link.target === 'h') {
            try {
                const rawData = await apiGet(
                    '/campaigns/' + encodeURIComponent(campaign.id) +
                    '/terminals/by-hidden-id/' + encodeURIComponent(link.value)
                );
                playTerminalData(rawData);
            } catch (_) {
                showTerminalList({ prefillHidden: link.value, showNotFound: true });
            }
        }
        return true;
    }

    async function handleTerminalSelected(terminalId) {
        try {
            const rawData = await apiGet('/terminals/' + encodeURIComponent(terminalId) + '/load');
            playTerminalData(rawData);
        } catch (error) {
            abortCurrentTyping();
            bootEl.innerHTML = `<h2 style="color:red">ERRORE LETTURA</h2><p>${error.message}</p>`;
            const backBtn = document.createElement('button');
            backBtn.className = 'choice-btn';
            backBtn.textContent = '[ Torna al menu ]';
            backBtn.onclick = showTerminalList;
            bootEl.appendChild(backBtn);
            setKeyHandler(makeNavHandler([backBtn]));
            backBtn.focus();
        }
    }

    // Boot-gate reconnect prefill: pick the first registry user with a remembered
    // password for this terminal so the boot login overlay can pre-fill.
    function computeBootPrefill(terminalId, loginBlock) {
        for (const u of loginBlock.users) {
            const name = typeof u === 'string' ? u : u.username;
            const password = getRememberedPassword(terminalId, name);
            if (password !== undefined) return { username: name, password };
        }
        return null;
    }

    function playTerminalData(rawData) {
        bootEl.innerHTML = '<p>ESTRAZIONE DATI IN CORSO...</p><span class="cursor">_</span>';
        bootEl.style.display = 'flex';
        dataTerminalSound();

        try {
            const nodes = rawData.content.nodes;
            const globalLogin = rawData.content.login;
            const terminalId = rawData.content.meta.id;

            if (!nodes['start']) throw new Error("Nodo 'start' mancante");

            store.seed({ localState: rawData.localState, globalState: rawData.globalState });
            terminal.loadTapeData(nodes, terminalId, currentCampaign.id);

            setTimeout(() => {
                if (globalLogin && globalLogin.users && globalLogin.users.length > 0 && globalLogin.gateOnBoot !== false) {
                    const loggedUser = getLoggedInUser(terminalId, globalLogin);
                    if (!loggedUser) {
                        loginEl.style.display = 'flex';
                        bootEl.style.display = 'none';
                        login.showLogin(globalLogin, terminalId, (username) => {
                            loginEl.style.display = 'none';
                            terminalEl.style.display = 'block';
                            terminal.showAlreadyLoggedIn(username, () => terminal.loadNode('start'));
                        }, () => {
                            loginEl.style.display = 'none';
                            abortCurrentTyping();
                            showTerminalList();
                        }, computeBootPrefill(terminalId, globalLogin));
                        return;
                    }
                }
                bootEl.style.display = 'none';
                terminalEl.style.display = 'block';
                terminal.loadNode('start');
            }, 1500);

        } catch (error) {
            abortCurrentTyping();
            bootEl.innerHTML = `<h2 style="color:red">ERRORE LETTURA</h2><p>${error.message}</p>`;
            const backBtn = document.createElement('button');
            backBtn.className = 'choice-btn';
            backBtn.textContent = '[ Torna al menu ]';
            backBtn.onclick = showTerminalList;
            bootEl.appendChild(backBtn);
            setKeyHandler(makeNavHandler([backBtn]));
            backBtn.focus();
        }
    }

    // Boot: consume a login handoff, rehydrate the session, load user config,
    // then route a deep link (which beats the last-campaign landing).
    (async () => {
        const handoffCode = readHandoffCode();
        if (handoffCode) {
            // Strip the fragment first, so the code never lingers in the address bar.
            history.replaceState(history.state, '', location.pathname + location.search);
            const redeemed = await redeemHandoff(handoffCode);
            if (redeemed) adoptToken(redeemed.accessToken, redeemed.remember === true);
        }
        const deepLink = readDeepLink();
        if (deepLink) history.replaceState(null, '', './');
        try {
            const user = await rehydrate();
            // Task 3.1: rehydrated with a valid token → load user config.
            if (user) {
                try {
                    const cfg = await getUserConfig();
                    if (cfg) applyConfig(cfg);
                } catch (_) {}
            }
            // Task 3.4: no user → DEFAULT_CONFIG already applied above.
            if (deepLink) {
                if (await routeDeepLink(deepLink)) return;
            } else if (user && await tryLandOnLastCampaign(user)) {
                return;
            }
        } catch (_) {}
        showCampaignSelect();
    })();

    if ('serviceWorker' in navigator) {
        window.addEventListener('load', () => {
            // Resolve against the page origin so a relative base ('/api', same-origin)
            // yields this origin, while an absolute base keeps its own origin.
            const apiOrigin = new URL(API_BASE_URL || self.location.origin, self.location.origin).origin;
            const swUrl = 'sw.js?api=' + encodeURIComponent(apiOrigin);
            navigator.serviceWorker.register(swUrl, { scope: './' }).catch(() => {});
        });
    }
});
