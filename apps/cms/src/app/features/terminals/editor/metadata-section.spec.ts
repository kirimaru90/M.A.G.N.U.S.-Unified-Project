import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach } from 'vitest';
import { MetadataSectionComponent } from './metadata-section';
import { toForm, toContent } from './terminal-form';
import type { TerminalContent } from '../../../domain/terminal-schema';

function mount(meta: TerminalContent['meta']) {
  const form = toForm(
    { meta, state: { local: {}, global: {} }, login: { users: [] }, nodes: { start: { text: 'x' } } } as TerminalContent,
    [],
  );
  const fixture = TestBed.createComponent(MetadataSectionComponent);
  fixture.componentRef.setInput('metaGroup', form.get('meta'));
  fixture.detectChanges();
  return { fixture, form, el: fixture.nativeElement as HTMLElement };
}

describe('MetadataSectionComponent — Condivisibile', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [MetadataSectionComponent] }));

  it('renders the checkbox checked by default, with its hint', () => {
    const { el } = mount({ title: 'T', public: false });
    const box = el.querySelector<HTMLInputElement>('#meta-shareable')!;
    expect(box.checked).toBe(true);
    expect(el.querySelector('label[for="meta-shareable"]')?.textContent).toContain('Condivisibile');
    expect(el.textContent).toContain('Se disattivato, i giocatori non possono condividerlo via QR dal Pip-Boy');
  });

  it('unchecking round-trips meta.shareable: false', () => {
    const { el, form, fixture } = mount({ title: 'T', public: false });
    const box = el.querySelector<HTMLInputElement>('#meta-shareable')!;
    box.click();
    fixture.detectChanges();
    const content = toContent(form.getRawValue()) as { meta: Record<string, unknown> };
    expect(content.meta['shareable']).toBe(false);
  });

  it('a loaded false renders unchecked', () => {
    const { el } = mount({ title: 'T', public: false, shareable: false });
    expect(el.querySelector<HTMLInputElement>('#meta-shareable')!.checked).toBe(false);
  });
});
