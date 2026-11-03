import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConfirmationService, MessageService } from 'primeng/api';
import { AiProfilesSectionComponent } from './ai-profiles-section';
import { AiApiService } from '../../core/ai/ai-api.service';
import type { AiConnectionTest, AiProfile } from '../../core/ai/ai.types';
import { makeProfile, type AiApiMock } from './ai-fixtures';

const SECRET_FRAGMENT = 'sk-should-never-appear';

describe('AiProfilesSectionComponent', () => {
  let fixture: ComponentFixture<AiProfilesSectionComponent>;
  let api: AiApiMock;
  let confirm: ReturnType<typeof vi.fn>;
  let addMessage: ReturnType<typeof vi.fn>;

  const el = () => fixture.nativeElement as HTMLElement;
  const q = (id: string) => el().querySelector<HTMLElement>(`[data-testid="${id}"]`);

  function setup(profiles: AiProfile[]) {
    api = {
      testProfile: vi.fn(),
      deleteProfile: vi.fn().mockReturnValue(of(undefined)),
      createProfile: vi.fn(),
      updateProfile: vi.fn(),
    } as unknown as AiApiMock;
    confirm = vi.fn();
    addMessage = vi.fn();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AiProfilesSectionComponent],
      providers: [
        { provide: AiApiService, useValue: api },
        { provide: ConfirmationService, useValue: { confirm } },
        { provide: MessageService, useValue: { add: addMessage } },
      ],
    });
    fixture = TestBed.createComponent(AiProfilesSectionComponent);
    fixture.componentRef.setInput('profiles', profiles);
    fixture.detectChanges();
  }

  function runTest(result: AiConnectionTest) {
    api.testProfile.mockReturnValue(of(result));
    q('test-profile')!.click();
    fixture.detectChanges();
  }

  beforeEach(() => TestBed.resetTestingModule());

  it('lists profiles with name, type, model, status and whether a key is set', () => {
    setup([makeProfile({ hasApiKey: true, apiKeyLast4: '1234' })]);
    const row = q('profile-row')!.textContent!;
    expect(row).toContain('GPU casa');
    expect(row).toContain('Compatibile OpenAI');
    expect(row).toContain('gemma');
    expect(row).toContain('Sì');
    expect(row).toContain('Configurata');
  });

  it('displays no stored key, whatever the profile carries', () => {
    setup([
      makeProfile({
        hasApiKey: true,
        apiKeyLast4: '1234',
        encryptedApiKey: SECRET_FRAGMENT,
      } as never),
    ]);
    expect(el().textContent).not.toContain(SECRET_FRAGMENT);
    expect(el().textContent).not.toContain('1234');
  });

  it('shows an empty message with no profiles', () => {
    setup([]);
    expect(el().textContent).toContain('Nessun profilo');
  });

  it('has sortable data columns and an unsortable action column', () => {
    setup([makeProfile()]);
    const headers = Array.from(el().querySelectorAll('th'));
    expect(headers.at(-1)!.textContent).toContain('Azioni');
    expect(headers.at(-1)!.querySelector('p-sorticon')).toBeNull();
    expect(headers[0].querySelector('p-sorticon')).toBeTruthy();
  });

  describe('connection test', () => {
    it.each([
      ['available', 'Disponibile'],
      ['starting', 'In avvio'],
      ['auth_error', 'Errore di autenticazione'],
      ['unreachable', 'Non raggiungibile'],
    ] as const)('shows %s in Italian, with the latency', (state, label) => {
      setup([makeProfile()]);
      runTest({ state, latencyMs: 42, modelFound: true });
      expect(api.testProfile).toHaveBeenCalledWith('p1');
      expect(q('test-result')!.textContent).toContain(label);
      expect(q('test-result')!.textContent).toContain('42 ms');
    });

    it('warns when the model is not listed', () => {
      setup([makeProfile()]);
      runTest({ state: 'available', latencyMs: 1, modelFound: false });
      expect(q('test-model-missing')).toBeTruthy();
    });

    it('does not warn about the model when the listing was never read', () => {
      setup([makeProfile()]);
      runTest({ state: 'unreachable', latencyMs: 1, modelFound: false });
      expect(q('test-model-missing')).toBeNull();
    });

    it('disables the button while running', () => {
      setup([makeProfile()]);
      api.testProfile.mockReturnValue(new Subject());
      q('test-profile')!.click();
      fixture.detectChanges();
      expect((q('test-profile') as HTMLButtonElement).disabled).toBe(true);
      expect(q('test-result')!.textContent).toContain('in corso');
    });

    it('reports a failed request', () => {
      setup([makeProfile()]);
      api.testProfile.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      q('test-profile')!.click();
      fixture.detectChanges();
      expect(q('test-result')!.textContent).toContain('non riuscita');
    });
  });

  describe('delete', () => {
    const accept = () => confirm.mock.calls[0][0].accept();

    it('sends nothing until confirmed', () => {
      setup([makeProfile()]);
      q('delete-profile')!.click();
      expect(confirm.mock.calls[0][0].message).toContain('GPU casa');
      expect(api.deleteProfile).not.toHaveBeenCalled();
    });

    it('deletes when confirmed and asks for a reload', () => {
      setup([makeProfile()]);
      const changed = vi.fn();
      fixture.componentInstance.profilesChanged.subscribe(changed);
      q('delete-profile')!.click();
      accept();
      expect(api.deleteProfile).toHaveBeenCalledWith('p1');
      expect(changed).toHaveBeenCalled();
    });

    it('names the campaigns on 409, and the row stays', () => {
      setup([makeProfile()]);
      const changed = vi.fn();
      fixture.componentInstance.profilesChanged.subscribe(changed);
      api.deleteProfile.mockReturnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 409,
              error: {
                campaigns: [
                  { id: 'c1', name: 'Mojave' },
                  { id: 'c2', name: 'Zion' },
                ],
              },
            }),
        ),
      );
      q('delete-profile')!.click();
      accept();
      fixture.detectChanges();
      expect(q('delete-conflict')!.textContent).toContain('Mojave, Zion');
      expect(q('profile-row')).toBeTruthy();
      expect(changed).not.toHaveBeenCalled();
    });

    it('clears a past conflict on the next attempt', () => {
      setup([makeProfile()]);
      api.deleteProfile.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 409, error: { campaigns: [] } })),
      );
      q('delete-profile')!.click();
      accept();
      fixture.detectChanges();
      expect(q('delete-conflict')).toBeTruthy();
      q('delete-profile')!.click();
      fixture.detectChanges();
      expect(q('delete-conflict')).toBeNull();
    });

    it('reports any other failure', () => {
      setup([makeProfile()]);
      api.deleteProfile.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
      q('delete-profile')!.click();
      accept();
      expect(addMessage.mock.calls[0][0].severity).toBe('error');
    });
  });

  it('opens the dialog to create and to edit', async () => {
    setup([makeProfile()]);
    q('new-profile')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Nuovo profilo');
    q('edit-profile')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(document.body.textContent).toContain('Modifica profilo');
  });
});
