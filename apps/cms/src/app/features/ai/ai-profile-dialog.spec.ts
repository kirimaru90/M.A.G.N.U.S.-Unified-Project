import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AiProfileDialogComponent, draftError } from './ai-profile-dialog';
import { AiApiService } from '../../core/ai/ai-api.service';
import type { AiProfile } from '../../core/ai/ai.types';
import { makeProfile } from './ai-fixtures';

describe('AiProfileDialogComponent', () => {
  let fixture: ComponentFixture<AiProfileDialogComponent>;
  let createSpy: ReturnType<typeof vi.fn>;
  let updateSpy: ReturnType<typeof vi.fn>;

  const q = <T extends Element = HTMLElement>(sel: string) =>
    document.body.querySelector(`[data-testid="${sel}"]`) as T | null;
  const submit = () => q<HTMLButtonElement>('dialog-submit')!;

  function setValue(sel: string, value: string) {
    const el = q<HTMLInputElement | HTMLSelectElement>(sel)!;
    el.value = value;
    el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input'));
    fixture.detectChanges();
  }

  async function open(profile: AiProfile | null) {
    createSpy = vi.fn().mockReturnValue(of(makeProfile()));
    updateSpy = vi.fn().mockReturnValue(of(makeProfile()));
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [AiProfileDialogComponent],
      providers: [
        { provide: AiApiService, useValue: { createProfile: createSpy, updateProfile: updateSpy } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AiProfileDialogComponent);
    fixture.componentRef.setInput('profile', profile);
    fixture.componentRef.setInput('visible', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const WITH_KEY = makeProfile({ hasApiKey: true, apiKeyLast4: '1234' });

  beforeEach(() => {
    document.body.querySelectorAll('.p-dialog-mask').forEach((el) => el.remove());
  });

  describe('create', () => {
    function fillValid() {
      setValue('profile-name', ' GPU casa ');
      setValue('profile-model', 'gemma');
      setValue('profile-url', 'http://100.64.0.2:8080/v1');
      setValue('profile-context', '16384');
      setValue('profile-output', '1024');
    }

    it('posts the entered fields with defaults, and emits saved', async () => {
      await open(null);
      const saved = vi.fn();
      fixture.componentInstance.saved.subscribe(saved);
      fillValid();
      submit().click();
      expect(createSpy).toHaveBeenCalledWith({
        name: 'GPU casa',
        type: 'openai-compat',
        model: 'gemma',
        baseUrl: 'http://100.64.0.2:8080/v1',
        contextTokens: 16384,
        maxOutputTokens: 1024,
        maxConcurrent: 1,
        maxQueued: 10,
        timeoutMs: 120000,
        isEnabled: true,
        prices: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        monthlyCapUsd: null,
      });
      expect(saved).toHaveBeenCalled();
    });

    it('sends a key typed on creation', async () => {
      await open(null);
      fillValid();
      setValue('profile-key-input', 'sk-new');
      submit().click();
      expect(createSpy.mock.calls[0][0].apiKey).toBe('sk-new');
    });

    it('requires a baseUrl for openai-compat only', async () => {
      await open(null);
      fillValid();
      setValue('profile-url', '');
      expect(submit().disabled).toBe(true);
      setValue('profile-type', 'anthropic');
      expect(submit().disabled).toBe(false);
      submit().click();
      expect(createSpy.mock.calls[0][0].baseUrl).toBeNull();
    });

    it('says a name is in use on 409', async () => {
      await open(null);
      createSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409 })));
      fillValid();
      submit().click();
      fixture.detectChanges();
      expect(q('dialog-error')!.textContent).toContain('Esiste già');
    });

    it('explains a missing secret on 503', async () => {
      await open(null);
      createSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
      fillValid();
      setValue('profile-key-input', 'sk-new');
      submit().click();
      fixture.detectChanges();
      expect(q('dialog-error')!.textContent).toContain('AI_SECRETS_KEY');
    });

    it('reports any other failure', async () => {
      await open(null);
      createSpy.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      fillValid();
      submit().click();
      fixture.detectChanges();
      expect(q('dialog-error')!.textContent).toContain('Errore');
    });
  });

  describe('write-only key', () => {
    it('never shows a stored key, only that it is set and its last four', async () => {
      await open(WITH_KEY);
      expect(q('key-status')!.textContent).toContain('Configurata');
      expect(q('key-status')!.textContent).toContain('1234');
      expect(q('profile-key-input')).toBeNull();
      expect(q('key-replace')).toBeTruthy();
      expect(q('key-remove')).toBeTruthy();
    });

    it('works with no last four for a short key', async () => {
      await open(makeProfile({ hasApiKey: true }));
      expect(q('key-status')!.textContent!.trim()).toBe('Configurata');
    });

    it('leaves apiKey out of the PATCH when untouched', async () => {
      await open(WITH_KEY);
      setValue('profile-name', 'Nuovo nome');
      submit().click();
      const [id, body] = updateSpy.mock.calls[0];
      expect(id).toBe('p1');
      expect(body.name).toBe('Nuovo nome');
      expect(body).not.toHaveProperty('apiKey');
    });

    it('sends the new key when replaced, with an empty field to start', async () => {
      await open(WITH_KEY);
      q('key-replace')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(q<HTMLInputElement>('profile-key-input')!.value).toBe('');
      expect(q<HTMLInputElement>('profile-key-input')!.type).toBe('password');
      setValue('profile-key-input', 'sk-new');
      submit().click();
      expect(updateSpy.mock.calls[0][1].apiKey).toBe('sk-new');
    });

    it('sends nothing if replace was chosen and left empty', async () => {
      await open(WITH_KEY);
      q('key-replace')!.click();
      fixture.detectChanges();
      submit().click();
      expect(updateSpy.mock.calls[0][1]).not.toHaveProperty('apiKey');
    });

    it('sends null when removed', async () => {
      await open(WITH_KEY);
      q('key-remove')!.click();
      fixture.detectChanges();
      expect(q('key-status')!.textContent).toContain('rimossa');
      submit().click();
      expect(updateSpy.mock.calls[0][1].apiKey).toBeNull();
    });

    it('can step back from a removal', async () => {
      await open(WITH_KEY);
      q('key-remove')!.click();
      fixture.detectChanges();
      q('key-keep')!.click();
      fixture.detectChanges();
      submit().click();
      expect(updateSpy.mock.calls[0][1]).not.toHaveProperty('apiKey');
    });

    it('can step back from a replacement, dropping what was typed', async () => {
      await open(WITH_KEY);
      q('key-replace')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      setValue('profile-key-input', 'sk-new');
      q('key-keep')!.click();
      fixture.detectChanges();
      submit().click();
      expect(updateSpy.mock.calls[0][1]).not.toHaveProperty('apiKey');
    });

    it('offers just the input with no key stored', async () => {
      await open(makeProfile());
      expect(q('profile-key-input')).toBeTruthy();
      expect(q('key-replace')).toBeNull();
      expect(q('key-keep')).toBeNull();
    });
  });

  it('loads every authored field when editing', async () => {
    await open(
      makeProfile({
        prices: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
        monthlyCapUsd: 5,
      }),
    );
    expect(q<HTMLInputElement>('profile-name')!.value).toBe('GPU casa');
    expect(q<HTMLInputElement>('profile-price-input')!.value).toBe('3');
    expect(q<HTMLInputElement>('profile-cap')!.value).toBe('5');
    submit().click();
    expect(updateSpy.mock.calls[0][1]).toMatchObject({
      prices: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
      monthlyCapUsd: 5,
    });
  });
});

