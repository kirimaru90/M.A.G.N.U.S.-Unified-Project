import { environment } from '../../../environments/environment';

/** What the QR helpers need from a terminal: list rows and detail content both provide it. */
export interface QrTerminal {
  id: string;
  title: string;
  isPublic: boolean;
  hiddenId?: string;
}

export const QR_DISABLED_HINT = 'Imposta un ID nascosto per generare il QR';

/**
 * The terminal emulator's origin. `environment.terminalOrigin` overrides it; otherwise
 * a leading `cms.` label of this host becomes `terminal.` (cms.example.com →
 * terminal.example.com). A host without that label falls back to this origin.
 */
export function resolveTerminalOrigin(
  loc: Pick<Location, 'protocol' | 'host' | 'origin'> = globalThis.location,
  override: string = environment.terminalOrigin,
): string {
  if (override) return override.replace(/\/+$/, '');
  if (/^cms\./i.test(loc.host)) return `${loc.protocol}//${loc.host.replace(/^cms\./i, 'terminal.')}`;
  return loc.origin;
}

/** A private terminal needs a hidden id to be reachable by URL; a public one never does. */
export function canHaveQr(t: Pick<QrTerminal, 'isPublic' | 'hiddenId'>): boolean {
  return t.isPublic || !!t.hiddenId?.trim();
}

/**
 * The deep link a QR encodes: `?c&t` for a public terminal, `?c&h` for a private one
 * with a hidden id, null otherwise. `meta.shareable` is deliberately ignored: the GM decides.
 */
export function qrTargetUrl(campaignId: string, t: QrTerminal, origin = resolveTerminalOrigin()): string | null {
  if (!canHaveQr(t)) return null;
  const params = new URLSearchParams({ c: campaignId });
  if (t.isPublic) params.set('t', t.id);
  else params.set('h', t.hiddenId!.trim());
  return `${origin}/?${params.toString()}`;
}

/** File-name slug of a title: "Registro del Sovrintendente" → "registro-del-sovrintendente". */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'terminale';
}
