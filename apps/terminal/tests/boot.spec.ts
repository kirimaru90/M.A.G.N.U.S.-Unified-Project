import { test, expect, type Page } from '@playwright/test';

// The emulator talks to the API same-origin at the relative path /api/* (the
// edge proxy forwards it to the backend). These tests are hermetic: we mock
// /api/campaigns, fail every other API call fast (the app handles those in
// try/catch), and neutralize external CDNs + the service worker so the suite
// runs offline and deterministically.
const CAMPAIGNS = [
  { id: 'camp-1', name: 'Vault 111', isPublic: true },
  { id: 'camp-2', name: 'Vault 76', isPublic: true },
];

async function stubEnvironment(page: Page) {
  // The same-origin API lives at the origin-root path /api/*. Match on pathname
  // (not a '**/api/**' glob) so we don't intercept the app's own /src/api/*.js
  // module files, whose paths also contain '/api/'. Order matters: Playwright
  // prefers the most recently registered matching route, so the broad catch-all
  // is registered before the specific /api/campaigns one.
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
  await page.route(
    (url) => url.pathname === '/api/campaigns',
    (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CAMPAIGNS) }),
  );
  // Offline-safe: drop external font/CDN requests and the service worker.
  await page.route(/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/, (route) => route.abort());
  await page.route('**/sw.js*', (route) => route.abort());
}

test.beforeEach(async ({ page }) => {
  await stubEnvironment(page);
});

test('boots to the campaign selection screen without page errors', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.goto('/index.html');

  const chooser = page.locator('#campaign-select-screen');
  await expect(chooser).toBeVisible();
  await expect(chooser).toContainText('ROBCO INDUSTRIES');
  await expect(page.getByRole('button', { name: 'Vault 111' })).toBeVisible();

  expect(pageErrors, `unexpected page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('selecting a campaign navigates away from the chooser', async ({ page }) => {
  await page.goto('/index.html');
  await expect(page.locator('#campaign-select-screen')).toBeVisible();

  await page.getByRole('button', { name: 'Vault 111' }).click();

  // A real navigation: the chooser hides and the terminal-list (boot) screen shows.
  await expect(page.locator('#campaign-select-screen')).toBeHidden();
  await expect(page.locator('#boot-screen')).toBeVisible();
});

// Deep links (`/?c=…&t=…`) must boot from the precached shell when offline: the
// service worker matches navigations to the app path with ignoreSearch. Uses its
// own context so the real service worker can install (the shared beforeEach
// aborts sw.js only at page level, which does not reach worker script fetches).
test('offline deep-link navigation is served from the cached shell', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await context.route(/fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net/, (route) => route.abort());
  await page.goto('/index.html');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
    }
  });

  await context.setOffline(true);
  await page.goto('/?c=camp-1&t=term-1');
  await expect(page.locator('#campaign-select-screen')).toBeAttached();
  await expect(page.locator('body')).not.toContainText('ARCHIVIO NON DISPONIBILE OFFLINE');
  await context.close();
});
