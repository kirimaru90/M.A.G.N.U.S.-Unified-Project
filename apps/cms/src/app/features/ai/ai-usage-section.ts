import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TableModule } from 'primeng/table';
import { AiApiService } from '../../core/ai/ai-api.service';
import {
  AI_TASK_LABELS,
  formatCount,
  formatUsd,
  type AiProfileUsage,
  type AiTask,
  type AiUsageGroup,
  type AiUsageReport,
  type AiUsageRow,
} from '../../core/ai/ai.types';
import { AiDailyChartComponent, fillDays, type DailyPoint } from './ai-daily-chart';

type ChartMetric = 'tokens' | 'cost';

const GROUP_LABELS: Record<AiUsageGroup, string> = {
  task: 'Compito',
  profile: 'Profilo',
  user: 'Utente',
  day: 'Giorno',
};

const totalTokens = (row: AiUsageRow | AiUsageReport['totals']) =>
  row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;

const today = () => new Date().toISOString().slice(0, 10);

/** The first day of the current UTC month. */
const monthStart = () => `${today().slice(0, 7)}-01`;

/** The last day of the current UTC month. */
function monthEnd(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
    .toISOString()
    .slice(0, 10);
}

/** The API's `to` is exclusive and the date field's is inclusive. */
function dayAfter(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString();
}

