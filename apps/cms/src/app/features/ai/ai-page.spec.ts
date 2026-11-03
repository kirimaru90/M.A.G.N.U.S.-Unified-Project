import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { signal, type WritableSignal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConfirmationService, MessageService } from 'primeng/api';
import { AiPage } from './ai-page';
import { AiApiService } from '../../core/ai/ai-api.service';
import { CurrentCampaignService } from '../../core/campaign/current-campaign.service';
import type { CampaignDto } from '../../core/campaign/campaign.types';
import { makeConfig, makeProfile, makeReport, type AiApiMock } from './ai-fixtures';

const CAMPAIGN = { id: 'c1', name: 'Campagna Uno' } as CampaignDto;
const SELECT_A_CAMPAIGN = 'Seleziona una campagna';

describe('AiPage', () => {
  let fixture: ComponentFixture<AiPage>;
  let api: AiApiMock;
  let current: WritableSignal<CampaignDto | null>;

  const section = (name: string) =>
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
      `[data-testid="section-${name}"]`,
    )!;

  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(campaign: CampaignDto | null) {
    current = signal(campaign);
    api = {
      listProfiles: vi.fn().mockReturnValue(of([makeProfile()])),
      getConfig: vi.fn().mockReturnValue(of(makeConfig())),
      availability: vi.fn().mockReturnValue(of({ tasks: [] })),
      usage: vi.fn().mockReturnValue(of(makeReport())),
      profilesUsage: vi.fn().mockReturnValue(of([])),
      updateLimits: vi.fn(),
      trial: vi.fn(),
    } as unknown as AiApiMock;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AiPage],
      providers: [
        provideRouter([]),
        { provide: AiApiService, useValue: api },
        {
          provide: CurrentCampaignService,
          useValue: { currentCampaign: current, campaigns: signal([CAMPAIGN]) },
        },
        ConfirmationService,
        MessageService,
      ],
    });
    fixture = TestBed.createComponent(AiPage);
    await settle();
  }

  beforeEach(() => TestBed.resetTestingModule());

  it('holds the four sections on one page', async () => {
    await setup(CAMPAIGN);
    for (const [name, title] of [
      ['consumo', 'Consumo'],
      ['profili', 'Profili'],
      ['campagna', 'Campagna'],
      ['limiti', 'Limiti'],
    ]) {
      expect(section(name).querySelector('h2')!.textContent).toBe(title);
    }
  });

  describe('with no campaign selected', () => {
    it('keeps Profili usable', async () => {
      await setup(null);
      expect(api.listProfiles).toHaveBeenCalled();
      expect(section('profili').textContent).toContain('GPU casa');
      expect(section('profili').querySelector('[data-testid="new-profile"]')).toBeTruthy();
      expect(section('profili').textContent).not.toContain(SELECT_A_CAMPAIGN);
    });

    it.each(['consumo', 'campagna', 'limiti'])('shows the empty state in %s', async (name) => {
      await setup(null);
      expect(section(name).textContent).toContain(SELECT_A_CAMPAIGN);
    });

    it('asks nothing about a campaign', async () => {
      await setup(null);
      expect(api.getConfig).not.toHaveBeenCalled();
      expect(api.usage).not.toHaveBeenCalled();
      expect(api.availability).not.toHaveBeenCalled();
    });
  });

  it('loads the config of the selected campaign, following a switch', async () => {
    await setup(CAMPAIGN);
    expect(api.getConfig).toHaveBeenCalledWith('c1');
    current.set({ id: 'c2', name: 'Due' } as CampaignDto);
    await settle();
    expect(api.getConfig).toHaveBeenCalledWith('c2');
  });

  it('says so when the config cannot be read', async () => {
    await setup(null);
    api.getConfig.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    current.set(CAMPAIGN);
    await settle();
    expect(section('campagna').querySelector('[data-testid="config-failed"]')).toBeTruthy();
    expect(section('limiti').textContent).toContain('Impossibile caricare');
  });

  it('survives a failed profile list', async () => {
    current = signal(null);
    await setup(null);
    api.listProfiles.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    const page = fixture.componentInstance as unknown as { loadProfiles(): void };
    page.loadProfiles();
    await settle();
    expect(section('profili').textContent).toContain('Nessun profilo');
  });

  it('reaches Limiti with a change of link made in Campagna', async () => {
    await setup(CAMPAIGN);
    const paid = makeProfile({
      id: 'paid',
      name: 'Claude',
      prices: { input: 3, output: 15, cacheRead: 0, cacheWrite: 0 },
    });
    api.linkProfile = vi.fn().mockReturnValue(of(makeConfig({ linkedProfileIds: ['paid'] })));
    api.listProfiles.mockReturnValue(of([paid]));
    (fixture.componentInstance as unknown as { loadProfiles(): void }).loadProfiles();
    await settle();
    expect(section('limiti').querySelector('[data-testid="zero-budget-warning"]')).toBeNull();
    section('campagna').querySelector<HTMLElement>('[data-testid="link"]')!.click();
    await settle();
    expect(section('limiti').querySelector('[data-testid="zero-budget-warning"]')).toBeTruthy();
  });

  it('refreshes the spend after a trial', async () => {
    await setup(CAMPAIGN);
    api.usage.mockClear();
    api.trial.mockReturnValue(
      of({
        text: 'ok',
        profileName: 'x',
        model: 'm',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: 0,
        latencyMs: 1,
        usageEstimated: false,
      }),
    );
    const prompt = section('campagna').querySelector<HTMLTextAreaElement>(
      '[data-testid="trial-prompt"]',
    )!;
    prompt.value = 'Ciao';
    prompt.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    section('campagna').querySelector<HTMLElement>('[data-testid="trial-run"]')!.click();
    await settle();
    expect(api.usage).toHaveBeenCalled();
  });

  it('refreshes Consumo after a budget change', async () => {
    await setup(CAMPAIGN);
    api.usage.mockClear();
    api.updateLimits.mockReturnValue(
      of(makeConfig({ limits: { ...makeConfig().limits, monthlyBudgetUsd: 10 } })),
    );
    section('limiti').querySelector<HTMLElement>('[data-testid="limits-save"]')!.click();
    await settle();
    expect(api.usage).toHaveBeenCalled();
  });
});
