import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MessageService } from 'primeng/api';
import { AiApiService } from '../../core/ai/ai-api.service';
import {
  formatUsd,
  isPaidProfile,
  type AiCampaignConfig,
  type AiLimits,
  type AiProfile,
} from '../../core/ai/ai.types';

type LimitDraft = { [K in keyof AiLimits]: number | null };

const isPositiveInt = (value: number | null) =>
  value !== null && Number.isInteger(value) && value >= 1;

/** Per-user limits and the monthly budget, checked before anything is sent. */
@Component({
  selector: 'app-ai-limits-section',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ai-limits {
      padding: 12px;
    }
    .ai-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 0 12px;
    }
    .ai-warning {
      margin-bottom: 12px;
      padding: 8px 10px;
      border-radius: var(--bo-radius-sm);
      font-size: 12.5px;
      color: var(--bo-warn);
      background: var(--bo-warn-soft);
    }
  `,
  template: `
    <form class="bo-card ai-limits" (ngSubmit)="save()">
      @if (showZeroBudgetWarning()) {
        <div class="ai-warning" role="status" data-testid="zero-budget-warning">
          ⚠ Budget a zero: i profili a pagamento collegati non possono essere usati finché non
          imposti un budget.
        </div>
      }

      <div class="ai-grid">
        <div class="bo-field">
          <label for="ai-rpm">Richieste al minuto per utente</label>
          <input
            id="ai-rpm"
            name="requestsPerMinutePerUser"
            type="number"
            min="1"
            class="bo-input"
            data-testid="limit-rpm"
            [ngModel]="draft().requestsPerMinutePerUser"
            (ngModelChange)="set('requestsPerMinutePerUser', $event)"
          />
          @if (errors().requestsPerMinutePerUser) {
            <span class="bo-field-error" data-testid="limit-rpm-error"
              >Inserisci un intero da 1 in su.</span
            >
          }
        </div>
        <div class="bo-field">
          <label for="ai-tpd">Token al giorno per utente</label>
          <input
            id="ai-tpd"
            name="tokensPerDayPerUser"
            type="number"
            min="1"
            class="bo-input"
            data-testid="limit-tpd"
            [ngModel]="draft().tokensPerDayPerUser"
            (ngModelChange)="set('tokensPerDayPerUser', $event)"
          />
          @if (errors().tokensPerDayPerUser) {
            <span class="bo-field-error">Inserisci un intero da 1 in su.</span>
          }
        </div>
        <div class="bo-field">
          <label for="ai-pending">Richieste in attesa per utente</label>
          <input
            id="ai-pending"
            name="maxPendingPerUser"
            type="number"
            min="1"
            class="bo-input"
            data-testid="limit-pending"
            [ngModel]="draft().maxPendingPerUser"
            (ngModelChange)="set('maxPendingPerUser', $event)"
          />
          @if (errors().maxPendingPerUser) {
            <span class="bo-field-error">Inserisci un intero da 1 in su.</span>
          }
        </div>
        <div class="bo-field">
          <label for="ai-budget">Budget mensile (USD)</label>
          <input
            id="ai-budget"
            name="monthlyBudgetUsd"
            type="number"
            min="0"
            step="any"
            class="bo-input"
            data-testid="limit-budget"
            [ngModel]="draft().monthlyBudgetUsd"
            (ngModelChange)="set('monthlyBudgetUsd', $event)"
          />
          @if (errors().monthlyBudgetUsd) {
            <span class="bo-field-error" data-testid="limit-budget-error"
              >Inserisci un importo da 0 in su.</span
            >
          }
          <span class="hint" data-testid="month-spend">
            Speso questo mese: {{ monthSpend() === null ? '…' : usd(monthSpend()!) }} (stima)
          </span>
        </div>
      </div>

      <button type="submit" class="bo-btn primary" data-testid="limits-save" [disabled]="saving()">
        {{ saving() ? 'Salvataggio…' : 'Salva' }}
      </button>
    </form>
  `,
})
export class AiLimitsSectionComponent {
  readonly campaignId = input.required<string>();
  readonly profiles = input.required<AiProfile[]>();
  readonly config = input.required<AiCampaignConfig>();
  readonly refreshKey = input(0);
  readonly configChanged = output<AiCampaignConfig>();

  private readonly api = inject(AiApiService);
  private readonly messages = inject(MessageService);

  protected readonly draft = signal<LimitDraft>({
    requestsPerMinutePerUser: null,
    tokensPerDayPerUser: null,
    maxPendingPerUser: null,
    monthlyBudgetUsd: null,
  });
  protected readonly monthSpend = signal<number | null>(null);
  protected readonly saving = signal(false);
  private readonly submitted = signal(false);

  /** Compared by value: linking a profile elsewhere must not discard an unsaved edit. */
  private readonly savedLimits = computed(() => this.config().limits, {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  protected readonly errors = computed(() => {
    const d = this.draft();
    const show = this.submitted();
    return {
      requestsPerMinutePerUser: show && !isPositiveInt(d.requestsPerMinutePerUser),
      tokensPerDayPerUser: show && !isPositiveInt(d.tokensPerDayPerUser),
      maxPendingPerUser: show && !isPositiveInt(d.maxPendingPerUser),
      monthlyBudgetUsd: show && (d.monthlyBudgetUsd === null || d.monthlyBudgetUsd < 0),
    };
  });

  /** Reads the saved budget: an unsaved edit has not changed what the gateway does. */
  protected readonly showZeroBudgetWarning = computed(() => {
    const { linkedProfileIds, limits } = this.config();
    return (
      limits.monthlyBudgetUsd === 0 &&
      this.profiles().some((p) => linkedProfileIds.includes(p.id) && isPaidProfile(p))
    );
  });

  constructor() {
    effect(() => {
      this.draft.set({ ...this.savedLimits() });
      this.submitted.set(false);
    });
    effect(() => {
      this.refreshKey();
      this.api.usage(this.campaignId(), { groupBy: 'task' }).subscribe({
        next: (report) => this.monthSpend.set(report.budget.monthSpendUsd),
        error: () => this.monthSpend.set(null),
      });
    });
  }

  protected usd(value: number): string {
    return formatUsd(value);
  }

  protected set(field: keyof AiLimits, value: number | null): void {
    this.draft.update((d) => ({ ...d, [field]: value }));
  }

  protected save(): void {
    this.submitted.set(true);
    if (Object.values(this.errors()).some(Boolean) || this.saving()) return;
    this.saving.set(true);
    this.api.updateLimits(this.campaignId(), this.draft() as AiLimits).subscribe({
      next: (config) => {
        this.saving.set(false);
        this.configChanged.emit(config);
        this.messages.add({ severity: 'success', summary: 'Limiti salvati' });
      },
      error: () => {
        this.saving.set(false);
        this.messages.add({ severity: 'error', summary: 'Errore durante il salvataggio' });
      },
    });
  }
}
