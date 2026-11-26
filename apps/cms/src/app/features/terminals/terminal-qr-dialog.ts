import {
  ChangeDetectionStrategy,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  inject,
  signal,
} from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { Dialog } from 'primeng/dialog';
import QRCode from 'qrcode';
import { qrTargetUrl, slugify, type QrTerminal } from '../../core/terminal/terminal-qr';

// Black on white, error correction M, 4-module quiet zone: what printed props need.
const QR_OPTIONS = { errorCorrectionLevel: 'M', margin: 4, color: { dark: '#000000', light: '#ffffff' } } as const;
export const PNG_WIDTH = 1024;

@Component({
  selector: 'app-terminal-qr-dialog',
  standalone: true,
  imports: [Dialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p-dialog
      [visible]="visible"
      (visibleChange)="closed.emit()"
      header="Codice QR"
      [modal]="true"
      [style]="{ width: '420px' }"
      [draggable]="false"
      [resizable]="false"
    >
      @if (terminal; as t) {
        <div class="qr-dialog">
          <div class="qr-title">{{ t.title }}</div>
          <div class="qr-preview" data-testid="qr-preview" [innerHTML]="svgHtml()"></div>
          <code class="qr-url" data-testid="qr-url">{{ url() }}</code>
          <div class="qr-actions">
            <button type="button" class="bo-btn ghost" [disabled]="!svg()" (click)="downloadSvg()">Scarica SVG</button>
            <button type="button" class="bo-btn ghost" [disabled]="!url()" (click)="downloadPng()">Scarica PNG</button>
            <button type="button" class="bo-btn primary" [disabled]="!svg()" (click)="print()">Stampa</button>
          </div>
        </div>
      }
    </p-dialog>
  `,
  styles: [`
    .qr-dialog { display: flex; flex-direction: column; gap: 12px; align-items: center; }
    .qr-title { font-weight: 600; text-align: center; }
    .qr-preview { width: 240px; height: 240px; background: #fff; }
    .qr-preview :where(svg) { width: 100%; height: 100%; display: block; }
    .qr-url { font-size: 12px; word-break: break-all; text-align: center; color: var(--bo-text-faint); }
    .qr-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
  `],
})
export class TerminalQrDialogComponent implements OnChanges {
  private readonly sanitizer = inject(DomSanitizer);

  @Input() visible = false;
  @Input() campaignId = '';
  @Input() terminal: QrTerminal | null = null;
  @Output() closed = new EventEmitter<void>();

  protected readonly url = signal<string | null>(null);
  /** The generated SVG markup (library output, not user input). */
  readonly svg = signal<string | null>(null);
  protected readonly svgHtml = signal<SafeHtml | null>(null);

  ngOnChanges(): void {
    const url = this.terminal && this.campaignId ? qrTargetUrl(this.campaignId, this.terminal) : null;
    this.url.set(url);
    this.svg.set(null);
    this.svgHtml.set(null);
    if (!url || !this.visible) return;
    void QRCode.toString(url, { ...QR_OPTIONS, type: 'svg' }).then((svg) => {
      if (this.url() !== url) return;
      this.svg.set(svg);
      this.svgHtml.set(this.sanitizer.bypassSecurityTrustHtml(svg));
    });
  }

  private fileName(ext: string): string {
    return `${slugify(this.terminal?.title ?? '')}.${ext}`;
  }

  downloadSvg(): void {
    const svg = this.svg();
    if (!svg) return;
    const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    triggerDownload(blobUrl, this.fileName('svg'));
    URL.revokeObjectURL(blobUrl);
  }

  async downloadPng(): Promise<void> {
    const url = this.url();
    if (!url) return;
    const dataUrl = await QRCode.toDataURL(url, { ...QR_OPTIONS, width: PNG_WIDTH });
    triggerDownload(dataUrl, this.fileName('png'));
  }

  /** Prints only the QR, the title and the URL, from a throwaway iframe. */
  print(): void {
    const svg = this.svg();
    const url = this.url();
    if (!svg || !url) return;
    const frame = document.createElement('iframe');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.setAttribute('aria-hidden', 'true');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(this.terminal?.title ?? '')}</title>
      <style>body{font-family:sans-serif;text-align:center;margin:24px}svg{width:70mm;height:70mm}p{word-break:break-all;font-size:11px}</style>
      </head><body><h2>${escapeHtml(this.terminal?.title ?? '')}</h2>${svg}<p>${escapeHtml(url)}</p></body></html>`);
    doc.close();
    const win = frame.contentWindow!;
    const cleanup = () => setTimeout(() => frame.remove(), 0);
    win.addEventListener('afterprint', cleanup, { once: true });
    win.focus();
    win.print();
  }
}

function triggerDownload(href: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
