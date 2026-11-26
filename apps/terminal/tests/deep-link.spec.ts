import { test, expect, type Page } from '@playwright/test';

// Deep-link boot (`?c`, `&t`, `&personal`, `&h`) and the `#handoff` login
// fragment, against a fully mocked API. Hermetic like the other suites: fonts,
// the service worker and the `marked` CDN are stubbed.

// Page routes do not see requests made by a service worker, and once the
// worker claims the page later fetches would bypass the mocks.
test.use({ serviceWorkers: 'block' });

const CAMPAIGNS = [
  { id: 'camp-1', name: 'Vault 111', isPublic: true },
  { id: 'camp-2', name: 'Vault 76', isPublic: true },
];
const TERMINALS = [{ id: 'term-1', title: 'Guida', isPublic: true }];
const json = (body: unknown, status = 200) => ({
  status,
  contentType: 'application/json',
  body: JSON.stringify(body),
});
const payload = (id: string, text: string) => ({
  content: { meta: { id, title: text }, nodes: { start: { text: `## ${text}`, choices: [] } } },
  localState: {},
  globalState: {},
});

type Ctx = { requests: string[] };

async function stub(page: Page, opts: { user?: object | null; token?: string; store?: 'local' | 'session' } = {}) {
  const ctx: Ctx = { requests: [] };
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) ctx.requests.push(`${r.method()} ${u.pathname}`);
  });
  await page.route((u) => u.pathname.startsWith('/api/'), (r) => r.fulfill(json({}, 500)));
  await page.route((u) => u.pathname === '/api/campaigns', (r) => r.fulfill(json(CAMPAIGNS)));
  await page.route(
    (u) => /^\/api\/campaigns\/camp-\d\/terminals$/.test(u.pathname),
    (r) => r.fulfill(json(TERMINALS)),
  );
  await page.route(
    (u) => u.pathname === '/api/terminals/term-1/load',
    (r) => r.fulfill(json(payload('term-1', 'TERMINALE GUIDA'))),
  );
  await page.route(
    (u) => u.pathname === '/api/campaigns/camp-1/characters/char-1/terminal',
    (r) => r.fulfill(json(payload('char-1', 'SCHEDA PERSONALE — ADA'))),
  );
  await page.route(
    (u) => u.pathname === '/api/campaigns/camp-1/terminals/by-hidden-id/vault-101',
    (r) => r.fulfill(json(payload('term-h', 'REGISTRO SEGRETO'))),
  );
  await page.route(
    (u) => u.pathname.startsWith('/api/campaigns/camp-1/terminals/by-hidden-id/nope'),
    (r) => r.fulfill(json({}, 404)),
  );
  if (opts.user !== undefined) {
    await page.route((u) => u.pathname === '/api/auth/me', (r) =>
      opts.user ? r.fulfill(json(opts.user)) : r.fulfill(json({}, 401)),
    );
  }
  if (opts.token) {
    await page.addInitScript(
      ([token, store]) => {
        try {
          (store === 'local' ? localStorage : sessionStorage).setItem('robco_session', token);
        } catch (_) {}
      },
      [opts.token, opts.store ?? 'session'],
    );
  }
  await page.route(/fonts\.googleapis\.com|fonts\.gstatic\.com/, (r) => r.abort());
  await page.route('**/sw.js*', (r) => r.abort());
  await page.route(/cdn\.jsdelivr\.net\/.*marked/, (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: 'window.marked = { parse: function (t) { return t || ""; } };',
    }),
  );
  return ctx;
}

const USER = { id: 'user-1', username: 'ada', role: 'player', lastCampaignId: null };

test('?c opens the campaign terminal list, not the chooser', async ({ page }) => {
  await stub(page);
  await page.goto('/index.html?c=camp-2');
  await expect(page.locator('#boot-screen')).toBeVisible();
  await expect(page.getByRole('button', { name: '[ Guida ]' })).toBeVisible();
  await expect(page.locator('#campaign-select-screen')).toBeHidden();
  await expect(page.locator('#boot-screen')).toContainText('CAMPAGNA: Vault 76');
  expect(new URL(page.url()).search).toBe('');
});

test('?c&t plays the terminal and strips the URL; disconnect returns to the list', async ({ page }) => {
  const ctx = await stub(page);
  await page.goto('/index.html?c=camp-1&t=term-1');
  await expect(page.locator('#screen-content')).toContainText('TERMINALE GUIDA');
  expect(ctx.requests).toContain('GET /api/terminals/term-1/load');
  const url = new URL(page.url());
  expect(url.search + url.hash).toBe('');
  expect(url.pathname).toBe('/');

  await page.getByRole('button', { name: '[ disconnetti terminale ]' }).click();
  await expect(page.getByRole('button', { name: '[ Guida ]' })).toBeVisible();
  await expect(page.locator('#boot-screen')).toContainText('CAMPAGNA: Vault 111');
});

test('?c&personal plays the character terminal', async ({ page }) => {
  const ctx = await stub(page, { user: USER, token: 'tok' });
  await page.goto('/index.html?c=camp-1&personal=char-1');
  await expect(page.locator('#screen-content')).toContainText('SCHEDA PERSONALE — ADA');
  expect(ctx.requests).toContain('GET /api/campaigns/camp-1/characters/char-1/terminal');
});

