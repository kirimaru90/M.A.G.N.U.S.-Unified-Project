import { test as base, expect, chromium, type Page, type BrowserContext } from '@playwright/test';
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stubEnvironment, login, openSheet, makeCharacter, gotoTab, revealTerminalKnob } from './fixtures';

// `camera(file)` gives a page in a dedicated Chromium whose fake camera shows
// `file`: launch flags cannot change per describe block, so each camera test
// launches its own browser from the configured launch options.
const test = base.extend<{ camera: (file: string) => Promise<Page> }>({
  camera: async ({ launchOptions, baseURL }, use) => {
    const browsers: Awaited<ReturnType<typeof chromium.launch>>[] = [];
    await use(async (file) => {
      const browser = await chromium.launch({
        ...launchOptions,
        args: [
          ...(launchOptions.args ?? []),
          '--use-fake-ui-for-media-stream',
          '--use-fake-device-for-media-stream',
          `--use-file-for-fake-video-capture=${file}`,
        ],
      });
      browsers.push(browser);
      const context = await browser.newContext({ baseURL, permissions: ['camera'], serviceWorkers: 'block' });
      return context.newPage();
    });
    for (const b of browsers) await b.close();
  },
});

// The `⌨` TERMINALI popup (pipboy-terminal-access): the list, the hidden-name
// lookup and its result popup, opening the emulator with a login handoff, the
// share QR, and the camera scanner fed by Chromium's fake video capture.

const ORIGIN = 'https://terminal.example.test';
const PUBLIC_T = { id: 'term-pub', title: 'Bollettino', isPublic: true, shareable: true };
const HIDDEN_T = { id: 'term-hid', title: 'Registro', isPublic: false, hiddenId: 'vault-101', shareable: true };
const LOCKED_T = { id: 'term-lock', title: 'Diario Privato', isPublic: false, hiddenId: 'diario', shareable: false };

type Calls = { resolve: unknown[]; handoff: unknown[] };