describe('draftError', () => {
  const VALID = {
    name: 'x',
    type: 'openai-compat' as const,
    baseUrl: 'http://gpu:8080/v1',
    model: 'm',
    contextTokens: 100,
    maxOutputTokens: 10,
    maxConcurrent: 1,
    maxQueued: 0,
    timeoutMs: 1,
    isEnabled: true,
    priceInput: 0,
    priceOutput: 0,
    priceCacheRead: 0,
    priceCacheWrite: 0,
    monthlyCapUsd: null,
  };

  it('accepts a valid draft', () => {
    expect(draftError(VALID)).toBeNull();
  });

  it.each([
    [{ name: '  ' }, 'nome'],
    [{ model: '' }, 'modello'],
    [{ baseUrl: '' }, 'URL'],
    [{ baseUrl: 'file:///etc/passwd' }, 'http'],
    [{ contextTokens: null }, 'interi'],
    [{ maxOutputTokens: 1.5 }, 'interi'],
    [{ maxOutputTokens: 100 }, 'meno del contesto'],
    [{ maxConcurrent: 0 }, 'Concorrenza'],
    [{ maxQueued: -1 }, 'Concorrenza'],
    [{ priceInput: -1 }, 'prezzi'],
    [{ priceOutput: null }, 'prezzi'],
    [{ monthlyCapUsd: -1 }, 'tetto'],
  ])('rejects %j', (overrides, expected) => {
    expect(draftError({ ...VALID, ...overrides })).toContain(expected);
  });

  it('allows anthropic with no URL', () => {
    expect(draftError({ ...VALID, type: 'anthropic', baseUrl: '' })).toBeNull();
  });
});