test('?c&h found plays the hidden terminal', async ({ page }) => {
  await stub(page);
  await page.goto('/index.html?c=camp-1&h=vault-101');
  await expect(page.locator('#screen-content')).toContainText('REGISTRO SEGRETO');
});

test('?c&h not found shows the list with the name pre-filled and ARCHIVIO NON TROVATO', async ({ page }) => {
  await stub(page);
  await page.goto('/index.html?c=camp-1&h=nope');
  await expect(page.locator('#hidden-input')).toHaveValue('nope');
  await expect(page.locator('#hidden-error')).toBeVisible();
  await expect(page.locator('#hidden-error')).toHaveText('ARCHIVIO NON TROVATO');
});

test('target priority: t beats personal and h', async ({ page }) => {
  const ctx = await stub(page);
  await page.goto('/index.html?c=camp-1&t=term-1&personal=char-1&h=vault-101');
  await expect(page.locator('#screen-content')).toContainText('TERMINALE GUIDA');
  expect(ctx.requests.some((r) => r.includes('by-hidden-id'))).toBe(false);
  expect(ctx.requests.some((r) => r.includes('/characters/'))).toBe(false);
});

test('unknown campaign falls back to campaign select without loading the target', async ({ page }) => {
  const ctx = await stub(page);
  await page.goto('/index.html?c=UNKNOWN&t=term-1');
  await expect(page.locator('#campaign-select-screen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Vault 111' })).toBeVisible();
  expect(ctx.requests.some((r) => r.includes('/load'))).toBe(false);
});

test('targets without c are ignored', async ({ page }) => {
  const ctx = await stub(page);
  await page.goto('/index.html?t=term-1');
  await expect(page.locator('#campaign-select-screen')).toBeVisible();
  expect(ctx.requests.some((r) => r.includes('/load'))).toBe(false);
});

test('a deep link beats the last-campaign landing', async ({ page }) => {
  await stub(page, { user: { ...USER, lastCampaignId: 'camp-1' }, token: 'tok' });
  await page.goto('/index.html?c=camp-2');
  await expect(page.locator('#boot-screen')).toContainText('CAMPAGNA: Vault 76');
  await expect(page.locator('#boot-screen')).not.toContainText('Vault 111');
});

test.describe('#handoff', () => {
  async function mockRedeem(page: Page, res: { status: number; body?: object }, seen: unknown[]) {
    await page.route(
      (u) => u.pathname === '/api/auth/handoff/redeem',
      async (r) => {
        seen.push(r.request().postDataJSON());
        await r.fulfill(json(res.body ?? {}, res.status));
      },
    );
  }

  test('a non-remembered handoff goes to sessionStorage and the fragment is stripped', async ({ page }) => {
    await stub(page, { user: USER });
    const seen: unknown[] = [];
    await mockRedeem(page, { status: 200, body: { accessToken: 'J', remember: false, role: 'player', expiresIn: 60 } }, seen);
    await page.goto('/index.html?c=camp-1#handoff=abc');
    await expect(page.locator('#boot-screen')).toContainText('UTENTE ada AUTENTICATO');
    expect(seen).toEqual([{ code: 'abc' }]);
    const stores = await page.evaluate(() => ({
      s: sessionStorage.getItem('robco_session'),
      l: localStorage.getItem('robco_session'),
    }));
    expect(stores).toEqual({ s: 'J', l: null });
    expect(new URL(page.url()).hash).toBe('');
  });

  test("a handoff replaces another user's remembered session", async ({ page }) => {
    await stub(page, { token: 'A', store: 'local' });
    await page.route((u) => u.pathname === '/api/auth/me', (r) => {
      const auth = r.request().headers()['authorization'];
      return r.fulfill(json({ ...USER, username: auth === 'Bearer B' ? 'bruno' : 'ada' }));
    });
    const seen: unknown[] = [];
    await mockRedeem(page, { status: 200, body: { accessToken: 'B', remember: true } }, seen);
    await page.goto('/index.html?c=camp-1#handoff=xyz');
    await expect(page.locator('#boot-screen')).toContainText('UTENTE bruno AUTENTICATO');
    const stores = await page.evaluate(() => ({
      s: sessionStorage.getItem('robco_session'),
      l: localStorage.getItem('robco_session'),
    }));
    expect(stores).toEqual({ s: null, l: 'B' });
  });

  test('a failed redeem still boots with the existing session', async ({ page }) => {
    await stub(page, { user: USER, token: 'old', store: 'local' });
    const seen: unknown[] = [];
    await mockRedeem(page, { status: 401 }, seen);
    await page.goto('/index.html?c=camp-1#handoff=used');
    await expect(page.locator('#boot-screen')).toContainText('UTENTE ada AUTENTICATO');
    expect(new URL(page.url()).hash).toBe('');
    expect(await page.evaluate(() => localStorage.getItem('robco_session'))).toBe('old');
  });

  test('a failed redeem with no session boots anonymously', async ({ page }) => {
    await stub(page);
    await mockRedeem(page, { status: 401 }, []);
    await page.goto('/index.html#handoff=used');
    await expect(page.locator('#campaign-select-screen')).toBeVisible();
    expect(new URL(page.url()).hash).toBe('');
  });
});