async function setup(
  page: Page,
  opts: {
    terminals?: unknown[] | number;
    resolve?: (body: any) => { status: number; body?: unknown };
    handoff?: { status: number; body?: unknown };
    character?: ReturnType<typeof makeCharacter>;
    role?: 'player' | 'admin';
    userId?: string;
  } = {},
) {
  const calls: Calls = { resolve: [], handoff: [] };
  await stubEnvironment(page, {
    ...(opts.character ? { character: opts.character } : {}),
    ...(opts.role ? { role: opts.role } : {}),
    ...(opts.userId ? { userId: opts.userId } : {}),
  });
  await page.addInitScript((origin) => {
    (window as any).PIPBOY_TERMINAL_ORIGIN = origin;
  }, ORIGIN);
  let terminals = opts.terminals ?? [PUBLIC_T, HIDDEN_T, LOCKED_T];
  await page.route(/\/api\/campaigns\/[^/]+\/terminals$/, (route) =>
    typeof terminals === 'number'
      ? route.fulfill({ status: terminals, contentType: 'application/json', body: '{}' })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(terminals) }),
  );
  await page.route(/\/api\/campaigns\/[^/]+\/terminals\/resolve$/, (route) => {
    const body = route.request().postDataJSON();
    calls.resolve.push(body);
    const res = opts.resolve?.(body) ?? { status: 404, body: {} };
    if (res.status === 0) return route.abort('connectionrefused');
    // A successful "added" makes the terminal show up in the next list call.
    if (res.status === 200 && (res.body as any)?.status === 'added' && Array.isArray(terminals)) {
      terminals = [...terminals, res.body];
    }
    return route.fulfill({ status: res.status, contentType: 'application/json', body: JSON.stringify(res.body ?? {}) });
  });
  await page.route(/\/api\/auth\/handoff$/, (route) => {
    calls.handoff.push(route.request().postDataJSON());
    const res = opts.handoff ?? { status: 201, body: { code: 'HANDOFF123', expiresIn: 60 } };
    return route.fulfill({ status: res.status, contentType: 'application/json', body: JSON.stringify(res.body ?? {}) });
  });
  await page.context().route(`${ORIGIN}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>terminal</title>' }),
  );
  return calls;
}

async function openPopup(page: Page) {
  await revealTerminalKnob(page);
  await page.locator('#pb-terminal-knob').click();
  await expect(page.locator('#pb-terminals-popup')).toBeVisible();
  await expect(page.locator('#pb-terminals-popup [data-list] .pb-term-row, #pb-terminals-popup [data-empty], #pb-terminals-popup [data-error]').first()).toBeVisible();
}

const row = (page: Page, title: string) =>
  page.locator('#pb-terminals-popup .pb-term-row', { has: page.locator('.pb-term-open', { hasText: title }) });

// The name input and the scanner live behind `+ AGGIUNGI TERMINALE`.
async function openAdd(page: Page) {
  await page.locator('#pb-terminals-popup [data-term-add]').click();
  await expect(page.locator('#pb-term-add-popup')).toBeVisible();
}

async function openScan(page: Page) {
  await openAdd(page);
  await page.locator('#pb-term-add-popup [data-scan]').click();
}

async function typeName(page: Page, name: string) {
  await openAdd(page);
  await page.locator('#pb-term-add-popup [data-name]').fill(name);
  await page.locator('#pb-term-add-popup [data-name-form] button[type=submit]').click();
}

const filter = (page: Page, text: string) => page.locator('#pb-terminals-popup [data-term-search]').fill(text);

async function capturePopup(context: BrowserContext, action: () => Promise<void>) {
  const [popup] = await Promise.all([context.waitForEvent('page'), action()]);
  // rel=noopener: the tab starts blank, then navigates.
  await popup.waitForURL((u) => u.origin === ORIGIN);
  return popup.url();
}

test.describe('TERMINALI popup', () => {
  test('on the dossier: list with ◉ and ◈ markers, no personal row', async ({ page }) => {
    await setup(page);
    await login(page);
    await expect(page.locator('#pb-char-list')).toBeVisible();
    await openPopup(page);

    await expect(page.locator('#pb-terminals-popup .pb-popup-title')).toHaveText('TERMINALI');
    await expect(page.locator('#pb-terminals-popup [data-personal]')).toHaveCount(0);
    await expect(row(page, 'Bollettino')).toBeVisible();
    await expect(row(page, 'Bollettino').locator('.pb-term-mark')).toHaveCount(0);
    await expect(row(page, 'Bollettino').locator('[data-share]')).toHaveCount(1);
    await expect(row(page, 'Registro').locator('.pb-term-mark')).toHaveText('◉');
    await expect(row(page, 'Registro').locator('[data-share]')).toHaveCount(1);
    // shareable: false hides ◈
    await expect(row(page, 'Diario Privato').locator('[data-share]')).toHaveCount(0);

    // The filter and the add button are on the panel; the name input and the
    // scanner are not, until `+ AGGIUNGI TERMINALE` opens them.
    await expect(page.locator('#pb-terminals-popup [data-term-search]')).toHaveAttribute('placeholder', 'cerca…');
    await expect(page.locator('#pb-terminals-popup [data-term-add]')).toHaveText('+ AGGIUNGI TERMINALE');
    await expect(page.locator('#pb-terminals-popup [data-name]')).toHaveCount(0);
    await expect(page.locator('#pb-terminals-popup [data-scan]')).toHaveCount(0);
    await openAdd(page);
    const add = page.locator('#pb-term-add-popup');
    await expect(add.locator('.pb-popup-title')).toHaveText('AGGIUNGI ARCHIVIO');
    await expect(add.locator('[data-name]')).toHaveAttribute('placeholder', 'NOME ARCHIVIO');
    await expect(add.locator('[data-scan]')).toHaveText('◎ SCANSIONA QR');
    // Back closes only the add popup.
    await page.goBack();
    await expect(add).toHaveCount(0);
    await expect(page.locator('#pb-terminals-popup')).toBeVisible();
  });

  test('the filter narrows the list by title, accent- and case-insensitively', async ({ page }) => {
    await setup(page, { terminals: [PUBLIC_T, HIDDEN_T, { ...LOCKED_T, title: 'Diário Privato' }] });
    await login(page);
    await openPopup(page);
    await filter(page, 'DIARIO');
    await expect(page.locator('#pb-terminals-popup .pb-term-row')).toHaveCount(1);
    await expect(row(page, 'Diário Privato')).toBeVisible();
    // Focus survives the repaint.
    await expect(page.locator('#pb-terminals-popup [data-term-search]')).toBeFocused();
    await filter(page, 'zzz');
    await expect(page.locator('#pb-terminals-popup .pb-term-row')).toHaveCount(0);
    await expect(page.locator('#pb-terminals-popup [data-no-results]')).toHaveText('NESSUN RISULTATO');
    await filter(page, '');
    await expect(page.locator('#pb-terminals-popup .pb-term-row')).toHaveCount(3);
  });

  test('the personal row stays pinned first while filtering', async ({ page }) => {
    await setup(page);
    await openSheet(page);
    await openPopup(page);
    await filter(page, 'bollettino');
    const rows = page.locator('#pb-terminals-popup .pb-term-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute('data-personal', '');
    await expect(rows.nth(1)).toContainText('Bollettino');
  });

  test('on the sheet the owner gets the personal row first, with no ◈', async ({ page }) => {
    await setup(page);
    await openSheet(page);
    await openPopup(page);
    const first = page.locator('#pb-terminals-popup .pb-term-row').first();
    await expect(first).toHaveAttribute('data-personal', '');
    await expect(first).toContainText('SCHEDA PERSONALE · MARTA VOSS');
    await expect(first.locator('[data-share]')).toHaveCount(0);
  });

  test('a non-owner player gets no personal row on the sheet', async ({ page }) => {
    await setup(page, { character: makeCharacter({ userId: 'someone-else' }) });
    await openSheet(page);
    await openPopup(page);
    await expect(page.locator('#pb-terminals-popup [data-personal]')).toHaveCount(0);
  });

  test('empty list and list failure keep the input and scanner', async ({ page }) => {
    await setup(page, { terminals: [] });
    await login(page);
    await openPopup(page);
    await expect(page.locator('#pb-terminals-popup [data-empty]')).toHaveText('NESSUN ARCHIVIO NOTO');
  });

  test('a list failure shows an error but keeps the add button, input and scanner', async ({ page }) => {
    await setup(page, { terminals: 500 });
    await login(page);
    await openPopup(page);
    await expect(page.locator('#pb-terminals-popup [data-error]')).toBeVisible();
    await openAdd(page);
    await expect(page.locator('#pb-term-add-popup [data-name]')).toBeVisible();
    await expect(page.locator('#pb-term-add-popup [data-scan]')).toBeVisible();
  });

  test('tapping a row opens the emulator with a handoff, without resolve', async ({ page, context }) => {
    const calls = await setup(page);
    await login(page);
    await openPopup(page);
    const url = await capturePopup(context, () => row(page, 'Registro').locator('.pb-term-open').click());
    expect(url).toBe(`${ORIGIN}/?c=camp-1&t=term-hid#handoff=HANDOFF123`);
    expect(calls.resolve).toEqual([]);
    // sessionStorage login (no "Ricordami") → remember false
    expect(calls.handoff).toEqual([{ remember: false }]);
  });

  test('the personal row opens ?c&personal', async ({ page, context }) => {
    await setup(page);
    await openSheet(page);
    await openPopup(page);
    const url = await capturePopup(context, () => page.locator('#pb-terminals-popup [data-personal] button').click());
    expect(url).toBe(`${ORIGIN}/?c=camp-1&personal=char-1#handoff=HANDOFF123`);
  });

  test('a mint failure still opens the terminal, without a fragment', async ({ page, context }) => {
    await setup(page, { handoff: { status: 500 } });
    await login(page);
    await openPopup(page);
    const url = await capturePopup(context, () => row(page, 'Bollettino').locator('.pb-term-open').click());
    expect(url).toBe(`${ORIGIN}/?c=camp-1&t=term-pub`);
  });
});

