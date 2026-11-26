import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TerminalQrDialogComponent, PNG_WIDTH } from './terminal-qr-dialog';
import type { QrTerminal } from '../../core/terminal/terminal-qr';

const HIDDEN: QrTerminal = { id: 't1', title: 'Registro del Sovrintendente', isPublic: false, hiddenId: 'vault-101' };
const PUBLIC: QrTerminal = { id: 'p1', title: 'Bollettino', isPublic: true };

async function open(terminal: QrTerminal) {
  const fixture = TestBed.createComponent(TerminalQrDialogComponent);
  fixture.componentRef.setInput('campaignId', 'C');
  fixture.componentRef.setInput('terminal', terminal);
  fixture.componentRef.setInput('visible', true);
  fixture.detectChanges();
  await vi.waitFor(() => expect(fixture.componentInstance.svg()).toBeTruthy());
  fixture.detectChanges();
  return fixture;
}

describe('TerminalQrDialogComponent', () => {
  let clicks: { href: string; download: string }[];

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TerminalQrDialogComponent] });
    clicks = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push({ href: this.href, download: this.download });
    });
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:qr');
    globalThis.URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('shows the hidden URL (?c&h), the title, and a non-empty SVG', async () => {
    const fixture = await open(HIDDEN);
    const el = document.body;
    const url = el.querySelector('[data-testid="qr-url"]')?.textContent?.trim();
    expect(url).toMatch(/\/\?c=C&h=vault-101$/);
    expect(el.textContent).toContain('Registro del Sovrintendente');
    const svg = el.querySelector('[data-testid="qr-preview"] svg');
    expect(svg).toBeTruthy();
    expect(svg!.querySelectorAll('path').length).toBeGreaterThan(0);
    fixture.destroy();
  });

  it('shows the public URL (?c&t)', async () => {
    const fixture = await open(PUBLIC);
    expect(document.body.querySelector('[data-testid="qr-url"]')?.textContent?.trim()).toMatch(/\/\?c=C&t=p1$/);
    fixture.destroy();
  });

  it('downloads <slug>.svg and a PNG of at least 1024 px as <slug>.png', async () => {
    const fixture = await open(HIDDEN);
    fixture.componentInstance.downloadSvg();
    expect(clicks[0]).toEqual({ href: 'blob:qr', download: 'registro-del-sovrintendente.svg' });

    await fixture.componentInstance.downloadPng();
    expect(clicks[1].download).toBe('registro-del-sovrintendente.png');
    expect(clicks[1].href.startsWith('data:image/png;base64,')).toBe(true);
    // PNG IHDR width: bytes 16..19 of the file.
    const bytes = Uint8Array.from(atob(clicks[1].href.split(',')[1]), (c) => c.charCodeAt(0));
    const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
    expect(width).toBeGreaterThanOrEqual(PNG_WIDTH);
    fixture.destroy();
  });
});
