import { ConfigService } from '@nestjs/config';
import {
  AiAvailabilityService,
  stateFromError,
} from './ai-availability.service';
import { FakeLlmAdapter } from './adapters/fake-llm.adapter';
import { LlmError } from './adapters/llm-adapter';
import { encryptSecret } from './ai-crypto';
import { makeProfile } from './ai-test-fixtures';

const KEY = Buffer.alloc(32, 7).toString('base64');

describe('AiAvailabilityService', () => {
  let adapter: FakeLlmAdapter;
  let secretsKey: string | undefined;
  let service: AiAvailabilityService;
  const profile = makeProfile();

  beforeEach(() => {
    adapter = new FakeLlmAdapter();
    secretsKey = KEY;
    service = new AiAvailabilityService(() => adapter, {
      get: () => secretsKey,
    } as unknown as ConfigService);
  });

  afterEach(() => jest.useRealTimers());

  describe('outcome mapping', () => {
    it('maps a 200 to available', async () => {
      await expect(service.probe(profile)).resolves.toMatchObject({
        state: 'available',
        modelFound: true,
      });
    });

    it('reports a model the server does not list', async () => {
      adapter.models = ['other'];
      await expect(service.probe(profile)).resolves.toMatchObject({
        state: 'available',
        modelFound: false,
      });
    });

    it.each([
      [new LlmError('provider', 'HTTP 503', 503), 'starting'],
      [new LlmError('provider', 'HTTP 401', 401), 'auth_error'],
      [new LlmError('provider', 'HTTP 403', 403), 'auth_error'],
      [new LlmError('connection', 'ECONNREFUSED'), 'unreachable'],
      [new LlmError('timeout', 'timeout'), 'unreachable'],
      [new LlmError('provider', 'HTTP 404', 404), 'unreachable'],
    ])('maps %s to %s', async (error, state) => {
      expect(stateFromError(error)).toBe(state);
      adapter.models = error;
      await expect(service.probe(profile)).resolves.toMatchObject({
        state,
        reason: error.reason,
        modelFound: false,
      });
    });

    it('reports an unexpected throw as unreachable, without its text', async () => {
      adapter.listModels = () => Promise.reject(new Error('sk-secret'));
      const result = await service.probe(profile);
      expect(result.state).toBe('unreachable');
      expect(JSON.stringify(result)).not.toContain('sk-secret');
    });
  });

  describe('stored key', () => {
    it('sends the decrypted key to the provider', async () => {
      await service.probe(
        makeProfile({ encryptedApiKey: encryptSecret('sk-key', KEY) }),
      );
      expect(adapter.listModelsCalls[0].apiKey).toBe('sk-key');
    });

    it('reports auth_error when the key cannot be decrypted', async () => {
      const result = await service.probe(
        makeProfile({ encryptedApiKey: 'v1.broken.broken.broken' }),
      );
      expect(result.state).toBe('auth_error');
      expect(adapter.listModelsCalls).toHaveLength(0);
    });

    it('reports auth_error when the secret is not configured', async () => {
      const encryptedApiKey = encryptSecret('sk-key', KEY);
      secretsKey = undefined;
      const result = await service.probe(makeProfile({ encryptedApiKey }));
      expect(result.state).toBe('auth_error');
    });
  });

  it('caps the probe timeout well below a generation timeout', async () => {
    await service.probe(profile);
    expect(adapter.listModelsCalls[0].timeoutMs).toBe(5000);
    await service.probe(makeProfile({ id: 'fast', timeoutMs: 100 }));
    expect(adapter.listModelsCalls[1].timeoutMs).toBe(100);
  });

  describe('cache', () => {
    it('serves a result probed 10 seconds ago from cache', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      await service.probe(profile);
      jest.advanceTimersByTime(10_000);
      await service.probe(profile);
      expect(adapter.listModelsCalls).toHaveLength(1);
    });

    it('probes again after 30 seconds', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      await service.probe(profile);
      jest.advanceTimersByTime(30_001);
      await service.probe(profile);
      expect(adapter.listModelsCalls).toHaveLength(2);
    });

    it('caches per profile', async () => {
      await service.probe(profile);
      await service.probe(makeProfile({ id: 'other' }));
      expect(adapter.listModelsCalls).toHaveLength(2);
    });

    it('shares one call between concurrent probes', async () => {
      const results = await Promise.all([
        service.probe(profile),
        service.probe(profile),
        service.probe(profile),
      ]);
      expect(adapter.listModelsCalls).toHaveLength(1);
      expect(results[1]).toBe(results[0]);
    });

    it('probes again after an invalidation', async () => {
      await service.probe(profile);
      service.invalidate(profile.id);
      adapter.models = new LlmError('connection', 'ECONNREFUSED');
      await expect(service.probe(profile)).resolves.toMatchObject({
        state: 'unreachable',
      });
      expect(adapter.listModelsCalls).toHaveLength(2);
    });

    it('does not keep a result invalidated while it was running', async () => {
      const running = service.probe(profile);
      service.invalidate(profile.id);
      await running;
      adapter.models = new LlmError('connection', 'ECONNREFUSED');
      await expect(service.probe(profile)).resolves.toMatchObject({
        state: 'unreachable',
      });
    });

    it('test always calls the provider, and its result is what is cached', async () => {
      await service.probe(profile);
      adapter.models = new LlmError('connection', 'ECONNREFUSED');
      await expect(service.test(profile)).resolves.toMatchObject({
        state: 'unreachable',
      });
      expect(adapter.listModelsCalls).toHaveLength(2);
      await expect(service.probe(profile)).resolves.toMatchObject({
        state: 'unreachable',
      });
      expect(adapter.listModelsCalls).toHaveLength(2);
    });
  });
});
