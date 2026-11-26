import { test, expect } from '@playwright/test';
import { stubEnvironment } from './fixtures';

test('manifest is linked and parses as a valid web app manifest', async ({ page }) => {
  await stubEnvironment(page);
  await page.goto('/index.html');

  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifestHref).toBe('manifest.webmanifest');

  const manifest = await page.evaluate(async (href) => {
    const res = await fetch(href);
    return res.json();
  }, manifestHref!);

  expect(manifest.name).toBe('M.A.G.N.U.S. Pip-Boy');
  expect(manifest.start_url).toBe('./');
  expect(manifest.display).toBe('standalone');
  expect(manifest.display_override).toEqual(['fullscreen', 'standalone']);
  // Declared explicitly rather than omitted: a manifest lock is install-time and
  // static, and would override the runtime ORIENTAMENTO lock (pipboy-settings).
  expect(manifest.orientation).toBe('any');
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
  expect(sizes).toContain('192x192');
  expect(sizes).toContain('512x512');
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
});

// The global config blocks service workers by default (see playwright.config.ts)
// so an SW installed here can't silently intercept fetches in later, unrelated
// test runs. This is the one spec that needs the real thing, so it opts back in.
test.describe(() => {
  test.use({ serviceWorkers: 'allow' });

  test('service worker registers with scope ./', async ({ page }) => {
    await stubEnvironment(page, { allowServiceWorker: true });
    await page.goto('/index.html');

    const registration = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return { scope: reg.scope };
    });

    expect(new URL(registration.scope).pathname.endsWith('/')).toBe(true);

    // Clean up so this SW doesn't outlive the test and interfere with others.
    await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    });
  });

  // The self-heal contract the deploy-cache-busting change relies on: on
  // activation the SW deletes every cache whose name != CACHE_VERSION, leaving
  // only the current version's shell cache. Here CACHE_VERSION is the unstamped
  // source placeholder ('pipboy-__BUILD_ID__'); the served bytes stay stable, so
  // the assertion is on the cache-name shape and the purge, not a concrete SHA.
  test('activation caches the shell under a single pipboy-* cache and purges stale ones', async ({ page }) => {
    // Seed a stale, differently-named shell cache before the app registers the
    // SW, so activation's cleanup has a prior version to delete.
    await page.addInitScript(() => {
      caches.open('pipboy-stale-v0').then((c) => c.put('/__stale__', new Response('old')));
    });

    await stubEnvironment(page, { allowServiceWorker: true });
    await page.goto('/index.html');
    await page.evaluate(() => navigator.serviceWorker.ready);

    // Wait for the activate cleanup (install -> addAll -> activate purge) to run.
    const keys = await page.evaluate(async () => {
      const deadline = Date.now() + 5000;
      let names = await caches.keys();
      while (names.includes('pipboy-stale-v0') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
        names = await caches.keys();
      }
      return names;
    });

    // The stale cache did not survive activation.
    expect(keys).not.toContain('pipboy-stale-v0');
    // Exactly one shell cache remains, and its name carries the version segment.
    const shellCaches = keys.filter((k) => k.startsWith('pipboy-'));
    expect(shellCaches).toHaveLength(1);
    expect(shellCaches[0]).toMatch(/^pipboy-.+/);

    // Clean up so this SW / its caches don't leak into later specs.
    await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
      const names = await caches.keys();
      await Promise.all(names.map((n) => caches.delete(n)));
    });
  });

  // The TERMINALI popup loads jsQR and the QR encoder lazily, so they are only
  // offline if the install precached them alongside the terminal-access modules.
  test('the shell cache holds the vendored QR libraries and the terminal-access modules', async ({ page }) => {
    await stubEnvironment(page, { allowServiceWorker: true });
    await page.goto('/index.html');
    await page.evaluate(() => navigator.serviceWorker.ready);

    const cached = await page.evaluate(async () => {
      const name = (await caches.keys()).find((k) => k.startsWith('pipboy-') && !k.startsWith('pipboy-tiles'));
      const cache = await caches.open(name!);
      const paths = [
        '/src/vendor/jsqr/jsQR.js',
        '/src/vendor/qrcode/qrcode.js',
        '/src/api/terminals.js',
        '/src/engine/terminal-access/popup.js',
        '/src/engine/terminal-access/scanner.js',
        '/src/engine/terminal-access/share-popup.js',
        '/src/engine/terminal-access/result-popup.js',
        '/src/engine/terminal-access/load-script.js',
      ];
      const out: Record<string, boolean> = {};
      for (const p of paths) out[p] = !!(await cache.match(p));
      return out;
    });
    for (const [path, ok] of Object.entries(cached)) expect(ok, `${path} precached`).toBe(true);

    await page.evaluate(async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
      const names = await caches.keys();
      await Promise.all(names.map((n) => caches.delete(n)));
    });
  });

  // The bug this guards against: cache.addAll/cache.add's underlying fetch()
  // calls can be satisfied by the browser's own HTTP cache — a layer separate
  // from Cache Storage — so a freshly-versioned shell cache could silently end
  // up stocked with stale bytes even though CACHE_VERSION correctly changed.
  // sw.js's install handler now wraps every shell URL in
  // `new Request(url, { cache: 'reload' })`, which forces the browser to go to
  // the network. This is exercised against a real HTTP round trip (not
  // Playwright's `route()` interception, which never touches the browser's
  // actual HTTP cache — a version relying on it was verified to give false
  // positives) via static-server.mjs's test-only response-override endpoint:
  // a shell URL is served with a real `Cache-Control: max-age` header, primed
  // into the browser's HTTP cache by the app's own module-graph load, then its
  // content changes server-side before the service worker installs.
  test('install fetch ignores a stale HTTP cache entry for a shell asset', async ({ page, context, baseURL }, testInfo) => {
    const shellPath = '/src/tabs/dice.js';
    // Scope the override to this context so parallel workers loading dice.js
    // keep getting the real file (see static-server.mjs).
    await context.addCookies([
      { name: 'pb-test-scope', value: `${testInfo.workerIndex}-${testInfo.testId}`, url: baseURL! },
    ]);
    const setOverride = (body: string) =>
      page.request.put('/__test-override__', {
        data: { path: shellPath, body, headers: { 'Cache-Control': 'max-age=3600' } },
      });
    const overrideHitCount = async () => {
      const res = await page.request.get(`/__test-override__?path=${encodeURIComponent(shellPath)}`);
      return ((await res.json()) as { count: number }).count;
    };

    await setOverride('export const BUILD = "old";\n');

    try {
      await stubEnvironment(page, { allowServiceWorker: true });
      // main.js statically imports sheet.js, which statically imports
      // dice.js, so loading the page fetches it for real and primes the
      // browser's HTTP cache with the "old" response.
      await page.goto('/index.html');
      expect(await overrideHitCount()).toBe(1);

      // A subsequent deploy changes the file's content...
      await setOverride('export const BUILD = "new";\n');

      // ...and the service worker installs fresh, as it would on first
      // install or after a deploy bumps CACHE_VERSION.
      await page.evaluate(() => navigator.serviceWorker.register('./sw.js'));
      await page.evaluate(() => navigator.serviceWorker.ready);

      const cachedText = await page.evaluate(async () => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const keys = await caches.keys();
          const shellKey = keys.find((k) => k.startsWith('pipboy-') && k !== 'pipboy-tiles-v3');
          if (shellKey) {
            const cache = await caches.open(shellKey);
            const resp = await cache.match('./src/tabs/dice.js');
            if (resp) return resp.text();
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        return null;
      });

      // The versioned cache holds the post-deploy content, not the browser's
      // HTTP-cache-primed pre-deploy content — proving install fetched from
      // the network rather than being silently satisfied by the primed
      // HTTP cache entry.
      expect(cachedText).toBe('export const BUILD = "new";\n');
      // A second real request reached the server for install. A plain
      // default-mode fetch would have been satisfied entirely from the
      // browser's HTTP cache (no second request at all, as demonstrated by
      // page load only producing one hit) — this proves the install-time
      // fetch used `{ cache: 'reload' }` semantics.
      expect(await overrideHitCount()).toBe(2);

      // Clean up so this SW / its caches don't leak into later specs.
      await page.evaluate(async () => {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
        const names = await caches.keys();
        await Promise.all(names.map((n) => caches.delete(n)));
      });
    } finally {
      await page.request.delete(`/__test-override__?path=${encodeURIComponent(shellPath)}`);
    }
  });
});