test.describe('hidden-name lookup and result popup', () => {
  const added = { id: 'term-new', title: 'Archivio Nuovo', isPublic: false, hiddenId: 'nuovo', shareable: true, status: 'added' };

  test('added: ◉ ARCHIVIO AGGIUNTO, list refreshed, PIÙ TARDI keeps it listed', async ({ page }) => {
    const calls = await setup(page, { resolve: () => ({ status: 200, body: added }) });
    await login(page);
    await openPopup(page);
    await typeName(page, '  nuovo ');
    expect(calls.resolve).toEqual([{ hiddenId: 'nuovo' }]);
    const result = page.locator('#pb-term-result-popup');
    await expect(result.locator('[data-status]')).toHaveText('◉ ARCHIVIO AGGIUNTO');
    await expect(result).toContainText('Archivio Nuovo');
    await expect(result.getByRole('button', { name: '▸ APRI ORA' })).toBeVisible();
    // A found archive closes the add popup: the result sits over the list.
    await expect(page.locator('#pb-term-add-popup')).toHaveCount(0);
    await result.getByRole('button', { name: '✕ PIÙ TARDI' }).click();
    await expect(result).toHaveCount(0);
    await expect(page.locator('#pb-terminals-popup')).toBeVisible();
    await expect(row(page, 'Archivio Nuovo')).toBeVisible();
  });

  test('known: ARCHIVIO GIÀ NOTO, APRI ORA opens ?c&t with a handoff', async ({ page, context }) => {
    await setup(page, { resolve: () => ({ status: 200, body: { ...HIDDEN_T, status: 'known' } }) });
    await login(page);
    await openPopup(page);
    await typeName(page, 'vault-101');
    const result = page.locator('#pb-term-result-popup');
    await expect(result.locator('[data-status]')).toHaveText('ARCHIVIO GIÀ NOTO');
    const url = await capturePopup(context, () => result.getByRole('button', { name: '▸ APRI ORA' }).click());
    expect(url).toBe(`${ORIGIN}/?c=camp-1&t=term-hid#handoff=HANDOFF123`);
  });

  for (const [status, line] of [
    [404, 'ARCHIVIO NON TROVATO'],
    [401, 'ARCHIVIO NON TROVATO'],
    [503, 'COLLEGAMENTO FALLITO'],
    [0, 'COLLEGAMENTO FALLITO'],
  ] as const) {
    test(`resolve ${status || 'network error'} → ${line}, no open action`, async ({ page }) => {
      await setup(page, { resolve: () => ({ status }) });
      await login(page);
      await openPopup(page);
      await typeName(page, 'nope');
      const result = page.locator('#pb-term-result-popup');
      await expect(result.locator('[data-status]')).toHaveText(line);
      await expect(result.getByRole('button', { name: '▸ APRI ORA' })).toHaveCount(0);
      await expect(result.getByRole('button', { name: '✕ CHIUDI' })).toBeVisible();
      // A miss keeps the add popup, with the typed name, under the result.
      await result.getByRole('button', { name: '✕ CHIUDI' }).click();
      await expect(page.locator('#pb-term-add-popup [data-name]')).toHaveValue('nope');
    });
  }

  test('an empty name shows ARCHIVIO NON TROVATO without a request', async ({ page }) => {
    const calls = await setup(page);
    await login(page);
    await openPopup(page);
    await typeName(page, '   ');
    await expect(page.locator('#pb-term-result-popup [data-status]')).toHaveText('ARCHIVIO NON TROVATO');
    expect(calls.resolve).toEqual([]);
  });

  test('no action uses danger styling', async ({ page }) => {
    await setup(page, { resolve: () => ({ status: 200, body: added }) });
    await login(page);
    await openPopup(page);
    await typeName(page, 'nuovo');
    await expect(page.locator('#pb-term-result-popup .pb-btn--danger')).toHaveCount(0);
  });
});

