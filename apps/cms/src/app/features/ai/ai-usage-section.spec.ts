import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AiUsageSectionComponent } from './ai-usage-section';
import { AiApiService, type AiUsageQuery } from '../../core/ai/ai-api.service';
import type { AiProfileUsage, AiUsageReport } from '../../core/ai/ai.types';
import { EMPTY_TOTALS, makeReport, makeRow } from './ai-fixtures';

const BY_GROUP: Record<string, AiUsageReport> = {
  day: makeReport({ groupBy: 'day', rows: [makeRow({ key: '2026-11-02' })] }),
  task: makeReport({ groupBy: 'task', rows: [makeRow({ key: 'guardian' })] }),
  user: makeReport({
    groupBy: 'user',
    rows: [makeRow({ key: 'u1', username: 'corriere' }), makeRow({ key: 'u2', username: null })],
  }),
  profile: makeReport({
    groupBy: 'profile',
    rows: [makeRow({ key: 'p1', profileName: 'GPU casa' })],
  }),
};

describe('AiUsageSectionComponent', () => {
  let fixture: ComponentFixture<AiUsageSectionComponent>;
  let api: { usage: ReturnType<typeof vi.fn>; profilesUsage: ReturnType<typeof vi.fn> };

  const el = () => fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLElement>(id: string) =>
    el().querySelector<T>(`[data-testid="${id}"]`);

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(
    reports: Record<string, AiUsageReport> = BY_GROUP,
    caps: AiProfileUsage[] = [],
  ) {
    api = {
      usage: vi.fn((_id: string, query: AiUsageQuery) => of(reports[query.groupBy ?? 'day'])),
      profilesUsage: vi.fn().mockReturnValue(of(caps)),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AiUsageSectionComponent],
      providers: [{ provide: AiApiService, useValue: api }],
    });
    fixture = TestBed.createComponent(AiUsageSectionComponent);
    fixture.componentRef.setInput('campaignId', 'c1');
    await settle();
  }

  function setValue(id: string, value: string) {
    const element = q<HTMLInputElement | HTMLSelectElement>(id)!;
    element.value = value;
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input'));
    fixture.detectChanges();
  }

  const groupsRequested = () =>
    api.usage.mock.calls.map(([, query]) => (query as AiUsageQuery).groupBy);

  beforeEach(() => TestBed.resetTestingModule());

  it('defaults to the current UTC month', async () => {
    await setup();
    const now = new Date();
    const month = now.toISOString().slice(0, 7);
    expect(q<HTMLInputElement>('usage-from')!.value).toBe(`${month}-01`);
    expect(q<HTMLInputElement>('usage-to')!.value.slice(0, 7)).toBe(month);
    const query = api.usage.mock.calls[0][1] as AiUsageQuery;
    expect(query.from).toBe(`${month}-01T00:00:00.000Z`);
  });

  it('asks for the day after the last day, as the API takes `to` exclusive', async () => {
    await setup();
    setValue('usage-from', '2026-03-01');
    setValue('usage-to', '2026-03-31');
    await settle();
    const query = api.usage.mock.calls.at(-1)![1] as AiUsageQuery;
    expect(query.from).toBe('2026-03-01T00:00:00.000Z');
    expect(query.to).toBe('2026-04-01T00:00:00.000Z');
  });

  it('sends nothing for an inverted period, and says so', async () => {
    await setup();
    api.usage.mockClear();
    setValue('usage-to', '2020-01-01');
    await settle();
    expect(api.usage).not.toHaveBeenCalled();
    expect(q('usage-period-error')).toBeTruthy();
  });

  it('shows totals for requests, tokens, cost and failed attempts', async () => {
    await setup();
    expect(q('tile-requests')!.textContent!.trim()).toBe('2');
    expect(q('tile-tokens')!.textContent!.trim()).toBe('165');
    expect(q('tile-cost')!.textContent).toContain('0,50');
    expect(q('tile-failed')!.textContent!.trim()).toBe('1');
  });

  it('labels costs as estimates', async () => {
    await setup();
    const text = el().textContent!;
    expect(text).toContain('Costo stimato');
    expect(q('budget')!.textContent).toContain('stima');
  });

  describe('budget progress', () => {
    const withBudget = (monthSpendUsd: number, monthlyBudgetUsd: number) => ({
      ...BY_GROUP,
      day: makeReport({ groupBy: 'day', budget: { monthSpendUsd, monthlyBudgetUsd } }),
    });

    it('shows the spend and the budget as an estimate', async () => {
      await setup(withBudget(4, 10));
      const text = q('budget')!.textContent!;
      expect(text).toContain('4,00');
      expect(text).toContain('10,00');
      expect(text).toContain('stima');
      expect(q('budget-fill')!.style.width).toBe('40%');
    });

    it('stops at full, marked as over', async () => {
      await setup(withBudget(15, 10));
      expect(q('budget-fill')!.style.width).toBe('100%');
      expect(q('budget-fill')!.classList).toContain('over');
    });

    it('reads as empty with no budget and no spend', async () => {
      await setup(withBudget(0, 0));
      expect(q('budget-fill')!.style.width).toBe('0%');
    });

    it('reads as full with spend and no budget', async () => {
      await setup(withBudget(1, 0));
      expect(q('budget-fill')!.style.width).toBe('100%');
    });
  });

  describe('empty period', () => {
    const EMPTY = makeReport({ totals: EMPTY_TOTALS, rows: [] });
    const REPORTS = { day: EMPTY, task: EMPTY, user: EMPTY, profile: EMPTY };

    it('shows the empty state, still with the budget, and no chart or table', async () => {
      await setup(REPORTS);
      expect(q('usage-empty')!.textContent).toContain('Nessun consumo nel periodo');
      expect(q('budget')).toBeTruthy();
      expect(q('daily-chart')).toBeNull();
      expect(q('usage-row')).toBeNull();
    });
  });

  describe('breakdown table', () => {
    it('starts by task, with Italian names', async () => {
      await setup();
      expect(groupsRequested()).toContain('task');
      expect(q('usage-row')!.textContent).toContain('Guardiano');
    });

    it('requests groupBy=user on the switch and shows usernames', async () => {
      await setup();
      setValue('usage-group', 'user');
      await settle();
      expect(groupsRequested()).toContain('user');
      const rows = el().querySelectorAll('[data-testid="usage-row"]');
      expect(rows[0].textContent).toContain('corriere');
      expect(rows[1].textContent).toContain('Utente eliminato');
    });

    it('requests groupBy=profile on the switch and shows names', async () => {
      await setup();
      setValue('usage-group', 'profile');
      await settle();
      expect(groupsRequested()).toContain('profile');
      expect(q('usage-row')!.textContent).toContain('GPU casa');
    });

    it('offers the days as a table, as the chart has hover-only values', async () => {
      await setup();
      setValue('usage-group', 'day');
      await settle();
      expect(q('usage-row')!.textContent).toContain('2026-11-02');
    });

    it('sums every kind of token in a row', async () => {
      await setup();
      expect(q('usage-row')!.textContent).toContain('165');
    });

    it('does not reread the day report on a switch', async () => {
      await setup();
      api.usage.mockClear();
      setValue('usage-group', 'user');
      await settle();
      expect(groupsRequested()).toEqual(['user']);
    });
  });

  describe('chart', () => {
    it('plots the day rows', async () => {
      await setup();
      setValue('usage-from', '2026-11-01');
      setValue('usage-to', '2026-11-03');
      await settle();
      expect(q('daily-chart')).toBeTruthy();
      expect(el().querySelectorAll('[data-testid="daily-bar"]')).toHaveLength(1);
      expect(q('daily-chart')!.getAttribute('aria-label')).toContain('Token per giorno');
      expect(q('daily-chart')!.getAttribute('aria-label')).toContain('165');
    });

    it('switches to the estimated cost', async () => {
      await setup();
      setValue('usage-from', '2026-11-01');
      setValue('usage-to', '2026-11-03');
      setValue('chart-metric', 'cost');
      await settle();
      const label = q('daily-chart')!.getAttribute('aria-label')!;
      expect(label).toContain('Costo stimato per giorno');
      expect(label).toContain('0,50');
    });
  });

  describe('profile caps', () => {
    const CAPS: AiProfileUsage[] = [
      { profileId: 'a', name: 'Claude', monthSpendUsd: 1, monthlyCapUsd: 5 },
      { profileId: 'b', name: 'GPU casa', monthSpendUsd: 0, monthlyCapUsd: null },
    ];

    it('shows only profiles with a cap', async () => {
      await setup(BY_GROUP, CAPS);
      const rows = el().querySelectorAll('[data-testid="profile-cap-row"]');
      expect(rows).toHaveLength(1);
      expect(rows[0].textContent).toContain('Claude');
      expect(rows[0].textContent).toContain('1,00');
      expect(rows[0].textContent).toContain('5,00');
    });

    it('omits the block with no caps', async () => {
      await setup();
      expect(q('profile-caps')).toBeNull();
    });
  });

  it('reads again when told to and when the campaign changes', async () => {
    await setup();
    api.usage.mockClear();
    fixture.componentRef.setInput('refreshKey', 1);
    await settle();
    expect(api.usage).toHaveBeenCalled();
    api.usage.mockClear();
    fixture.componentRef.setInput('campaignId', 'c2');
    await settle();
    expect(api.usage.mock.calls[0][0]).toBe('c2');
  });

  it('says so when the report cannot be read', async () => {
    await setup();
    api.usage.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    fixture.componentRef.setInput('refreshKey', 1);
    await settle();
    expect(q('usage-failed')).toBeTruthy();
  });

  it('copes with a failed caps read', async () => {
    await setup(BY_GROUP, [{ profileId: 'a', name: 'Claude', monthSpendUsd: 1, monthlyCapUsd: 5 }]);
    api.profilesUsage.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    fixture.componentRef.setInput('refreshKey', 1);
    await settle();
    expect(q('profile-caps')).toBeNull();
  });
});
