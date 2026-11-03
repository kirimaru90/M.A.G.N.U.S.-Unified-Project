import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { ConfirmationService, MessageService } from 'primeng/api';
import { AiCampaignSectionComponent } from './ai-campaign-section';
import { AiApiService } from '../../core/ai/ai-api.service';
import type { AiAvailability, AiCampaignConfig, AiTrialResult } from '../../core/ai/ai.types';
import { makeConfig, makeProfile, type AiApiMock } from './ai-fixtures';

const A = makeProfile({ id: 'a', name: 'Profilo A' });
const B = makeProfile({ id: 'b', name: 'Profilo B' });

function availability(state: AiAvailability['tasks'][number]['state']): AiAvailability {
  return { tasks: [{ task: 'assistant', state, profileId: 'a', profileName: 'Profilo A' }] };
}

const TRIAL: AiTrialResult = {
  text: 'Ciao, Corriere',
  profileName: 'Profilo A',
  model: 'gemma',
  usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
  costUsd: 0.006,
  latencyMs: 42,
  usageEstimated: false,
};

describe('AiCampaignSectionComponent', () => {
  let fixture: ComponentFixture<AiCampaignSectionComponent>;
  let api: AiApiMock;
  let confirm: ReturnType<typeof vi.fn>;
  let addMessage: ReturnType<typeof vi.fn>;

  const el = () => fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(id: string) =>
    el().querySelector<T>(`[data-testid="${id}"]`);

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(config: AiCampaignConfig = makeConfig({ linkedProfileIds: ['a'] })) {
    api = {
      availability: vi.fn().mockReturnValue(of(availability('available'))),
      updateAssignments: vi.fn().mockReturnValue(of(config)),
      linkProfile: vi.fn().mockReturnValue(of(config)),
      unlinkProfile: vi.fn().mockReturnValue(of(undefined)),
      getConfig: vi.fn().mockReturnValue(of(config)),
      trial: vi.fn().mockReturnValue(of(TRIAL)),
    } as unknown as AiApiMock;
    confirm = vi.fn();
    addMessage = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AiCampaignSectionComponent],
      providers: [
        { provide: AiApiService, useValue: api },
        { provide: ConfirmationService, useValue: { confirm } },
        { provide: MessageService, useValue: { add: addMessage } },
      ],
    });
    fixture = TestBed.createComponent(AiCampaignSectionComponent);
    fixture.componentRef.setInput('campaignId', 'c1');
    fixture.componentRef.setInput('profiles', [A, B]);
    fixture.componentRef.setInput('config', config);
    await settle();
  }

  function select(id: string, value: string) {
    const element = q<HTMLSelectElement>(id)!;
    element.value = value;
    element.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  async function runTrial(prompt = 'Di ciao') {
    const textarea = q<HTMLTextAreaElement>('trial-prompt')!;
    textarea.value = prompt;
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    q('trial-run')!.click();
    await settle();
  }

  beforeEach(() => TestBed.resetTestingModule());
  afterEach(() => vi.useRealTimers());

  describe('links', () => {
    it('lists every profile with a control to link or unlink it', async () => {
      await setup();
      const rows = el().querySelectorAll('[data-testid="link-row"]');
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain('Profilo A');
      expect(rows[0].querySelector('[data-testid="unlink"]')).toBeTruthy();
      expect(rows[1].querySelector('[data-testid="link"]')).toBeTruthy();
    });

    it('links at once and passes the new config up', async () => {
      await setup();
      const changed = vi.fn();
      fixture.componentInstance.configChanged.subscribe(changed);
      const next = makeConfig({ linkedProfileIds: ['a', 'b'] });
      api.linkProfile.mockReturnValue(of(next));
      q('link')!.click();
      expect(api.linkProfile).toHaveBeenCalledWith('c1', 'b');
      expect(changed).toHaveBeenCalledWith(next);
    });

    it('unlinks with no confirmation when nothing is assigned', async () => {
      await setup();
      q('unlink')!.click();
      expect(confirm).not.toHaveBeenCalled();
      expect(api.unlinkProfile).toHaveBeenCalledWith('c1', 'a');
      expect(api.getConfig).toHaveBeenCalledWith('c1');
    });

    it('asks first when assigned, naming the task, and sends nothing until then', async () => {
      await setup(makeConfig({ linkedProfileIds: ['a'], assignments: { assistant: 'a' } }));
      q('unlink')!.click();
      expect(confirm.mock.calls[0][0].message).toContain('Assistente del Master');
      expect(api.unlinkProfile).not.toHaveBeenCalled();
      confirm.mock.calls[0][0].accept();
      expect(api.unlinkProfile).toHaveBeenCalledWith('c1', 'a');
    });

    it('reports a failure', async () => {
      await setup();
      api.linkProfile.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      q('link')!.click();
      expect(addMessage.mock.calls[0][0].severity).toBe('error');
    });
  });

  describe('assignments', () => {
    it('offers only linked profiles and Nessuno', async () => {
      await setup();
      const options = Array.from(q<HTMLSelectElement>('assign-assistant')!.options).map(
        (o) => o.textContent,
      );
      expect(options).toEqual(['Nessuno', 'Profilo A']);
    });

    it('shows the current assignment', async () => {
      await setup(makeConfig({ linkedProfileIds: ['a'], assignments: { assistant: 'a' } }));
      expect(q<HTMLSelectElement>('assign-assistant')!.value).toBe('a');
    });

    it('sends the PATCH on change with no other action, then refreshes the state', async () => {
      await setup();
      const changed = vi.fn();
      fixture.componentInstance.configChanged.subscribe(changed);
      api.availability.mockClear();
      select('assign-assistant', 'a');
      expect(api.updateAssignments).toHaveBeenCalledWith('c1', { assistant: 'a' });
      expect(changed).toHaveBeenCalled();
      expect(api.availability).toHaveBeenCalledTimes(1);
    });

    it('sends null for Nessuno', async () => {
      await setup(makeConfig({ linkedProfileIds: ['a'], assignments: { assistant: 'a' } }));
      select('assign-assistant', '');
      expect(api.updateAssignments).toHaveBeenCalledWith('c1', { assistant: null });
    });

    it('reports a failed save', async () => {
      await setup();
      api.updateAssignments.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 400 })),
      );
      select('assign-assistant', 'a');
      expect(addMessage.mock.calls[0][0].severity).toBe('error');
    });
  });

  describe('availability', () => {
    it.each([
      ['available', 'Disponibile'],
      ['starting', 'In avvio'],
      ['unreachable', 'Non raggiungibile'],
      ['auth_error', 'Errore di autenticazione'],
      ['disabled', 'Disattivato'],
      ['budget_exhausted', 'Budget esaurito'],
      ['unassigned', 'Non assegnato'],
    ] as const)('shows %s in Italian on opening', async (state, label) => {
      await setup();
      api.availability.mockReturnValue(of(availability(state)));
      q('refresh-availability')!.click();
      await settle();
      expect(q('state-assistant')!.textContent).toContain(label);
    });

    it('reads on opening', async () => {
      await setup();
      expect(api.availability).toHaveBeenCalledWith('c1');
    });

    it('refreshes on demand', async () => {
      await setup();
      api.availability.mockClear();
      q('refresh-availability')!.click();
      expect(api.availability).toHaveBeenCalledTimes(1);
    });

    it('survives a failed read', async () => {
      await setup();
      api.availability.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      q('refresh-availability')!.click();
      await settle();
      expect(q('state-assistant')!.textContent).toContain('…');
      api.availability.mockReturnValue(of(availability('available')));
      q('refresh-availability')!.click();
      await settle();
      expect(q('state-assistant')!.textContent).toContain('Disponibile');
    });

    it('keeps only the newest answer', async () => {
      await setup();
      const slow = new Subject<AiAvailability>();
      const fast = new Subject<AiAvailability>();
      api.availability.mockReturnValueOnce(slow).mockReturnValueOnce(fast);
      q('refresh-availability')!.click();
      q('refresh-availability')!.click();
      fast.next(availability('unreachable'));
      slow.next(availability('available'));
      await settle();
      expect(q('state-assistant')!.textContent).toContain('Non raggiungibile');
    });

    it('reads again when the campaign changes', async () => {
      await setup();
      api.availability.mockClear();
      fixture.componentRef.setInput('campaignId', 'c2');
      await settle();
      expect(api.availability).toHaveBeenCalledWith('c2');
    });

    describe('every 30 seconds', () => {
      async function setupWithTimers() {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        await setup();
        api.availability.mockClear();
      }

      it('refreshes while the page is visible', async () => {
        await setupWithTimers();
        vi.advanceTimersByTime(30_000);
        expect(api.availability).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(30_000);
        expect(api.availability).toHaveBeenCalledTimes(2);
      });

      it('skips while the page is hidden', async () => {
        await setupWithTimers();
        const spy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        vi.advanceTimersByTime(30_000);
        expect(api.availability).not.toHaveBeenCalled();
        spy.mockRestore();
      });

      it('stops on destroy', async () => {
        await setupWithTimers();
        fixture.destroy();
        vi.advanceTimersByTime(120_000);
        expect(api.availability).not.toHaveBeenCalled();
      });
    });
  });

  describe('trial', () => {
    it('is disabled with an empty prompt', async () => {
      await setup();
      expect(q<HTMLButtonElement>('trial-run')!.disabled).toBe(true);
    });

    it('caps the prompt at the 2000 characters the API takes', async () => {
      await setup();
      expect(q('trial-prompt')!.getAttribute('maxlength')).toBe('2000');
    });

    it('shows text, profile, model, tokens, estimated cost and latency', async () => {
      await setup();
      const usage = vi.fn();
      fixture.componentInstance.usageChanged.subscribe(usage);
      await runTrial('  Di ciao ');
      expect(api.trial).toHaveBeenCalledWith('c1', 'assistant', 'Di ciao');
      const result = q('trial-result')!.textContent!;
      expect(result).toContain('Ciao, Corriere');
      expect(result).toContain('Profilo A');
      expect(result).toContain('gemma');
      expect(result).toContain('1200 token');
      expect(result).toContain('0,006');
      expect(result).toContain('stima');
      expect(result).toContain('42 ms');
      expect(usage).toHaveBeenCalled();
    });

    it('flags estimated tokens', async () => {
      await setup();
      api.trial.mockReturnValue(of({ ...TRIAL, usageEstimated: true }));
      await runTrial();
      expect(q('trial-result')!.textContent).toContain('(stimati)');
    });

    it('uses the selected task', async () => {
      await setup();
      select('trial-task', 'guardian');
      await runTrial();
      expect(api.trial).toHaveBeenCalledWith('c1', 'guardian', 'Di ciao');
    });

    it.each([
      [{ code: 'ai_unavailable', state: 'budget_exhausted' }, 'budget è esaurito'],
      [{ code: 'ai_unavailable', state: 'unreachable' }, 'non è raggiungibile'],
      [{ code: 'ai_unavailable', state: 'unassigned' }, 'Nessun profilo'],
      [{ code: 'rate_limited', retryAfter: 5 }, '5 secondi'],
      [{ code: 'tokens_exhausted' }, 'giornaliero'],
      [{ code: 'context_exceeded', estimatedTokens: 9, contextTokens: 3 }, '9 token su 3'],
      [{ code: 'queue_full' }, 'coda'],
      [{ code: 'too_many_pending' }, 'in corso'],
      [{ code: 'ai_timeout' }, 'tempo massimo'],
      [{ code: 'ai_provider_error' }, 'errore'],
    ])('shows a message in Italian for %j', async (error, expected) => {
      await setup();
      const usage = vi.fn();
      fixture.componentInstance.usageChanged.subscribe(usage);
      api.trial.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503, error })));
      await runTrial();
      expect(q('trial-error')!.textContent).toContain(expected);
      expect(q('trial-result')).toBeNull();
      expect(usage).toHaveBeenCalled();
    });

    it('clears a past error on the next run', async () => {
      await setup();
      api.trial.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 504, error: { code: 'ai_timeout' } })),
      );
      await runTrial();
      api.trial.mockReturnValue(of(TRIAL));
      await runTrial();
      expect(q('trial-error')).toBeNull();
      expect(q('trial-result')).toBeTruthy();
    });

    it('blocks a second run while one is going', async () => {
      await setup();
      api.trial.mockReturnValue(new Subject());
      await runTrial();
      expect(q<HTMLButtonElement>('trial-run')!.disabled).toBe(true);
      expect(q('trial-run')!.textContent).toContain('Generazione');
    });
  });
});