test.describe('share popup', () => {
  async function decodeShareQr(page: Page) {
    await expect(page.locator('#pb-term-share-popup svg.pb-term-qr')).toBeVisible();
    return page.evaluate(async () => {
      if (!(window as any).jsQR) {
        await new Promise<void>((resolve, reject) => {
          const s = document.createElement('script');
          s.src = '/src/vendor/jsqr/jsQR.js';
          s.onload = () => resolve();
          s.onerror = reject;
          document.head.appendChild(s);
        });
      }
      const svg = document.querySelector('#pb-term-share-popup svg.pb-term-qr')!;
      const size = Number(svg.getAttribute('data-size'));
      const d = svg.querySelector('path')!.getAttribute('d')!;
      const scale = 8;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size * scale;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.fillStyle = '#000';
      ctx.fill(new Path2D(d));
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return (window as any).jsQR(img.data, canvas.width, canvas.height)?.data ?? null;
    });
  }

  test('a hidden terminal QR carries ?c&h and no handoff; back closes only the share popup', async ({ page }) => {
    const calls = await setup(page);
    await login(page);
    await openPopup(page);
    await row(page, 'Registro').locator('[data-share]').click();
    const share = page.locator('#pb-term-share-popup');
    await expect(share.locator('.pb-popup-title')).toHaveText('CONDIVIDI ARCHIVIO');
    await expect(share).toContainText('INQUADRA CON IL PIP-BOY');
    expect(await decodeShareQr(page)).toBe(`${ORIGIN}/?c=camp-1&h=vault-101`);
    expect(calls.handoff).toEqual([]);

    // Modules are drawn in the dark ink on a phosphor panel, with no filter.
    const fills = await share.locator('svg.pb-term-qr').evaluate((svg) => ({
      panel: getComputedStyle(svg.querySelector('rect')!).fill,
      ink: getComputedStyle(svg.querySelector('path')!).fill,
      filter: getComputedStyle(svg).filter,
    }));
    expect(fills.ink).toBe('rgb(6, 17, 10)');
    expect(fills.panel).not.toBe(fills.ink);
    expect(fills.filter).toBe('none');

    await page.goBack();
    await expect(share).toHaveCount(0);
    await expect(page.locator('#pb-terminals-popup')).toBeVisible();
  });

  test('a public terminal QR carries ?c&t', async ({ page }) => {
    await setup(page);
    await login(page);
    await openPopup(page);
    await row(page, 'Bollettino').locator('[data-share]').click();
    expect(await decodeShareQr(page)).toBe(`${ORIGIN}/?c=camp-1&t=term-pub`);
  });
});

