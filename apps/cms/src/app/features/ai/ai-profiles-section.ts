import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { ConfirmationService, MessageService } from 'primeng/api';
import { TableModule } from 'primeng/table';
import { AiApiService } from '../../core/ai/ai-api.service';
import {
  AI_PROFILE_TYPE_LABELS,
  AI_STATE_LABELS,
  type AiConnectionTest,
  type AiProfile,
} from '../../core/ai/ai.types';
import { AiProfileDialogComponent } from './ai-profile-dialog';

type TestStatus = 'running' | 'failed' | AiConnectionTest;

/** The global registry of LLM sources: it works with no campaign selected. */
@Component({
  selector: 'app-ai-profiles-section',
  standalone: true,
  imports: [TableModule, AiProfileDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ai-head {
      display: flex;
      justify-content: flex-end;
      padding: 12px 12px 0;
    }
    .ai-test {
      font-size: 12px;
      margin-top: 4px;
      color: var(--bo-text-muted);
    }
    .ai-conflict {
      padding: 12px;
    }
  `,
  template: `
    <div class="bo-card">
      <div class="ai-head">
        <button
          type="button"
          class="bo-btn primary"
          data-testid="new-profile"
          (click)="openDialog(null)"
        >
          Nuovo profilo
        </button>
      </div>

      @if (deleteConflict(); as conflict) {
        <div class="bo-field-error ai-conflict" data-testid="delete-conflict">
          {{ conflict }}
        </div>
      }

      <p-table
        [value]="rows()"
        [tableStyle]="{ 'min-width': '820px' }"
        sortField="name"
        [sortOrder]="1"
        styleClass="bo-table"
      >
        <ng-template pTemplate="header">
          <tr>
            <th pSortableColumn="name">Nome <p-sortIcon field="name" /></th>
            <th pSortableColumn="typeLabel">Tipo <p-sortIcon field="typeLabel" /></th>
            <th pSortableColumn="model">Modello <p-sortIcon field="model" /></th>
            <th pSortableColumn="isEnabled">Attivo <p-sortIcon field="isEnabled" /></th>
            <th pSortableColumn="hasApiKey">Chiave <p-sortIcon field="hasApiKey" /></th>
            <th>Azioni</th>
          </tr>
        </ng-template>

        <ng-template pTemplate="body" let-row>
          <tr data-testid="profile-row">
            <td>{{ row.name }}</td>
            <td>{{ row.typeLabel }}</td>
            <td>{{ row.model }}</td>
            <td>
              <span class="bo-pill" [class.active]="row.isEnabled">
                {{ row.isEnabled ? 'Sì' : 'No' }}
              </span>
            </td>
            <td>{{ row.hasApiKey ? 'Configurata' : '—' }}</td>
            <td>
              <div class="row-actions">
                <button
                  type="button"
                  class="bo-btn ghost"
                  data-testid="test-profile"
                  [disabled]="testOf(row.id) === 'running'"
                  (click)="test(row)"
                >
                  Prova connessione
                </button>
                <button
                  type="button"
                  class="bo-btn ghost"
                  data-testid="edit-profile"
                  (click)="openDialog(row)"
                >
                  Modifica
                </button>
                <button
                  type="button"
                  class="bo-btn ghost danger"
                  data-testid="delete-profile"
                  (click)="confirmDelete(row)"
                >
                  Elimina
                </button>
              </div>
              @switch (testKind(row.id)) {
                @case ('running') {
                  <div class="ai-test" data-testid="test-result">Prova in corso…</div>
                }
                @case ('failed') {
                  <div class="ai-test" data-testid="test-result">Prova non riuscita.</div>
                }
                @case ('done') {
                  <div class="ai-test" data-testid="test-result">
                    {{ testLabel(row.id) }}
                    @if (modelMissing(row.id)) {
                      <span class="bo-pill warn" data-testid="test-model-missing">
                        Modello non elencato dal server
                      </span>
                    }
                  </div>
                }
              }
            </td>
          </tr>
        </ng-template>

        <ng-template pTemplate="emptymessage">
          <tr>
            <td colspan="6" style="text-align: center; color: var(--bo-text-faint);">
              Nessun profilo
            </td>
          </tr>
        </ng-template>
      </p-table>
    </div>

    <app-ai-profile-dialog
      [visible]="dialogOpen()"
      [profile]="editing()"
      (closed)="dialogOpen.set(false)"
      (saved)="onSaved()"
    />
  `,
})
export class AiProfilesSectionComponent {
  readonly profiles = input.required<AiProfile[]>();
  readonly profilesChanged = output<void>();

  private readonly api = inject(AiApiService);
  private readonly confirmation = inject(ConfirmationService);
  private readonly messages = inject(MessageService);

  protected readonly rows = computed(() =>
    this.profiles().map((p) => ({ ...p, typeLabel: AI_PROFILE_TYPE_LABELS[p.type] })),
  );
  protected readonly dialogOpen = signal(false);
  protected readonly editing = signal<AiProfile | null>(null);
  protected readonly deleteConflict = signal<string | null>(null);
  private readonly tests = signal<Record<string, TestStatus>>({});

  protected testOf(id: string): TestStatus | undefined {
    return this.tests()[id];
  }

  protected testKind(id: string): 'none' | 'running' | 'failed' | 'done' {
    const status = this.testOf(id);
    if (!status) return 'none';
    return typeof status === 'string' ? status : 'done';
  }

  protected testLabel(id: string): string {
    const status = this.testOf(id);
    if (!status || typeof status === 'string') return '';
    return `${AI_STATE_LABELS[status.state]} · ${status.latencyMs} ms`;
  }

  protected modelMissing(id: string): boolean {
    const status = this.testOf(id);
    return (
      !!status && typeof status !== 'string' && status.state === 'available' && !status.modelFound
    );
  }

  protected openDialog(profile: AiProfile | null): void {
    this.editing.set(profile);
    this.dialogOpen.set(true);
  }

  protected onSaved(): void {
    this.dialogOpen.set(false);
    this.profilesChanged.emit();
  }

  protected test(profile: AiProfile): void {
    this.setTest(profile.id, 'running');
    this.api.testProfile(profile.id).subscribe({
      next: (result) => this.setTest(profile.id, result),
      error: () => this.setTest(profile.id, 'failed'),
    });
  }

  protected confirmDelete(profile: AiProfile): void {
    this.deleteConflict.set(null);
    this.confirmation.confirm({
      message: `Eliminare il profilo «${profile.name}»? L'operazione non è reversibile.`,
      acceptButtonStyleClass: 'p-button-danger',
      acceptLabel: 'Elimina',
      rejectLabel: 'Annulla',
      accept: () => this.delete(profile),
    });
  }

  private delete(profile: AiProfile): void {
    this.api.deleteProfile(profile.id).subscribe({
      next: () => {
        this.profilesChanged.emit();
        this.messages.add({ severity: 'success', summary: 'Profilo eliminato' });
      },
      error: (err: HttpErrorResponse) => {
        if (err.status === 409) {
          const campaigns = (err.error?.campaigns ?? []) as { name: string }[];
          this.deleteConflict.set(
            `«${profile.name}» è usato dalle campagne: ${campaigns.map((c) => c.name).join(', ')}. Scollegalo prima di eliminarlo.`,
          );
          return;
        }
        this.messages.add({ severity: 'error', summary: "Errore durante l'eliminazione" });
      },
    });
  }

  private setTest(id: string, status: TestStatus): void {
    this.tests.update((all) => ({ ...all, [id]: status }));
  }
}
