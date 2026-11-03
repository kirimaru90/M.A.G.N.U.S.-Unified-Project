import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { catchError, of, Subject, switchMap } from 'rxjs';
import { ConfirmationService, MessageService } from 'primeng/api';
import { TableModule } from 'primeng/table';
import { AiApiService } from '../../core/ai/ai-api.service';
import {
  AI_STATE_LABELS,
  AI_TASKS,
  AI_TASK_LABELS,
  describeAiError,
  formatCount,
  formatUsd,
  type AiCampaignConfig,
  type AiProfile,
  type AiState,
  type AiTask,
  type AiTaskAvailability,
  type AiTrialResult,
} from '../../core/ai/ai.types';

const REFRESH_MS = 30_000;
const MAX_PROMPT = 2000;

/** Which profiles serve the campaign, for which tasks, and a trial to prove it. */
@Component({
  selector: 'app-ai-campaign-section',
  standalone: true,
  imports: [FormsModule, TableModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ai-card-title {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 12px 0;
    }
    .ai-stack {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .ai-trial {
      padding: 12px;
    }
    .ai-result {
      white-space: pre-wrap;
      margin: 12px 0 6px;
    }
    .ai-meta {
      font-size: 12px;
      color: var(--bo-text-muted);
    }
  `,
  template: `
    <div class="ai-stack">
      <div class="bo-card">
        <div class="ai-card-title">
          <div class="bo-card-section-title">Profili collegati</div>
        </div>
        <p-table [value]="linkRows()" sortField="name" [sortOrder]="1" styleClass="bo-table">
          <ng-template pTemplate="header">
            <tr>
              <th pSortableColumn="name">Profilo <p-sortIcon field="name" /></th>
              <th pSortableColumn="linked">Collegato <p-sortIcon field="linked" /></th>
              <th>Azioni</th>
            </tr>
          </ng-template>
          <ng-template pTemplate="body" let-row>
            <tr data-testid="link-row">
              <td>{{ row.name }}</td>
              <td>
                <span class="bo-pill" [class.active]="row.linked">{{
                  row.linked ? 'Sì' : 'No'
                }}</span>
              </td>
              <td>
                @if (row.linked) {
                  <button
                    type="button"
                    class="bo-btn ghost"
                    data-testid="unlink"
                    (click)="unlink(row)"
                  >
                    Scollega
                  </button>
                } @else {
                  <button type="button" class="bo-btn ghost" data-testid="link" (click)="link(row)">
                    Collega
                  </button>
                }
              </td>
            </tr>
          </ng-template>
          <ng-template pTemplate="emptymessage">
            <tr>
              <td colspan="3" style="text-align: center; color: var(--bo-text-faint);">
                Nessun profilo
              </td>
            </tr>
          </ng-template>
        </p-table>
      </div>

      <div class="bo-card">
        <div class="ai-card-title">
          <div class="bo-card-section-title">Compiti</div>
          <button
            type="button"
            class="bo-btn ghost"
            data-testid="refresh-availability"
            (click)="refresh()"
          >
            Aggiorna
          </button>
        </div>
        <p-table [value]="taskRows()" styleClass="bo-table">
          <ng-template pTemplate="header">
            <tr>
              <th>Compito</th>
              <th>Profilo</th>
              <th>Stato</th>
            </tr>
          </ng-template>
          <ng-template pTemplate="body" let-row>
            <tr data-testid="task-row">
              <td>{{ row.label }}</td>
              <td>
                <select
                  class="bo-select"
                  [attr.aria-label]="row.label"
                  [attr.data-testid]="'assign-' + row.task"
                  [ngModel]="row.profileId"
                  [ngModelOptions]="{ standalone: true }"
                  (ngModelChange)="assign(row.task, $event)"
                >
                  <option value="">Nessuno</option>
                  @for (p of linkedProfiles(); track p.id) {
                    <option [value]="p.id">{{ p.name }}</option>
                  }
                </select>
              </td>
              <td>
                <span
                  class="bo-pill"
                  [class]="stateClass(row.state)"
                  [attr.data-testid]="'state-' + row.task"
                >
                  {{ stateLabel(row.state) }}
                </span>
              </td>
            </tr>
          </ng-template>
        </p-table>
      </div>

      <div class="bo-card ai-trial">
        <div class="bo-card-section-title">Generazione di prova</div>
        <div class="bo-field">
          <label for="ai-trial-task">Compito</label>
          <select
            id="ai-trial-task"
            class="bo-select"
            data-testid="trial-task"
            [ngModel]="trialTask()"
            [ngModelOptions]="{ standalone: true }"
            (ngModelChange)="trialTask.set($event)"
          >
            @for (t of tasks; track t) {
              <option [value]="t">{{ taskLabels[t] }}</option>
            }
          </select>
        </div>
        <div class="bo-field">
          <label for="ai-trial-prompt">Prompt</label>
          <textarea
            id="ai-trial-prompt"
            class="bo-input textarea"
            rows="3"
            [attr.maxlength]="maxPrompt"
            data-testid="trial-prompt"
            [ngModel]="trialPrompt()"
            [ngModelOptions]="{ standalone: true }"
            (ngModelChange)="trialPrompt.set($event)"
          ></textarea>
        </div>
        <button
          type="button"
          class="bo-btn primary"
          data-testid="trial-run"
          [disabled]="!canRunTrial()"
          (click)="runTrial()"
        >
          {{ trialRunning() ? 'Generazione…' : 'Esegui prova' }}
        </button>

        @if (trialError(); as error) {
          <div class="bo-field-error" style="margin-top: 12px;" data-testid="trial-error">
            {{ error }}
          </div>
        }
        @if (trialResult(); as result) {
          <div data-testid="trial-result">
            <p class="ai-result">{{ result.text }}</p>
            <div class="ai-meta">
              {{ result.profileName }} · {{ result.model }} · {{ tokensOf(result) }} token{{
                result.usageEstimated ? ' (stimati)' : ''
              }}
              · {{ usd(result.costUsd) }} (stima) · {{ result.latencyMs }} ms
            </div>
          </div>
        }
      </div>
    </div>
  `,
})
export class AiCampaignSectionComponent {
  readonly campaignId = input.required<string>();
  readonly profiles = input.required<AiProfile[]>();
  readonly config = input.required<AiCampaignConfig>();
  readonly configChanged = output<AiCampaignConfig>();
  readonly usageChanged = output<void>();

  private readonly api = inject(AiApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly messages = inject(MessageService);

  protected readonly tasks = AI_TASKS;
  protected readonly taskLabels = AI_TASK_LABELS;
  protected readonly maxPrompt = MAX_PROMPT;

  private readonly availability = signal<AiTaskAvailability[]>([]);
  private readonly refresh$ = new Subject<string>();

  protected readonly trialTask = signal<AiTask>('assistant');
  protected readonly trialPrompt = signal('');
  protected readonly trialRunning = signal(false);
  protected readonly trialResult = signal<AiTrialResult | null>(null);
  protected readonly trialError = signal<string | null>(null);

  protected readonly linkedProfiles = computed(() => {
    const linked = this.config().linkedProfileIds;
    return this.profiles().filter((p) => linked.includes(p.id));
  });

  protected readonly linkRows = computed(() => {
    const linked = this.config().linkedProfileIds;
    return this.profiles().map((p) => ({ id: p.id, name: p.name, linked: linked.includes(p.id) }));
  });

  protected readonly taskRows = computed(() => {
    const assignments = this.config().assignments;
    const states = this.availability();
    return AI_TASKS.map((task) => ({
      task,
      label: AI_TASK_LABELS[task],
      profileId: assignments[task] ?? '',
      state: states.find((s) => s.task === task)?.state ?? null,
    }));
  });

  protected readonly canRunTrial = computed(
    () => this.trialPrompt().trim().length > 0 && !this.trialRunning(),
  );

  constructor() {
    this.refresh$
      .pipe(
        // The newest read wins, so a slow answer about another campaign is dropped.
        switchMap((id) => this.api.availability(id).pipe(catchError(() => of(null)))),
        takeUntilDestroyed(),
      )
      .subscribe((availability) => this.availability.set(availability?.tasks ?? []));

    // Follows the campaign: reads at once, then every 30 seconds while visible.
    effect(() => {
      this.availability.set([]);
      this.refresh$.next(this.campaignId());
    });

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') this.refresh();
    }, REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected refresh(): void {
    this.refresh$.next(this.campaignId());
  }

  protected stateLabel(state: AiState | null): string {
    return state ? AI_STATE_LABELS[state] : '…';
  }

  protected stateClass(state: AiState | null): string {
    if (state === 'available') return 'bo-pill active';
    if (state === 'starting' || state === 'budget_exhausted') return 'bo-pill warn';
    if (state === 'unreachable' || state === 'auth_error') return 'bo-pill danger';
    return 'bo-pill';
  }

  protected tokensOf(result: AiTrialResult): string {
    const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = result.usage;
    return formatCount(inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens);
  }

  protected usd(value: number): string {
    return formatUsd(value);
  }

  protected link(profile: { id: string }): void {
    this.api.linkProfile(this.campaignId(), profile.id).subscribe({
      next: (config) => {
        this.configChanged.emit(config);
        this.refresh();
      },
      error: () => this.fail('Errore durante il collegamento'),
    });
  }

  /** Confirms only when something would be lost, naming the tasks affected. */
  protected unlink(profile: { id: string; name: string }): void {
    const assignments = this.config().assignments;
    const affected = AI_TASKS.filter((t) => assignments[t] === profile.id);
    if (affected.length === 0) {
      this.doUnlink(profile.id);
      return;
    }
    const names = affected.map((t) => AI_TASK_LABELS[t]).join(', ');
    this.confirmation.confirm({
      message: `«${profile.name}» è assegnato a: ${names}. Scollegandolo questi compiti resteranno senza profilo.`,
      acceptButtonStyleClass: 'p-button-danger',
      acceptLabel: 'Scollega',
      rejectLabel: 'Annulla',
      accept: () => this.doUnlink(profile.id),
    });
  }

  private doUnlink(profileId: string): void {
    const id = this.campaignId();
    this.api
      .unlinkProfile(id, profileId)
      .pipe(switchMap(() => this.api.getConfig(id)))
      .subscribe({
        next: (config) => {
          this.configChanged.emit(config);
          this.refresh();
        },
        error: () => this.fail('Errore durante lo scollegamento'),
      });
  }

  protected assign(task: AiTask, profileId: string): void {
    this.api.updateAssignments(this.campaignId(), { [task]: profileId || null }).subscribe({
      next: (config) => {
        this.configChanged.emit(config);
        this.refresh();
      },
      error: () => this.fail("Errore durante l'assegnazione"),
    });
  }

  protected runTrial(): void {
    if (!this.canRunTrial()) return;
    this.trialRunning.set(true);
    this.trialResult.set(null);
    this.trialError.set(null);
    this.api.trial(this.campaignId(), this.trialTask(), this.trialPrompt().trim()).subscribe({
      next: (result) => {
        this.trialRunning.set(false);
        this.trialResult.set(result);
        this.afterTrial();
      },
      error: (err) => {
        this.trialRunning.set(false);
        this.trialError.set(describeAiError(err));
        this.afterTrial();
      },
    });
  }

  /** A refused attempt is counted too, and a failure may have changed a state. */
  private afterTrial(): void {
    this.usageChanged.emit();
    this.refresh();
  }

  private fail(summary: string): void {
    this.messages.add({ severity: 'error', summary });
  }
}