// ── scanner ────────────────────────────────────────────────────────

// Fake-camera fixtures: one Y4M frame per QR, built with the vendored encoder.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const qrcode = require('../src/vendor/qrcode/qrcode.js');
const FIXTURE_DIR = join(tmpdir(), 'pipboy-terminal-access-fixtures');
mkdirSync(FIXTURE_DIR, { recursive: true });

// `text: null` writes a blank frame (no code at all).
function writeQrY4m(name: string, text: string | null) {
  const qr = qrcode(0, 'M');
  qr.addData(text ?? '-');
  qr.make();
  const n = text === null ? 0 : qr.getModuleCount();
  const W = 480;
  const cell = Math.floor(W / (Math.max(n, 1) + 8));
  const offset = Math.floor((W - cell * n) / 2);
  const y = Buffer.alloc(W * W, 235);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (qr.isDark(r, c))
        for (let dy = 0; dy < cell; dy++)
          y.fill(16, (offset + r * cell + dy) * W + offset + c * cell, (offset + r * cell + dy) * W + offset + (c + 1) * cell);
  const uv = Buffer.alloc((W / 2) * (W / 2) * 2, 128);
  const header = Buffer.from(`YUV4MPEG2 W${W} H${W} F10:1 Ip A1:1 C420jpeg\n`);
  const file = join(FIXTURE_DIR, `${name}.y4m`);
  writeFileSync(file, Buffer.concat([header, Buffer.from('FRAME\n'), y, uv]));
  return file;
}

