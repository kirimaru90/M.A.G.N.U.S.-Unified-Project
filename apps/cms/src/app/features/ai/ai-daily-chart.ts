import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';

export interface DailyPoint {
  /** `YYYY-MM-DD`. */
  day: string;
  value: number;
}

const WIDTH = 720;
const HEIGHT = 200;
/** `left` holds a tick label as long as `1.000,00 USD`. */
const MARGIN = { top: 12, right: 8, bottom: 22, left: 84 };
const MAX_BAR = 24;
/** The surface gap between touching bars. */
const BAR_GAP = 2;
const RADIUS = 4;
const TICKS = 4;
const MAX_DAY_LABELS = 7;

/** The smallest 1/2/2.5/5×10ⁿ step whose top tick covers `max`. */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const raw = max / TICKS;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw)! * power;
  return step * TICKS;
}

/** Every day from `from` to `to` inclusive, zero where nothing happened. */
export function fillDays(from: string, to: string, points: DailyPoint[]): DailyPoint[] {
  const values = new Map(points.map((p) => [p.day, p.value]));
  const days: DailyPoint[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    const day = new Date(at).toISOString().slice(0, 10);
    days.push({ day, value: values.get(day) ?? 0 });
  }
  return days;
}

/** A column rounded at its data end and square on the baseline. */
function barPath(x: number, y: number, width: number, baseline: number): string {
  const r = Math.min(RADIUS, width / 2, baseline - y);
  return (
    `M${x} ${baseline}V${y + r}Q${x} ${y} ${x + r} ${y}` +
    `H${x + width - r}Q${x + width} ${y} ${x + width} ${y + r}V${baseline}Z`
  );
}

const shortDay = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

/**
 * Consumption per day: one series, so the section's title names it and no
 * legend is needed. Light SVG rather than a charting dependency. Values read on
 * hover or focus are also in the table's by-day view. `--bo-chart-bar` is a
 * validated step of the accent hue, for both themes.
 */
@Component({
  selector: 'app-ai-daily-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      position: relative;
    }
    svg {
      width: 100%;
      height: auto;
      display: block;
    }
    .grid {
      stroke: var(--bo-border);
      stroke-width: 1;
    }
    .axis {
      fill: var(--bo-text-muted);
      font: 10.5px var(--bo-font-mono);
    }
    .bar {
      fill: var(--bo-chart-bar);
    }
    .bar.hot {
      opacity: 0.8;
    }
    .hit {
      fill: transparent;
      outline: none;
      cursor: default;
    }
    .hit:focus-visible {
      stroke: var(--bo-text-muted);
      stroke-width: 1;
    }
    .tip {
      position: absolute;
      top: 0;
      transform: translateX(-50%);
      pointer-events: none;
      background: var(--bo-panel);
      border: 1px solid var(--bo-border-strong);
      border-radius: var(--bo-radius-sm);
      box-shadow: var(--bo-shadow);
      padding: 4px 8px;
      font-size: 12px;
      white-space: nowrap;
      color: var(--bo-text-muted);
    }
    .tip strong {
      color: var(--bo-text);
      margin-right: 6px;
    }
  `,
  template: `
    <svg
      [attr.viewBox]="'0 0 ' + width + ' ' + height"
      role="img"
      [attr.aria-label]="summary()"
      data-testid="daily-chart"
      (pointerleave)="active.set(null)"
    >
      @for (tick of ticks(); track tick.value) {
        <line
          class="grid"
          [attr.x1]="left"
          [attr.x2]="right"
          [attr.y1]="tick.y"
          [attr.y2]="tick.y"
        />
        <text class="axis" [attr.x]="left - 6" [attr.y]="tick.y + 3" text-anchor="end">
          {{ format()(tick.value) }}
        </text>
      }
      @for (bar of bars(); track bar.day) {
        @if (bar.path) {
          <path
            class="bar"
            [class.hot]="active() === $index"
            [attr.d]="bar.path"
            data-testid="daily-bar"
          />
        }
        @if (bar.label) {
          <text class="axis" [attr.x]="bar.center" [attr.y]="height - 6" text-anchor="middle">
            {{ bar.label }}
          </text>
        }
        <rect
          class="hit"
          [attr.x]="bar.bandX"
          [attr.y]="top"
          [attr.width]="bar.bandWidth"
          [attr.height]="baseline - top"
          tabindex="0"
          [attr.aria-label]="bar.description"
          (pointerenter)="active.set($index)"
          (focus)="active.set($index)"
          (blur)="active.set(null)"
        />
      }
    </svg>

    @if (activeBar(); as bar) {
      <div class="tip" data-testid="daily-tip" [style.left.%]="(bar.center / width) * 100">
        <strong>{{ format()(bar.value) }}</strong
        >{{ bar.shortDay }}
      </div>
    }
  `,
})
export class AiDailyChartComponent {
  readonly points = input.required<DailyPoint[]>();
  readonly format = input.required<(value: number) => string>();
  readonly seriesName = input.required<string>();

  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly left = MARGIN.left;
  protected readonly right = WIDTH - MARGIN.right;
  protected readonly top = MARGIN.top;
  protected readonly baseline = HEIGHT - MARGIN.bottom;
  protected readonly active = signal<number | null>(null);

  private readonly scaleMax = computed(() =>
    niceMax(Math.max(0, ...this.points().map((p) => p.value))),
  );

  private yOf(value: number): number {
    return this.baseline - (value / this.scaleMax()) * (this.baseline - this.top);
  }

  protected readonly ticks = computed(() => {
    const max = this.scaleMax();
    return Array.from({ length: TICKS + 1 }, (_, i) => {
      const value = (max / TICKS) * i;
      return { value, y: this.yOf(value) };
    });
  });

  protected readonly bars = computed(() => {
    const points = this.points();
    const band = (this.right - this.left) / Math.max(1, points.length);
    const barWidth = Math.max(1, Math.min(MAX_BAR, band - BAR_GAP));
    const labelEvery = Math.max(1, Math.ceil(points.length / MAX_DAY_LABELS));
    return points.map((point, i) => {
      const center = this.left + band * (i + 0.5);
      const label = i % labelEvery === 0 ? shortDay(point.day) : null;
      return {
        day: point.day,
        value: point.value,
        shortDay: shortDay(point.day),
        center,
        bandX: this.left + band * i,
        bandWidth: band,
        label,
        // A zero day draws nothing, rather than a sliver that reads as a value.
        path:
          point.value > 0
            ? barPath(center - barWidth / 2, this.yOf(point.value), barWidth, this.baseline)
            : null,
        description: `${shortDay(point.day)}: ${this.format()(point.value)}`,
      };
    });
  });

  protected readonly activeBar = computed(() => {
    const index = this.active();
    return index === null ? null : (this.bars()[index] ?? null);
  });

  protected readonly summary = computed(() => {
    const points = this.points();
    const total = points.reduce((sum, p) => sum + p.value, 0);
    return `${this.seriesName()} per giorno, ${points.length} giorni, totale ${this.format()(total)}`;
  });
}
