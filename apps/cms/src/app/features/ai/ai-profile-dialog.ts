import { HttpErrorResponse } from '@angular/common/http';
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
import { Checkbox } from 'primeng/checkbox';
import { Dialog } from 'primeng/dialog';
import { AiApiService } from '../../core/ai/ai-api.service';
import {
  AI_PROFILE_TYPE_LABELS,
  type AiProfile,
  type CreateAiProfileBody,
  type UpdateAiProfileBody,
} from '../../core/ai/ai.types';
import { DialogActionsComponent } from '../../shared/dialog-actions/dialog-actions';

interface ProfileDraft {
  name: string;
  type: AiProfile['type'];
  baseUrl: string;
  model: string;
  contextTokens: number | null;
  maxOutputTokens: number | null;
  maxConcurrent: number | null;
  maxQueued: number | null;
  timeoutMs: number | null;
  isEnabled: boolean;
  priceInput: number | null;
  priceOutput: number | null;
  priceCacheRead: number | null;
  priceCacheWrite: number | null;
  monthlyCapUsd: number | null;
}

/** What happens to the stored key on save. The stored key itself is never shown. */
type KeyMode = 'keep' | 'replace' | 'remove';

const EMPTY_DRAFT: ProfileDraft = {
  name: '',
  type: 'openai-compat',
  baseUrl: '',
  model: '',
  contextTokens: null,
  maxOutputTokens: null,
  maxConcurrent: 1,
  maxQueued: 10,
  timeoutMs: 120000,
  isEnabled: true,
  priceInput: 0,
  priceOutput: 0,
  priceCacheRead: 0,
  priceCacheWrite: 0,
  monthlyCapUsd: null,
};

function toDraft(p: AiProfile): ProfileDraft {
  return {
    name: p.name,
    type: p.type,
    baseUrl: p.baseUrl ?? '',
    model: p.model,
    contextTokens: p.contextTokens,
    maxOutputTokens: p.maxOutputTokens,
    maxConcurrent: p.maxConcurrent,
    maxQueued: p.maxQueued,
    timeoutMs: p.timeoutMs,
    isEnabled: p.isEnabled,
    priceInput: p.prices.input,
    priceOutput: p.prices.output,
    priceCacheRead: p.prices.cacheRead,
    priceCacheWrite: p.prices.cacheWrite,
    monthlyCapUsd: p.monthlyCapUsd,
  };
}

const isInt = (value: number | null, min: number) =>
  value !== null && Number.isInteger(value) && value >= min;
const isAmount = (value: number | null) => value !== null && value >= 0;

/** The first thing wrong with a draft, or null. Mirrors the API's rules. */
export function draftError(d: ProfileDraft): string | null {
  if (!d.name.trim()) return 'Il nome è obbligatorio.';
  if (!d.model.trim()) return 'Il modello è obbligatorio.';
  const url = d.baseUrl.trim();
  if (d.type === 'openai-compat' && !url) {
    return "L'URL è obbligatorio per i profili compatibili OpenAI.";
  }
  if (url && !/^https?:\/\/\S+$/i.test(url)) return "L'URL deve iniziare con http:// o https://.";
  if (!isInt(d.contextTokens, 1) || !isInt(d.maxOutputTokens, 1)) {
    return 'Contesto e token in uscita devono essere interi positivi.';
  }
  if (d.maxOutputTokens! >= d.contextTokens!) {
    return 'I token in uscita devono essere meno del contesto.';
  }
  if (!isInt(d.maxConcurrent, 1) || !isInt(d.maxQueued, 0) || !isInt(d.timeoutMs, 1)) {
    return 'Concorrenza, coda e timeout non sono validi.';
  }
  const prices = [d.priceInput, d.priceOutput, d.priceCacheRead, d.priceCacheWrite];
  if (!prices.every(isAmount)) return 'I prezzi non possono essere negativi o vuoti.';
  if (d.monthlyCapUsd !== null && d.monthlyCapUsd < 0) return 'Il tetto non può essere negativo.';
  return null;
}

