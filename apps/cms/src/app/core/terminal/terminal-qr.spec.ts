import { describe, it, expect } from 'vitest';
import { canHaveQr, qrTargetUrl, resolveTerminalOrigin, slugify } from './terminal-qr';

const ORIGIN = 'https://terminal.example.test';

describe('terminal-qr helpers', () => {
  it('derives the terminal origin from a cms. host, or honours an override', () => {
    const loc = { protocol: 'https:', host: 'cms.magnus.example', origin: 'https://cms.magnus.example' };
    expect(resolveTerminalOrigin(loc, '')).toBe('https://terminal.magnus.example');
    expect(resolveTerminalOrigin(loc, 'http://localhost:5173/')).toBe('http://localhost:5173');
    const local = { protocol: 'http:', host: 'localhost:4200', origin: 'http://localhost:4200' };
    expect(resolveTerminalOrigin(local, '')).toBe('http://localhost:4200');
  });

  it('composes ?c&t for a public terminal and ?c&h for a hidden one', () => {
    expect(qrTargetUrl('C', { id: 'P', title: 'x', isPublic: true }, ORIGIN)).toBe(`${ORIGIN}/?c=C&t=P`);
    expect(qrTargetUrl('C', { id: 'T', title: 'x', isPublic: false, hiddenId: 'vault-101' }, ORIGIN)).toBe(
      `${ORIGIN}/?c=C&h=vault-101`,
    );
  });

  it('refuses a private terminal without a hidden id', () => {
    expect(canHaveQr({ isPublic: false })).toBe(false);
    expect(canHaveQr({ isPublic: false, hiddenId: '  ' })).toBe(false);
    expect(qrTargetUrl('C', { id: 'T', title: 'x', isPublic: false }, ORIGIN)).toBeNull();
  });

  it('slugifies titles for file names', () => {
    expect(slugify('Registro del Sovrintendente')).toBe('registro-del-sovrintendente');
    expect(slugify("L'Archivio Più Segreto!")).toBe('l-archivio-piu-segreto');
    expect(slugify('***')).toBe('terminale');
  });
});
