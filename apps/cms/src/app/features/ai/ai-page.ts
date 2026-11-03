import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of, switchMap } from 'rxjs';
import { ConfirmDialog } from 'primeng/confirmdialog';
import { Toast } from 'primeng/toast';
import { AiApiService } from '../../core/ai/ai-api.service';
import type { AiCampaignConfig, AiProfile } from '../../core/ai/ai.types';
import { CurrentCampaignService } from '../../core/campaign/current-campaign.service';
import { CampaignWorkspaceSwitcherComponent } from '../../layout/campaign-workspace-switcher';
import { AiCampaignSectionComponent } from './ai-campaign-section';
import { AiLimitsSectionComponent } from './ai-limits-section';
import { AiProfilesSectionComponent } from './ai-profiles-section';
import { AiUsageSectionComponent } from './ai-usage-section';

/**
 * Monitoring and configuration of the AI on one route. It owns what several
 * sections read, the profiles and the campaign's config, so a change made in
 * one section reaches the others with no reload.
 */
@Component({
  selector: 'app-ai-page',
  standalone: true,
  imports: [
    ConfirmDialog,
    Toast,
    CampaignWorkspaceSwitcherComponent,
    AiCampaignSectionComponent,
    AiLimitsSectionComponent,
    AiProfilesSectionComponent,
    AiUsageSectionComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .ai-sections {
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    h2 {
      font-size: 15px;
      font-weight: 600;
      margin: 0 0 8px;
    }
    .ai-empty {
      text-align: center;
      color: var(--bo-text-faint);
      padding: 32px;
    }
  `,
  template: `
    <p-toast />
    <p-confirmdialog />

    <div class="bo-page">
      <div class="bo-page-head">
        <h1>IA</h1>
        <div class="bo-page-head-actions">
          <app-campaign-workspace-switcher />
        </div>
      </div>

      <div class="ai-sections">
        <section data-testid="section-consumo">
          <h2>Consumo</h2>
          @if (campaignId(); as id) {
            <app-ai-usage-section [campaignId]="id" [refreshKey]="usageRefresh()" />
          } @else {
            <div class="bo-card ai-empty"><p>Seleziona una campagna per continuare.</p></div>
          }
        </section>

        <section data-testid="section-profili">
          <h2>Profili</h2>
          <app-ai-profiles-section [profiles]="profiles()" (profilesChanged)="loadProfiles()" />
        </section>

        <section data-testid="section-campagna">
          <h2>Campagna</h2>
          @if (campaignId(); as id) {
            @if (config(); as cfg) {
              <app-ai-campaign-section
                [campaignId]="id"
                [profiles]="profiles()"
                [config]="cfg"
                (configChanged)="config.set($event)"
                (usageChanged)="usageRefresh.set(usageRefresh() + 1)"
              />
            } @else if (configFailed()) {
              <div class="bo-card ai-empty" data-testid="config-failed">
                <p>Impossibile caricare la configurazione.</p>
              </div>
            }
          } @else {
            <div class="bo-card ai-empty"><p>Seleziona una campagna per continuare.</p></div>
          }
        </section>

        <section data-testid="section-limiti">
          <h2>Limiti</h2>
          @if (campaignId(); as id) {
            @if (config(); as cfg) {
              <app-ai-limits-section
                [campaignId]="id"
                [profiles]="profiles()"
                [config]="cfg"
                [refreshKey]="usageRefresh()"
                (configChanged)="onLimitsChanged($event)"
              />
            } @else if (configFailed()) {
              <div class="bo-card ai-empty"><p>Impossibile caricare la configurazione.</p></div>
            }
          } @else {
            <div class="bo-card ai-empty"><p>Seleziona una campagna per continuare.</p></div>
          }
        </section>
      </div>
    </div>
  `,
})
export class AiPage {
  private readonly api = inject(AiApiService);
  private readonly currentCampaign = inject(CurrentCampaignService);

  protected readonly campaignId = computed(
    () => this.currentCampaign.currentCampaign()?.id ?? null,
  );
  protected readonly profiles = signal<AiProfile[]>([]);
  protected readonly config = signal<AiCampaignConfig | null>(null);
  protected readonly configFailed = signal(false);
  /** Bumped when a trial adds usage or the budget changes, for the sections showing spend. */
  protected readonly usageRefresh = signal(0);

  constructor() {
    this.loadProfiles();
    toObservable(this.campaignId)
      .pipe(
        switchMap((id) => {
          this.config.set(null);
          this.configFailed.set(false);
          if (!id) return of(null);
          return this.api.getConfig(id).pipe(
            catchError(() => {
              this.configFailed.set(true);
              return of(null);
            }),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe((config) => this.config.set(config));
  }

  protected onLimitsChanged(config: AiCampaignConfig): void {
    this.config.set(config);
    this.usageRefresh.update((n) => n + 1);
  }

  protected loadProfiles(): void {
    this.api.listProfiles().subscribe({
      next: (profiles) => this.profiles.set(profiles),
      error: () => this.profiles.set([]),
    });
  }
}
