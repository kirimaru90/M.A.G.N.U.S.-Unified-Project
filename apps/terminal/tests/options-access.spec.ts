import { test, expect, type Page } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// Touch access to Options from the status footers, the update checker inside
// Options, and the service-worker shell list covering every app module.
const CAMPAIGNS = [
  { id: 'camp-1', name: 'Vault 111', isPublic: true },
  { id: 'camp-2', name: 'Vault 76', isPublic: true },
];

async function stubEnvironment(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
  await page.route(
    (url) => url.pathname === '/api/campaigns',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CAMPAIGNS) }),
  );
  await page.route(
    (url) => url.pathname === '/api/campaigns/camp-1/terminals',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.route(/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/, (route) => route.abort());
  await page.route('**/sw.js*', (route) => route.abort());
}

test.beforeEach(async ({ page }) => {
  await stubEnvironment(page);
});

test('campaign select footer has Opzioni beside the auth button and opens Options', async ({ page }) => {
  await page.goto('/index.html');
  const footer = page.locator('#campaign-select-screen .boot-status-footer');
  const actions = footer.locator('.boot-status-actions');
  await expect(actions.locator('button')).toHaveText(['[ Opzioni ]', '[ Accedi ]']);

  await actions.getByRole('button', { name: '[ Opzioni ]' }).click();
  await expect(page.locator('#options-overlay')).toBeVisible();
  await expect(page.locator('#opt-update')).toHaveText('[ CERCA AGGIORNAMENTI ]');
});

test('terminal list footer has Opzioni and opens Options', async ({ page }) => {
  await page.goto('/index.html');
  await page.getByRole('button', { name: 'Vault 111' }).click();
  const actions = page.locator('#boot-screen .boot-status-actions');
  await expect(actions.getByRole('button', { name: '[ Opzioni ]' })).toBeVisible();

  await actions.getByRole('button', { name: '[ Opzioni ]' }).click();
  await expect(page.locator('#options-overlay')).toBeVisible();
});

test('update check without a registered worker reloads the page', async ({ page }) => {
  await page.goto('/index.html');
  await page.locator('#campaign-select-screen .boot-status-actions')
    .getByRole('button', { name: '[ Opzioni ]' }).click();
  // sw.js is aborted in this suite, so no registration exists: a plain reload.
  await Promise.all([
    page.waitForEvent('load'),
    page.locator('#opt-update').click(),
  ]);
  await expect(page.locator('#options-overlay')).toHaveCount(0);
});

test('update check reports already up to date when no new worker installs', async ({ page }) => {
  await page.addInitScript(() => {
    const reg = { installing: null, waiting: null, update: async () => {} };
    Object.defineProperty(navigator.serviceWorker, 'getRegistration', { value: async () => reg });
  });
  await page.goto('/index.html');
  await page.locator('#campaign-select-screen .boot-status-actions')
    .getByRole('button', { name: '[ Opzioni ]' }).click();
  await page.locator('#opt-update').click();
  await expect(page.locator('#opt-update')).toHaveText('[ GIÀ AGGIORNATO ]');
  await expect(page.locator('#opt-update')).toHaveText('[ CERCA AGGIORNAMENTI ]', { timeout: 5000 });
});

test('the service-worker shell lists every app module', () => {
  const root = join(__dirname, '..');
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  const modules = walk(join(root, 'src'))
    .filter((p) => p.endsWith('.js') || p.endsWith('.css'))
    .map((p) => './' + relative(root, p).split(sep).join('/'));
  const missing = modules.filter((m) => !sw.includes(`'${m}'`));
  expect(missing).toEqual([]);
});
