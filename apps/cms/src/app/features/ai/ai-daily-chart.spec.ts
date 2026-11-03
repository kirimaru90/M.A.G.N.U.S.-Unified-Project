import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach } from 'vitest';
import { AiDailyChartComponent, fillDays, niceMax, type DailyPoint } from './ai-daily-chart';

describe('niceMax', () => {
  it.each([
    [0, 1],
    [-5, 1],
    [1, 1],
    [3, 4],
    [7, 8],
    [100, 100],
    [101, 200],
    [999, 1000],
    [1234, 2000],
    [0.004, 0.004],
  ])('rounds %d up to %d', (max, expected) => {
    expect(niceMax(max)).toBeCloseTo(expected, 6);
  });

  it('always covers the maximum', () => {
    for (const max of [1, 2, 3, 17, 42, 99, 1001, 54321, 0.0123]) {
      expect(niceMax(max)).toBeGreaterThanOrEqual(max);
    }
  });
});

describe('fillDays', () => {
  it('includes both ends and fills gaps with zero', () => {
    expect(fillDays('2026-11-01', '2026-11-03', [{ day: '2026-11-02', value: 5 }])).toEqual([
      { day: '2026-11-01', value: 0 },
      { day: '2026-11-02', value: 5 },
      { day: '2026-11-03', value: 0 },
    ]);
  });

  it('crosses a month', () => {
    expect(fillDays('2026-10-31', '2026-11-01', []).map((d) => d.day)).toEqual([
      '2026-10-31',
      '2026-11-01',
    ]);
  });

  it('handles a single day', () => {
    expect(fillDays('2026-11-01', '2026-11-01', [])).toHaveLength(1);
  });
});

describe('AiDailyChartComponent', () => {
  let fixture: ComponentFixture<AiDailyChartComponent>;

  const el = () => fixture.nativeElement as HTMLElement;
  const q = (id: string) => el().querySelector(`[data-testid="${id}"]`);
  const bars = () => Array.from(el().querySelectorAll('[data-testid="daily-bar"]'));

  function setup(points: DailyPoint[]) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [AiDailyChartComponent] });
    fixture = TestBed.createComponent(AiDailyChartComponent);
    fixture.componentRef.setInput('points', points);
    fixture.componentRef.setInput('format', (v: number) => `${v} u`);
    fixture.componentRef.setInput('seriesName', 'Token');
    fixture.detectChanges();
  }

  const THREE: DailyPoint[] = [
    { day: '2026-11-01', value: 10 },
    { day: '2026-11-02', value: 0 },
    { day: '2026-11-03', value: 20 },
  ];

  beforeEach(() => TestBed.resetTestingModule());

  it('draws one bar per day with a value, and nothing for a zero day', () => {
    setup(THREE);
    expect(bars()).toHaveLength(2);
  });

  it('gives every day a focusable target, zero days included', () => {
    setup(THREE);
    const targets = el().querySelectorAll('rect[tabindex="0"]');
    expect(targets).toHaveLength(3);
    expect(targets[1].getAttribute('aria-label')).toBe('02/11: 0 u');
  });

  it('scales bars from one baseline', () => {
    setup(THREE);
    const start = (bar: Element) => bar.getAttribute('d')!.split('V')[0];
    const baseline = (bar: Element) => start(bar).split(' ')[1];
    expect(baseline(bars()[0])).toBe(baseline(bars()[1]));
    const top = (bar: Element) => Number(bar.getAttribute('d')!.split('V')[1].split('Q')[0]);
    expect(top(bars()[1])).toBeLessThan(top(bars()[0]));
  });

  it('caps a bar at 24 units wide', () => {
    setup([{ day: '2026-11-01', value: 1 }]);
    const d = bars()[0].getAttribute('d')!;
    const left = Number(d.slice(1).split(' ')[0]);
    const right = Number(d.split('H')[1].split('Q')[0]) + 4;
    expect(right - left).toBeCloseTo(24, 5);
  });

  it('leaves the surface gap between touching bars', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      day: `2026-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
      value: 5,
    }));
    setup(many);
    const leftOf = (bar: Element) => Number(bar.getAttribute('d')!.slice(1).split(' ')[0]);
    const band = leftOf(bars()[1]) - leftOf(bars()[0]);
    const d = bars()[0].getAttribute('d')!;
    const width = Number(d.split('Q')[2].split(' ')[0]) - leftOf(bars()[0]);
    expect(band - width).toBeCloseTo(2, 5);
  });

  it('labels the axis in text, sparsely on a long period', () => {
    const many = Array.from({ length: 28 }, (_, i) => ({
      day: `2026-11-${String(i + 1).padStart(2, '0')}`,
      value: 5,
    }));
    setup(many);
    const dayLabels = Array.from(el().querySelectorAll('text[text-anchor="middle"]'));
    expect(dayLabels.length).toBeLessThanOrEqual(7);
    expect(dayLabels[0].textContent!.trim()).toBe('01/11');
  });

  it('ticks from zero to a round maximum, through the given format', () => {
    setup(THREE);
    const ticks = Array.from(el().querySelectorAll('text[text-anchor="end"]')).map((t) =>
      t.textContent!.trim(),
    );
    expect(ticks).toEqual(['0 u', '5 u', '10 u', '15 u', '20 u']);
  });

  it('survives an empty series with a usable scale', () => {
    setup([]);
    expect(bars()).toHaveLength(0);
    expect(q('daily-chart')).toBeTruthy();
  });

  it('describes itself to a screen reader', () => {
    setup(THREE);
    expect(q('daily-chart')!.getAttribute('aria-label')).toBe(
      'Token per giorno, 3 giorni, totale 30 u',
    );
  });

  describe('tooltip', () => {
    const target = (i: number) => el().querySelectorAll('rect[tabindex="0"]')[i];

    it('leads with the value, then the day, on hover', () => {
      setup(THREE);
      expect(q('daily-tip')).toBeNull();
      target(2).dispatchEvent(new Event('pointerenter'));
      fixture.detectChanges();
      expect(q('daily-tip')!.querySelector('strong')!.textContent!.trim()).toBe('20 u');
      expect(q('daily-tip')!.textContent).toContain('03/11');
    });

    it('shows on focus and hides on blur', () => {
      setup(THREE);
      target(0).dispatchEvent(new Event('focus'));
      fixture.detectChanges();
      expect(q('daily-tip')!.textContent).toContain('01/11');
      target(0).dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(q('daily-tip')).toBeNull();
    });

    it('hides when the pointer leaves the chart', () => {
      setup(THREE);
      target(0).dispatchEvent(new Event('pointerenter'));
      fixture.detectChanges();
      q('daily-chart')!.dispatchEvent(new Event('pointerleave'));
      fixture.detectChanges();
      expect(q('daily-tip')).toBeNull();
    });
  });
});