/** Totals, budget, per-day chart and breakdown for a selectable period. */
@Component({
  selector: 'app-ai-usage-section',
  standalone: true,
  imports: [FormsModule, TableModule, AiDailyChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ai-filters {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      padding: 12px 12px 0;
      align-items: flex-end;
    }
    .ai-filters .bo-field {
      margin-bottom: 0;
    }
    .ai-tiles {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
      gap: 12px;
      padding: 12px;
    }
    .ai-tile-label {
      font-size: 11.5px;
      color: var(--bo-text-muted);
    }
    .ai-tile-value {
      font-size: 20px;
      font-weight: 600;
      color: var(--bo-text);
    }
    .ai-block {
      padding: 0 12px 12px;
    }
    .ai-meter {
      height: 8px;
      border-radius: 4px;
      background: var(--bo-panel-sunk);
      overflow: hidden;
      margin-top: 4px;
    }
    .ai-meter-fill {
      height: 100%;
      border-radius: 4px;
      background: var(--bo-chart-bar);
    }
    .ai-meter-fill.over {
      background: var(--bo-danger);
    }
    .ai-meter-label {
      font-size: 12px;
      color: var(--bo-text-muted);
    }
    .ai-empty {
      text-align: center;
      color: var(--bo-text-faint);
      padding: 32px;
    }
    .ai-chart-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
    }
  `,
  template: `
    <div class="bo-card">
      <div class="ai-filters">
        <div class="bo-field">
          <label for="ai-from">Dal</label>
          <input
            id="ai-from"
            type="date"
            class="bo-input"
            data-testid="usage-from"
            [ngModel]="from()"
            [ngModelOptions]="{ standalone: true }"
            (ngModelChange)="from.set($event)"
          />
        </div>
        <div class="bo-field">
          <label for="ai-to">Al</label>
          <input
            id="ai-to"
            type="date"
            class="bo-input"
            data-testid="usage-to"
            [ngModel]="to()"
            [ngModelOptions]="{ standalone: true }"
            (ngModelChange)="to.set($event)"
          />
        </div>
      </div>

      @if (!periodValid()) {
        <div
          class="bo-field-error ai-block"
          style="padding-top: 12px;"
          data-testid="usage-period-error"
        >
          Il periodo non è valido.
        </div>
      } @else if (loadFailed()) {
        <div class="ai-empty" data-testid="usage-failed">Impossibile caricare il consumo.</div>
      } @else if (daily(); as report) {
        @if (report.totals.requests > 0) {
          <div class="ai-tiles">
            <div>
              <div class="ai-tile-value" data-testid="tile-requests">
                {{ count(report.totals.requests) }}
              </div>
              <div class="ai-tile-label">Richieste</div>
            </div>
            <div>
              <div class="ai-tile-value" data-testid="tile-tokens">
                {{ count(tokensOf(report.totals)) }}
              </div>
              <div class="ai-tile-label">Token</div>
            </div>
            <div>
              <div class="ai-tile-value" data-testid="tile-cost">
                {{ usd(report.totals.costUsd) }}
              </div>
              <div class="ai-tile-label">Costo stimato</div>
            </div>
            <div>
              <div class="ai-tile-value" data-testid="tile-failed">
                {{ count(report.totals.failed) }}
              </div>
              <div class="ai-tile-label">Falliti o rifiutati</div>
            </div>
          </div>
        } @else {
          <div class="ai-empty" data-testid="usage-empty">Nessun consumo nel periodo</div>
        }

        <div class="ai-block" data-testid="budget">
          <div class="ai-meter-label">
            Budget del mese: {{ usd(report.budget.monthSpendUsd) }} su
            {{ usd(report.budget.monthlyBudgetUsd) }} (stima)
          </div>
          <div
            class="ai-meter"
            role="meter"
            aria-label="Budget del mese"
            aria-valuemin="0"
            aria-valuemax="100"
            [attr.aria-valuenow]="budgetPercent()"
          >
            <div
              class="ai-meter-fill"
              [class.over]="budgetPercent() >= 100"
              data-testid="budget-fill"
              [style.width.%]="budgetPercent()"
            ></div>
          </div>
        </div>

        @if (report.totals.requests > 0) {
          <div class="ai-block">
            <div class="ai-chart-head">
              <div class="bo-card-section-title">{{ metricName() }} per giorno</div>
              <select
                class="bo-select"
                aria-label="Misura del grafico"
                data-testid="chart-metric"
                [ngModel]="metric()"
                [ngModelOptions]="{ standalone: true }"
                (ngModelChange)="metric.set($event)"
              >
                <option value="tokens">Token</option>
                <option value="cost">Costo stimato</option>
              </select>
            </div>
            <app-ai-daily-chart
              [points]="chartPoints()"
              [format]="chartFormat()"
              [seriesName]="metricName()"
            />
          </div>

          <div class="ai-filters" style="padding-top: 0;">
            <div class="bo-field">
              <label for="ai-group">Raggruppa per</label>
              <select
                id="ai-group"
                class="bo-select"
                data-testid="usage-group"
                [ngModel]="groupBy()"
                [ngModelOptions]="{ standalone: true }"
                (ngModelChange)="groupBy.set($event)"
              >
                <option value="task">Compito</option>
                <option value="profile">Profilo</option>
                <option value="user">Utente</option>
                <option value="day">Giorno</option>
              </select>
            </div>
          </div>
          <p-table
            [value]="tableRows()"
            styleClass="bo-table"
            [tableStyle]="{ 'min-width': '640px' }"
          >
            <ng-template pTemplate="header">
              <tr>
                <th pSortableColumn="name">{{ groupLabel() }} <p-sortIcon field="name" /></th>
                <th pSortableColumn="requests">Richieste <p-sortIcon field="requests" /></th>
                <th pSortableColumn="tokens">Token <p-sortIcon field="tokens" /></th>
                <th pSortableColumn="costUsd">Costo stimato <p-sortIcon field="costUsd" /></th>
                <th pSortableColumn="avgLatencyMs">
                  Latenza media <p-sortIcon field="avgLatencyMs" />
                </th>
                <th pSortableColumn="failed">Falliti o rifiutati <p-sortIcon field="failed" /></th>
              </tr>
            </ng-template>
            <ng-template pTemplate="body" let-row>
              <tr data-testid="usage-row">
                <td>{{ row.name }}</td>
                <td>{{ count(row.requests) }}</td>
                <td>{{ count(row.tokens) }}</td>
                <td>{{ usd(row.costUsd) }}</td>
                <td>{{ count(row.avgLatencyMs) }} ms</td>
                <td>{{ count(row.failed) }}</td>
              </tr>
            </ng-template>
          </p-table>
        }

        @if (cappedProfiles().length > 0) {
          <div class="ai-block" style="padding-top: 12px;" data-testid="profile-caps">
            <div class="bo-card-section-title">Tetti dei profili (stima)</div>
            @for (p of cappedProfiles(); track p.profileId) {
              <div class="ai-meter-label" data-testid="profile-cap-row">
                {{ p.name }}: {{ usd(p.monthSpendUsd) }} su {{ usd(p.monthlyCapUsd!) }}
              </div>
            }
          </div>
        }
      } @else {
        <div class="ai-empty">Caricamento…</div>
      }
    </div>
  `,
})
export class AiUsageSectionComponent {
  readonly campaignId = input.required<string>();
  readonly refreshKey = input(0);

  private readonly api = inject(AiApiService);

  protected readonly from = signal(monthStart());
  protected readonly to = signal(monthEnd());
  protected readonly groupBy = signal<AiUsageGroup>('task');
  protected readonly metric = signal<ChartMetric>('tokens');
  protected readonly loadFailed = signal(false);
  protected readonly daily = signal<AiUsageReport | null>(null);
  private readonly grouped = signal<AiUsageReport | null>(null);
  private readonly profileUsage = signal<AiProfileUsage[]>([]);

  protected readonly periodValid = computed(() => {
    const [from, to] = [this.from(), this.to()];
    return !!from && !!to && from <= to;
  });

  protected readonly budgetPercent = computed(() => {
    const budget = this.daily()?.budget;
    if (!budget) return 0;
    if (budget.monthlyBudgetUsd <= 0) return budget.monthSpendUsd > 0 ? 100 : 0;
    return Math.min(100, Math.round((budget.monthSpendUsd / budget.monthlyBudgetUsd) * 100));
  });

  protected readonly metricName = computed(() =>
    this.metric() === 'cost' ? 'Costo stimato' : 'Token',
  );

  protected readonly chartFormat = computed(() =>
    this.metric() === 'cost' ? formatUsd : formatCount,
  );

  protected readonly chartPoints = computed<DailyPoint[]>(() => {
    const metric = this.metric();
    const rows = this.daily()?.rows ?? [];
    return fillDays(
      this.from(),
      this.to(),
      rows.map((row) => ({
        day: row.key,
        value: metric === 'cost' ? row.costUsd : totalTokens(row),
      })),
    );
  });

  protected readonly groupLabel = computed(
    () => GROUP_LABELS[this.grouped()?.groupBy ?? this.groupBy()],
  );

  protected readonly tableRows = computed(() => {
    const report = this.grouped();
    if (!report) return [];
    return report.rows.map((row) => ({
      name: this.rowName(row, report.groupBy),
      requests: row.requests,
      tokens: totalTokens(row),
      costUsd: row.costUsd,
      avgLatencyMs: row.avgLatencyMs,
      failed: row.failed,
    }));
  });

  protected readonly cappedProfiles = computed(() =>
    this.profileUsage().filter((p) => p.monthlyCapUsd !== null),
  );

  constructor() {
    effect((onCleanup) => {
      this.refreshKey();
      const id = this.campaignId();
      if (!this.periodValid()) return;
      const query = { from: `${this.from()}T00:00:00.000Z`, to: dayAfter(this.to()) };
      const sub = this.api.usage(id, { ...query, groupBy: 'day' }).subscribe({
        next: (report) => {
          this.loadFailed.set(false);
          this.daily.set(report);
        },
        error: () => this.loadFailed.set(true),
      });
      onCleanup(() => sub.unsubscribe());
    });

    effect((onCleanup) => {
      this.refreshKey();
      const id = this.campaignId();
      const groupBy = this.groupBy();
      if (!this.periodValid()) return;
      const query = { from: `${this.from()}T00:00:00.000Z`, to: dayAfter(this.to()) };
      const sub = this.api.usage(id, { ...query, groupBy }).subscribe({
        next: (report) => this.grouped.set(report),
        error: () => this.grouped.set(null),
      });
      onCleanup(() => sub.unsubscribe());
    });

    effect((onCleanup) => {
      this.refreshKey();
      const sub = this.api.profilesUsage().subscribe({
        next: (usage) => this.profileUsage.set(usage),
        error: () => this.profileUsage.set([]),
      });
      onCleanup(() => sub.unsubscribe());
    });
  }

  protected tokensOf(totals: AiUsageReport['totals']): number {
    return totalTokens(totals);
  }

  protected usd(value: number): string {
    return formatUsd(value);
  }

  protected count(value: number): string {
    return formatCount(value);
  }

  private rowName(row: AiUsageRow, groupBy: AiUsageGroup): string {
    switch (groupBy) {
      case 'task':
        return AI_TASK_LABELS[row.key as AiTask] ?? row.key;
      case 'profile':
        return row.profileName ?? row.key;
      case 'user':
        return row.username ?? 'Utente eliminato';
      default:
        return row.key;
    }
  }
}