/** Creates and edits a profile, with a write-only API key field. */
@Component({
  selector: 'app-ai-profile-dialog',
  standalone: true,
  imports: [Dialog, FormsModule, Checkbox, DialogActionsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ai-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0 12px;
    }
    .ai-key {
      display: flex;
      align-items: center;
      gap: 8px;
    }
  `,
  template: `
    <p-dialog
      [visible]="visible()"
      (visibleChange)="closed.emit()"
      [header]="profile() ? 'Modifica profilo' : 'Nuovo profilo'"
      [modal]="true"
      [style]="{ width: '560px' }"
      [draggable]="false"
      [resizable]="false"
    >
      <form (ngSubmit)="onSubmit()">
        <div class="bo-field">
          <label for="aip-name">Nome</label>
          <input
            id="aip-name"
            name="name"
            class="bo-input w-full"
            data-testid="profile-name"
            [ngModel]="draft().name"
            (ngModelChange)="set('name', $event)"
          />
        </div>

        <div class="ai-grid">
          <div class="bo-field">
            <label for="aip-type">Tipo</label>
            <select
              id="aip-type"
              name="type"
              class="bo-select w-full"
              data-testid="profile-type"
              [ngModel]="draft().type"
              (ngModelChange)="set('type', $event)"
            >
              <option value="openai-compat">{{ typeLabels['openai-compat'] }}</option>
              <option value="anthropic">{{ typeLabels.anthropic }}</option>
            </select>
          </div>
          <div class="bo-field">
            <label for="aip-model">Modello</label>
            <input
              id="aip-model"
              name="model"
              class="bo-input w-full"
              data-testid="profile-model"
              [ngModel]="draft().model"
              (ngModelChange)="set('model', $event)"
            />
          </div>
        </div>

        <div class="bo-field">
          <label for="aip-url"
            >URL{{ draft().type === 'openai-compat' ? '' : ' (facoltativo)' }}</label
          >
          <input
            id="aip-url"
            name="baseUrl"
            class="bo-input w-full mono"
            data-testid="profile-url"
            placeholder="http://100.64.0.2:8080/v1"
            [ngModel]="draft().baseUrl"
            (ngModelChange)="set('baseUrl', $event)"
          />
        </div>

        <div class="ai-grid">
          <div class="bo-field">
            <label for="aip-context">Contesto (token)</label>
            <input
              id="aip-context"
              name="contextTokens"
              type="number"
              min="1"
              class="bo-input w-full"
              data-testid="profile-context"
              [ngModel]="draft().contextTokens"
              (ngModelChange)="set('contextTokens', $event)"
            />
            <span class="hint">Deve coincidere con quello impostato sul server.</span>
          </div>
          <div class="bo-field">
            <label for="aip-output">Massimo in uscita (token)</label>
            <input
              id="aip-output"
              name="maxOutputTokens"
              type="number"
              min="1"
              class="bo-input w-full"
              data-testid="profile-output"
              [ngModel]="draft().maxOutputTokens"
              (ngModelChange)="set('maxOutputTokens', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-concurrent">Chiamate contemporanee</label>
            <input
              id="aip-concurrent"
              name="maxConcurrent"
              type="number"
              min="1"
              class="bo-input w-full"
              [ngModel]="draft().maxConcurrent"
              (ngModelChange)="set('maxConcurrent', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-queued">Richieste in coda</label>
            <input
              id="aip-queued"
              name="maxQueued"
              type="number"
              min="0"
              class="bo-input w-full"
              [ngModel]="draft().maxQueued"
              (ngModelChange)="set('maxQueued', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-timeout">Timeout (ms)</label>
            <input
              id="aip-timeout"
              name="timeoutMs"
              type="number"
              min="1"
              class="bo-input w-full"
              [ngModel]="draft().timeoutMs"
              (ngModelChange)="set('timeoutMs', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-cap">Tetto mensile (USD)</label>
            <input
              id="aip-cap"
              name="monthlyCapUsd"
              type="number"
              min="0"
              step="any"
              class="bo-input w-full"
              data-testid="profile-cap"
              [ngModel]="draft().monthlyCapUsd"
              (ngModelChange)="set('monthlyCapUsd', $event)"
            />
            <span class="hint">Vuoto: nessun tetto.</span>
          </div>
        </div>

        <div class="bo-card-section-title">Prezzi (USD per milione di token)</div>
        <div class="ai-grid">
          <div class="bo-field">
            <label for="aip-input">Input</label>
            <input
              id="aip-input"
              name="priceInput"
              type="number"
              min="0"
              step="any"
              class="bo-input w-full"
              data-testid="profile-price-input"
              [ngModel]="draft().priceInput"
              (ngModelChange)="set('priceInput', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-output-price">Output</label>
            <input
              id="aip-output-price"
              name="priceOutput"
              type="number"
              min="0"
              step="any"
              class="bo-input w-full"
              [ngModel]="draft().priceOutput"
              (ngModelChange)="set('priceOutput', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-cache-read">Lettura cache</label>
            <input
              id="aip-cache-read"
              name="priceCacheRead"
              type="number"
              min="0"
              step="any"
              class="bo-input w-full"
              [ngModel]="draft().priceCacheRead"
              (ngModelChange)="set('priceCacheRead', $event)"
            />
          </div>
          <div class="bo-field">
            <label for="aip-cache-write">Scrittura cache</label>
            <input
              id="aip-cache-write"
              name="priceCacheWrite"
              type="number"
              min="0"
              step="any"
              class="bo-input w-full"
              [ngModel]="draft().priceCacheWrite"
              (ngModelChange)="set('priceCacheWrite', $event)"
            />
          </div>
        </div>

        <div class="bo-field" data-testid="profile-key-field">
          <label for="aip-key">Chiave API</label>
          @if (showKeyInput()) {
            <div class="ai-key">
              <input
                id="aip-key"
                name="apiKey"
                type="password"
                autocomplete="new-password"
                class="bo-input w-full mono"
                data-testid="profile-key-input"
                [ngModel]="newKey()"
                (ngModelChange)="newKey.set($event)"
              />
              @if (profile()?.hasApiKey) {
                <button
                  type="button"
                  class="bo-btn ghost"
                  data-testid="key-keep"
                  (click)="setKeyMode('keep')"
                >
                  Annulla
                </button>
              }
            </div>
          } @else if (keyMode() === 'remove') {
            <div class="ai-key">
              <span data-testid="key-status">Verrà rimossa al salvataggio</span>
              <button
                type="button"
                class="bo-btn ghost"
                data-testid="key-keep"
                (click)="setKeyMode('keep')"
              >
                Annulla
              </button>
            </div>
          } @else {
            <div class="ai-key">
              <span class="bo-pill active" data-testid="key-status">
                Configurata{{ profile()?.apiKeyLast4 ? ' ····' + profile()?.apiKeyLast4 : '' }}
              </span>
              <button
                type="button"
                class="bo-btn ghost"
                data-testid="key-replace"
                (click)="setKeyMode('replace')"
              >
                Sostituisci
              </button>
              <button
                type="button"
                class="bo-btn ghost danger"
                data-testid="key-remove"
                (click)="setKeyMode('remove')"
              >
                Rimuovi
              </button>
            </div>
          }
        </div>

        <div style="display: flex; align-items: center; gap: 8px;">
          <p-checkbox
            [binary]="true"
            inputId="aip-enabled"
            name="isEnabled"
            [ngModel]="draft().isEnabled"
            (ngModelChange)="set('isEnabled', $event)"
          />
          <label class="bo-label" for="aip-enabled">Attivo</label>
        </div>

        <app-dialog-actions
          [error]="apiError() ?? validation()"
          [saving]="saving()"
          [disabled]="validation() !== null"
          (cancelled)="closed.emit()"
        />
      </form>
    </p-dialog>
  `,
})
export class AiProfileDialogComponent {
  readonly visible = input(false);
  readonly profile = input<AiProfile | null>(null);
  readonly closed = output<void>();
  readonly saved = output<void>();

  private readonly api = inject(AiApiService);

  protected readonly typeLabels = AI_PROFILE_TYPE_LABELS;
  protected readonly draft = signal<ProfileDraft>({ ...EMPTY_DRAFT });
  protected readonly keyMode = signal<KeyMode>('keep');
  protected readonly newKey = signal('');
  protected readonly saving = signal(false);
  protected readonly apiError = signal<string | null>(null);

  protected readonly validation = computed(() => draftError(this.draft()));
  /** A profile with no key has nothing to keep or remove: just the input. */
  protected readonly showKeyInput = computed(
    () => !this.profile()?.hasApiKey || this.keyMode() === 'replace',
  );

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      const profile = this.profile();
      this.draft.set(profile ? toDraft(profile) : { ...EMPTY_DRAFT });
      this.keyMode.set('keep');
      this.newKey.set('');
      this.apiError.set(null);
    });
  }

  protected set<K extends keyof ProfileDraft>(field: K, value: ProfileDraft[K]): void {
    this.draft.update((d) => ({ ...d, [field]: value }));
    this.apiError.set(null);
  }

  protected setKeyMode(mode: KeyMode): void {
    this.keyMode.set(mode);
    this.newKey.set('');
  }

  onSubmit(): void {
    if (this.validation() !== null || this.saving()) return;
    const profile = this.profile();
    const request = profile
      ? this.api.updateProfile(profile.id, this.updateBody())
      : this.api.createProfile(this.createBody());

    this.saving.set(true);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        this.saved.emit();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.apiError.set(saveErrorMessage(err));
      },
    });
  }

  private commonFields() {
    const d = this.draft();
    return {
      name: d.name.trim(),
      type: d.type,
      model: d.model.trim(),
      contextTokens: d.contextTokens!,
      maxOutputTokens: d.maxOutputTokens!,
      maxConcurrent: d.maxConcurrent!,
      maxQueued: d.maxQueued!,
      timeoutMs: d.timeoutMs!,
      isEnabled: d.isEnabled,
      prices: {
        input: d.priceInput!,
        output: d.priceOutput!,
        cacheRead: d.priceCacheRead!,
        cacheWrite: d.priceCacheWrite!,
      },
      monthlyCapUsd: d.monthlyCapUsd,
      baseUrl: d.baseUrl.trim() || null,
    };
  }

  private createBody(): CreateAiProfileBody {
    const key = this.newKey().trim();
    return { ...this.commonFields(), ...(key ? { apiKey: key } : {}) };
  }

  /** `apiKey` absent keeps the stored key, a string replaces it, null clears it. */
  private updateBody(): UpdateAiProfileBody {
    const body: UpdateAiProfileBody = this.commonFields();
    const key = this.newKey().trim();
    if (this.keyMode() === 'remove') body.apiKey = null;
    else if (key) body.apiKey = key;
    return body;
  }
}

function saveErrorMessage(err: HttpErrorResponse): string {
  if (err.status === 409) return 'Esiste già un profilo con questo nome.';
  if (err.status === 503) {
    return 'Il server non ha AI_SECRETS_KEY configurata: la chiave API non può essere salvata.';
  }
  return 'Errore durante il salvataggio del profilo.';
}
