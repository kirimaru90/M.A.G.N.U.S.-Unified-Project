import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AiApiService } from './ai-api.service';
import { describeAiError, formatCount, formatUsd, isPaidProfile } from './ai.types';
import type { AiProfile, CreateAiProfileBody } from './ai.types';
import { environment } from '../../../environments/environment';

const base = environment.apiBaseUrl;

const BODY: CreateAiProfileBody = {
  name: 'GPU casa',
  type: 'openai-compat',
  baseUrl: 'http://100.64.0.2:8080/v1',
  model: 'gemma',
  contextTokens: 16384,
  maxOutputTokens: 1024,
  maxConcurrent: 1,
  maxQueued: 10,
  timeoutMs: 120000,
  isEnabled: true,
};

describe('AiApiService', () => {
  let service: AiApiService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AiApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /** Asserts one request's method, URL and body, then answers it. */
  function expectCall(method: string, url: string, body: unknown = null) {
    const req = http.expectOne(url);
    expect(req.request.method).toBe(method);
    expect(req.request.body).toEqual(body);
    req.flush({});
  }

  it('lists profiles', () => {
    service.listProfiles().subscribe();
    expectCall('GET', `${base}/ai/profiles`);
  });

  it('creates a profile', () => {
    service.createProfile(BODY).subscribe();
    expectCall('POST', `${base}/ai/profiles`, BODY);
  });

  it('updates a profile, sending exactly the body given', () => {
    service.updateProfile('p1', { name: 'Nuovo' }).subscribe();
    expectCall('PATCH', `${base}/ai/profiles/p1`, { name: 'Nuovo' });
  });

  it('deletes a profile', () => {
    service.deleteProfile('p1').subscribe();
    expectCall('DELETE', `${base}/ai/profiles/p1`);
  });

  it('tests a profile', () => {
    service.testProfile('p1').subscribe();
    expectCall('POST', `${base}/ai/profiles/p1/test`, {});
  });

  it('reads the profiles usage', () => {
    service.profilesUsage().subscribe();
    expectCall('GET', `${base}/ai/usage/profiles`);
  });

  it('reads a campaign config', () => {
    service.getConfig('c1').subscribe();
    expectCall('GET', `${base}/campaigns/c1/ai/config`);
  });

  it('links a profile', () => {
    service.linkProfile('c1', 'p1').subscribe();
    expectCall('PUT', `${base}/campaigns/c1/ai/config/profiles/p1`, {});
  });

  it('unlinks a profile', () => {
    service.unlinkProfile('c1', 'p1').subscribe();
    expectCall('DELETE', `${base}/campaigns/c1/ai/config/profiles/p1`);
  });

  it('saves an assignment', () => {
    service.updateAssignments('c1', { assistant: 'p1' }).subscribe();
    expectCall('PATCH', `${base}/campaigns/c1/ai/config/assignments`, { assistant: 'p1' });
  });

  it('removes an assignment with null', () => {
    service.updateAssignments('c1', { assistant: null }).subscribe();
    expectCall('PATCH', `${base}/campaigns/c1/ai/config/assignments`, { assistant: null });
  });

  it('saves limits', () => {
    service.updateLimits('c1', { monthlyBudgetUsd: 10 }).subscribe();
    expectCall('PATCH', `${base}/campaigns/c1/ai/config/limits`, { monthlyBudgetUsd: 10 });
  });

  it('reads availability', () => {
    service.availability('c1').subscribe();
    expectCall('GET', `${base}/campaigns/c1/ai/availability`);
  });

  it('runs a trial', () => {
    service.trial('c1', 'assistant', 'Ciao').subscribe();
    expectCall('POST', `${base}/campaigns/c1/ai/trial`, { task: 'assistant', prompt: 'Ciao' });
  });

  it('reads usage with no params by default', () => {
    service.usage('c1').subscribe();
    expectCall('GET', `${base}/campaigns/c1/ai/usage`);
  });

  it('reads usage for a period and a group', () => {
    service.usage('c1', { from: 'a', to: 'b', groupBy: 'user' }).subscribe();
    const req = http.expectOne((r) => r.url === `${base}/campaigns/c1/ai/usage`);
    expect(req.request.params.get('from')).toBe('a');
    expect(req.request.params.get('to')).toBe('b');
    expect(req.request.params.get('groupBy')).toBe('user');
    req.flush({});
  });
});

describe('describeAiError', () => {
  const message = (error: object) => describeAiError({ error });

  it.each([
    [{ code: 'ai_unavailable', state: 'budget_exhausted' }, 'budget'],
    [{ code: 'ai_unavailable', state: 'unreachable' }, 'non è raggiungibile'],
    [{ code: 'ai_unavailable', state: 'unassigned' }, 'Nessun profilo'],
    [{ code: 'ai_unavailable', state: 'disabled' }, 'disattivato'],
    [{ code: 'ai_unavailable', state: 'starting' }, 'caricando'],
    [{ code: 'ai_unavailable', state: 'auth_error' }, 'chiave API'],
    [{ code: 'ai_unavailable' }, 'non è disponibile'],
    [{ code: 'rate_limited', retryAfter: 12 }, '12 secondi'],
    [{ code: 'tokens_exhausted' }, 'giornaliero'],
    [{ code: 'context_exceeded', estimatedTokens: 767, contextTokens: 300 }, '767 token su 300'],
    [{ code: 'queue_full' }, 'coda'],
    [{ code: 'too_many_pending' }, 'in corso'],
    [{ code: 'ai_timeout' }, 'tempo massimo'],
    [{ code: 'ai_provider_error' }, 'errore'],
    [{ message: 'Bad Request' }, 'generazione di prova'],
  ])('describes %j', (error, expected) => {
    expect(message(error)).toContain(expected);
  });

  it('survives an error with no body', () => {
    expect(describeAiError(null)).toContain('generazione di prova');
  });
});

describe('formatting and helpers', () => {
  it('formats USD with small amounts visible', () => {
    expect(formatUsd(4)).toContain('4,00');
    expect(formatUsd(0.006)).toContain('0,006');
  });

  it('formats counts the Italian way', () => {
    expect(formatCount(1234567)).toBe('1.234.567');
  });

  it.each([
    [{ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, false],
    [{ input: 3, output: 0, cacheRead: 0, cacheWrite: 0 }, true],
    [{ input: 0, output: 0, cacheRead: 0, cacheWrite: 1 }, true],
  ])('isPaidProfile(%j) is %s', (prices, paid) => {
    expect(isPaidProfile({ prices } as AiProfile)).toBe(paid);
  });
});