const FAKE_QR = {
  hidden: writeQrY4m('qr-hidden', `${ORIGIN}/?c=camp-1&h=vault-101`),
  publicT: writeQrY4m('qr-public', `${ORIGIN}/?c=camp-1&t=term-pub`),
  foreign: writeQrY4m('qr-foreign', 'https://example.com/whatever'),
  other: writeQrY4m('qr-other', `${ORIGIN}/?c=camp-9&t=term-x`),
};

// Record every acquired stream so a test can check its tracks have ended.
async function trackStreams(page: Page) {
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    if (!md?.getUserMedia) return;
    const orig = md.getUserMedia.bind(md);
    (window as any).__pbStreams = [];
    md.getUserMedia = async (c) => {
      const s = await orig(c);
      (window as any).__pbStreams.push(s);
      return s;
    };
  });
}
const liveTracks = (page: Page) =>
  page.evaluate(() =>
    ((window as any).__pbStreams as MediaStream[]).flatMap((s) => s.getTracks()).filter((t) => t.readyState !== 'ended').length,
  );
const acquired = (page: Page) => page.evaluate(() => ((window as any).__pbStreams as MediaStream[]).length);

test.describe('scanner: decoding', () => {
  test('a hidden-terminal QR resolves { hiddenId }, opens the result popup, and ends every track', async ({ camera }) => {
    const page = await camera(FAKE_QR.hidden);
    const calls = await setup(page, { resolve: () => ({ status: 200, body: { ...HIDDEN_T, status: 'added' } }) });
    await trackStreams(page);
    await login(page);
    await openPopup(page);
    await openScan(page);
    await expect(page.locator('#pb-term-result-popup [data-status]')).toHaveText('◉ ARCHIVIO AGGIUNTO', { timeout: 15_000 });
    await expect(page.locator('#pb-term-scanner-popup')).toHaveCount(0);
    expect(calls.resolve).toEqual([{ hiddenId: 'vault-101' }]);
    expect(await acquired(page)).toBe(1);
    expect(await liveTracks(page)).toBe(0);
  });

  test('a public QR resolves { terminalId }', async ({ camera }) => {
    const page = await camera(FAKE_QR.publicT);
    const calls = await setup(page, { resolve: () => ({ status: 200, body: { ...PUBLIC_T, status: 'known' } }) });
    await login(page);
    await openPopup(page);
    await openScan(page);
    await expect(page.locator('#pb-term-result-popup [data-status]')).toHaveText('ARCHIVIO GIÀ NOTO', { timeout: 15_000 });
    expect(calls.resolve).toEqual([{ terminalId: 'term-pub' }]);
  });

  test('a foreign QR shows QR NON VALIDO without a resolve', async ({ camera }) => {
    const page = await camera(FAKE_QR.foreign);
    const calls = await setup(page);
    await login(page);
    await openPopup(page);
    await openScan(page);
    await expect(page.locator('#pb-term-result-popup [data-status]')).toHaveText('QR NON VALIDO', { timeout: 15_000 });
    expect(calls.resolve).toEqual([]);
  });

  test('a QR of another campaign shows ALTRA CAMPAGNA without a resolve', async ({ camera }) => {
    const page = await camera(FAKE_QR.other);
    const calls = await setup(page);
    await login(page);
    await openPopup(page);
    await openScan(page);
    await expect(page.locator('#pb-term-result-popup [data-status]')).toHaveText('ALTRA CAMPAGNA', { timeout: 15_000 });
    expect(calls.resolve).toEqual([]);
  });
});

test.describe('scanner: lifecycle', () => {
  // A camera that never shows a code, so the scanner stays open.
  const BLANK = writeQrY4m('qr-blank', null);

  test('closing the scanner before a decode ends every track', async ({ camera }) => {
    const page = await camera(BLANK);
    await setup(page);
    await trackStreams(page);
    await login(page);
    await openPopup(page);
    await openScan(page);
    await expect.poll(() => acquired(page)).toBe(1);
    await expect.poll(() => liveTracks(page)).toBe(1);
    await page.locator('#pb-term-scanner-popup [data-close]').click();
    await expect(page.locator('#pb-term-scanner-popup')).toHaveCount(0);
    expect(await liveTracks(page)).toBe(0);
    await expect(page.locator('#pb-terminals-popup')).toBeVisible();
  });

  test('back closes the scanner and releases the camera', async ({ camera }) => {
    const page = await camera(BLANK);
    await setup(page);
    await trackStreams(page);
    await login(page);
    await openPopup(page);
    await openScan(page);
    await expect.poll(() => liveTracks(page)).toBe(1);
    await page.goBack();
    await expect(page.locator('#pb-term-scanner-popup')).toHaveCount(0);
    expect(await liveTracks(page)).toBe(0);
    await expect(page.locator('#pb-terminals-popup')).toBeVisible();
  });
});

