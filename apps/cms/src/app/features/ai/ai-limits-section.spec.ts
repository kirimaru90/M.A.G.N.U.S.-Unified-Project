import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MessageService } from 'primeng/api';
import { AiLimitsSectionComponent } from './ai-limits-section';
import { AiApiService } from '../../core/ai/ai-api.service';
import type { AiCampaignConfig, AiProfile } from '../../core/ai/ai.types';
import { makeConfig, makeProfile, makeReport, type AiApiMock } from './ai-fixtures';

const FREE = makeProfile({ id: 'free' });
const PAID = makeProfile({
  id: 'paid',
  prices: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
});

describe('AiLimitsSectionComponent', () => {
  let fixture: ComponentFixture<AiLimitsSectionComponent>;
  let api: AiApiMock;
  let addMessage: ReturnType<typeof vi.fn>;

  const q = <T extends HTMLElement = HTMLElement>(id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<T>(`[data-testid="${id}"]`);

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(config: AiCampaignConfig, profiles: AiProfile[] = [FREE, PAID]) {
    api = {
      updateLimits: vi.fn().mockReturnValue(of(config)),
      usage: vi.fn().mockReturnValue(of(makeReport())),
    } as unknown as AiApiMock;
    addMessage = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AiLimitsSectionComponent],
      providers: [
        { provide: AiApiService, useValue: api },
        { provide: MessageService, useValue: { add: addMessage } },
      ],
    });
    fixture = TestBed.createComponent(AiLimitsSectionComponent);
    fixture.componentRef.setInput('campaignId', 'c1');
    fixture.componentRef.setInput('profiles', profiles);
    fixture.componentRef.setInput('config', config);
    await settle();
    await settle();
  }

  function setValue(id: string, value: string) {
    const input = q<HTMLInputElement>(id)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  const save = () => {
    q('limits-save')!.click();
    fixture.detectChanges();
  };

  beforeEach(() => TestBed.resetTestingModule());

  it('loads the current values', async () => {
    await setup(makeConfig());
    expect(q<HTMLInputElement>('limit-rpm')!.value).toBe('10');
    expect(q<HTMLInputElement>('limit-tpd')!.value).toBe('50000');
    expect(q<HTMLInputElement>('limit-pending')!.value).toBe('1');
    expect(q<HTMLInputElement>('limit-budget')!.value).toBe('0');
  });

  it('shows the month spend beside the budget, as an estimate', async () => {
    await setup(makeConfig());
    expect(q('month-spend')!.textContent).toContain('4,00');
    expect(q('month-spend')!.textContent).toContain('stima');
  });

  it('reads the spend again when told to', async () => {
    await setup(makeConfig());
    api.usage.mockClear();
    fixture.componentRef.setInput('refreshKey', 1);
    await settle();
    expect(api.usage).toHaveBeenCalledTimes(1);
  });

  it('copes with a failed spend read', async () => {
    await setup(makeConfig());
    api.usage.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    fixture.componentRef.setInput('refreshKey', 1);
    await settle();
    expect(q('month-spend')!.textContent).toContain('…');
  });

  describe('validation', () => {
    it.each([
      ['limit-rpm', '0'],
      ['limit-rpm', '1.5'],
      ['limit-rpm', ''],
      ['limit-tpd', '0'],
      ['limit-pending', '0'],
      ['limit-budget', '-1'],
      ['limit-budget', ''],
    ])('sends nothing for %s = %j, and shows an error', async (id, value) => {
      await setup(makeConfig());
      setValue(id, value);
      save();
      expect(api.updateLimits).not.toHaveBeenCalled();
      expect((fixture.nativeElement as HTMLElement).querySelector('.bo-field-error')).toBeTruthy();
    });

    it('shows no error before a save is tried', async () => {
      await setup(makeConfig());
      setValue('limit-rpm', '0');
      expect((fixture.nativeElement as HTMLElement).querySelector('.bo-field-error')).toBeNull();
    });
  });

  it('saves valid values and passes the config up', async () => {
    const next = makeConfig({
      limits: { ...makeConfig().limits, monthlyBudgetUsd: 10 },
    });
    await setup(makeConfig());
    api.updateLimits.mockReturnValue(of(next));
    const changed = vi.fn();
    fixture.componentInstance.configChanged.subscribe(changed);
    setValue('limit-budget', '10');
    save();
    expect(api.updateLimits).toHaveBeenCalledWith('c1', {
      requestsPerMinutePerUser: 10,
      tokensPerDayPerUser: 50000,
      maxPendingPerUser: 1,
      monthlyBudgetUsd: 10,
    });
    expect(changed).toHaveBeenCalledWith(next);
  });

  it('accepts a zero budget', async () => {
    await setup(makeConfig());
    save();
    expect(api.updateLimits).toHaveBeenCalled();
  });

  it('reports a failed save', async () => {
    await setup(makeConfig());
    api.updateLimits.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
    save();
    expect(addMessage.mock.calls[0][0].severity).toBe('error');
    expect(q<HTMLButtonElement>('limits-save')!.disabled).toBe(false);
  });

  it('keeps an unsaved edit when the config changes without touching the limits', async () => {
    const config = makeConfig();
    await setup(config);
    setValue('limit-rpm', '99');
    fixture.componentRef.setInput('config', {
      ...config,
      linkedProfileIds: ['free'],
      limits: { ...config.limits },
    });
    await settle();
    expect(q<HTMLInputElement>('limit-rpm')!.value).toBe('99');
  });

  it('follows the limits when they do change', async () => {
    const config = makeConfig();
    await setup(config);
    fixture.componentRef.setInput('config', {
      ...config,
      limits: { ...config.limits, requestsPerMinutePerUser: 7 },
    });
    await settle();
    await settle();
    expect(q<HTMLInputElement>('limit-rpm')!.value).toBe('7');
  });

  describe('zero-budget warning', () => {
    const budget = (monthlyBudgetUsd: number) => ({ ...makeConfig().limits, monthlyBudgetUsd });

    it('shows with a zero budget and a linked paid profile', async () => {
      await setup(makeConfig({ linkedProfileIds: ['paid'] }));
      expect(q('zero-budget-warning')).toBeTruthy();
    });

    it('stays hidden with only free profiles linked', async () => {
      await setup(makeConfig({ linkedProfileIds: ['free'] }));
      expect(q('zero-budget-warning')).toBeNull();
    });

    it('stays hidden when the paid profile is not linked', async () => {
      await setup(makeConfig({ linkedProfileIds: ['free'] }));
      expect(q('zero-budget-warning')).toBeNull();
    });

    it('stays hidden with a budget set', async () => {
      await setup(makeConfig({ linkedProfileIds: ['paid'], limits: budget(10) }));
      expect(q('zero-budget-warning')).toBeNull();
    });
  });
});