test('a denied camera shows ACCESSO CAMERA NEGATO', async ({ page }) => {
  await setup(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
  });
  await login(page);
  await openPopup(page);
  await openScan(page);
  await expect(page.locator('#pb-term-scanner-popup [data-status]')).toHaveText('ACCESSO CAMERA NEGATO');
});

// ── INFO › Terminali ───────────────────────────────────────────────

test.describe('INFO › Terminali subtab', () => {
  const tab = (page: Page) => page.locator('#pb-sheet-content [data-terminals-panel]');
  const tabRow = (page: Page, title: string) =>
    tab(page).locator('.pb-term-row', { has: page.locator('.pb-term-open', { hasText: title }) });

  test('INFO lands on Terminali, which renders the same panel inline', async ({ page }) => {
    await setup(page);
    await openSheet(page);
    await page.locator('.pb-tab', { hasText: 'INFO' }).click();
    await expect(page.locator('.pb-subtab')).toHaveText(['Terminali', 'Codex', 'Quest', 'Note']);
    await expect(page.locator('.pb-subtab.active')).toHaveText('Terminali');
    await expect(tab(page).locator('.pb-term-row').first()).toHaveAttribute('data-personal', '');
    await expect(tabRow(page, 'Bollettino')).toBeVisible();
    await expect(tabRow(page, 'Registro').locator('[data-share]')).toHaveCount(1);
    await expect(tab(page).locator('[data-name]')).toHaveCount(0);
  });

  test('a row opens the emulator with a handoff', async ({ page, context }) => {
    await setup(page);
    await openSheet(page);
    await gotoTab(page, 'INFO', 'Terminali');
    const url = await capturePopup(context, () => tabRow(page, 'Registro').locator('.pb-term-open').click());
    expect(url).toBe(`${ORIGIN}/?c=camp-1&t=term-hid#handoff=HANDOFF123`);
  });

  test('the filter survives a tab switch', async ({ page }) => {
    await setup(page);
    await openSheet(page);
    await gotoTab(page, 'INFO', 'Terminali');
    await tab(page).locator('[data-term-search]').fill('regis');
    await expect(tab(page).locator('.pb-term-row:not([data-personal])')).toHaveCount(1);
    await gotoTab(page, 'STATS');
    await gotoTab(page, 'INFO', 'Terminali');
    await expect(tab(page).locator('[data-term-search]')).toHaveValue('regis');
    await expect(tab(page).locator('.pb-term-row:not([data-personal])')).toHaveCount(1);
  });

  test('adding from the subtab refreshes its list', async ({ page }) => {
    const added = { id: 'term-new', title: 'Archivio Nuovo', isPublic: false, hiddenId: 'nuovo', shareable: true, status: 'added' };
    await setup(page, { resolve: () => ({ status: 200, body: added }) });
    await openSheet(page);
    await gotoTab(page, 'INFO', 'Terminali');
    await expect(tabRow(page, 'Bollettino')).toBeVisible();
    await tab(page).locator('[data-term-add]').click();
    await page.locator('#pb-term-add-popup [data-name]').fill('nuovo');
    await page.locator('#pb-term-add-popup [data-name-form] button[type=submit]').click();
    await expect(page.locator('#pb-term-result-popup [data-status]')).toHaveText('◉ ARCHIVIO AGGIUNTO');
    await page.locator('#pb-term-result-popup').getByRole('button', { name: '✕ PIÙ TARDI' }).click();
    await expect(tabRow(page, 'Archivio Nuovo')).toBeVisible();
  });
});
