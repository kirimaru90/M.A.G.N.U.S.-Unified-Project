import { AiQueue, AiQueueSlot } from './ai-queue';

const SLOT: AiQueueSlot = {
  profileId: 'p',
  maxConcurrent: 1,
  maxQueued: 10,
};

function deferred() {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets already-resolved continuations run. */
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('AiQueue', () => {
  let queue: AiQueue;

  beforeEach(() => {
    queue = new AiQueue();
  });

  it('runs at most maxConcurrent calls at a time', async () => {
    const gates = [deferred(), deferred(), deferred()];
    let running = 0;
    let peak = 0;
    const runs = gates.map((gate) =>
      queue.run({ ...SLOT, maxConcurrent: 2 }, async () => {
        running++;
        peak = Math.max(peak, running);
        await gate.promise;
        running--;
      }),
    );
    await flush();
    expect(running).toBe(2);
    gates.forEach((gate) => gate.resolve());
    await Promise.all(runs);
    expect(peak).toBe(2);
  });

  it('serves waiting requests in arrival order', async () => {
    const order: number[] = [];
    const first = deferred();
    const runs = [
      queue.run(SLOT, async () => {
        await first.promise;
        order.push(0);
      }),
      queue.run(SLOT, () => Promise.resolve(void order.push(1))),
      queue.run(SLOT, () => Promise.resolve(void order.push(2))),
    ];
    first.resolve();
    await Promise.all(runs);
    expect(order).toEqual([0, 1, 2]);
  });

  it('refuses when the queue is full', async () => {
    const gate = deferred();
    const running = queue.run({ ...SLOT, maxQueued: 0 }, () => gate.promise);
    await expect(
      queue.run({ ...SLOT, maxQueued: 0 }, () => Promise.resolve()),
    ).rejects.toMatchObject({ code: 'queue_full' });
    gate.resolve();
    await running;
  });

  it('keeps profiles independent', async () => {
    const gate = deferred();
    const running = queue.run(SLOT, () => gate.promise);
    await expect(
      queue.run({ ...SLOT, profileId: 'other' }, () => Promise.resolve('ok')),
    ).resolves.toBe('ok');
    gate.resolve();
    await running;
  });

  it('refuses above the pending limit, counting a running request', async () => {
    const pending = { key: 'c:u', max: 1 };
    const gate = deferred();
    const running = queue.run({ ...SLOT, pending }, () => gate.promise);
    await expect(
      queue.run({ ...SLOT, pending }, () => Promise.resolve()),
    ).rejects.toMatchObject({ code: 'too_many_pending' });
    gate.resolve();
    await running;
    await expect(
      queue.run({ ...SLOT, pending }, () => Promise.resolve('again')),
    ).resolves.toBe('again');
  });

  it('counts a queued request as pending', async () => {
    const pending = { key: 'c:u', max: 1 };
    const gate = deferred();
    const running = queue.run(SLOT, () => gate.promise);
    const queued = queue.run({ ...SLOT, pending }, () => Promise.resolve());
    await expect(
      queue.run({ ...SLOT, pending }, () => Promise.resolve()),
    ).rejects.toMatchObject({ code: 'too_many_pending' });
    gate.resolve();
    await Promise.all([running, queued]);
  });

  it('does not limit a request with no pending key', async () => {
    const gate = deferred();
    const running = queue.run(SLOT, () => gate.promise);
    const second = queue.run(SLOT, () => Promise.resolve('second'));
    gate.resolve();
    await running;
    await expect(second).resolves.toBe('second');
  });

  it('releases the slot and the pending count after a failure', async () => {
    const pending = { key: 'c:u', max: 1 };
    await expect(
      queue.run({ ...SLOT, pending }, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    await expect(
      queue.run({ ...SLOT, pending }, () => Promise.resolve('after')),
    ).resolves.toBe('after');
  });

  it('hands the slot to the next request when the running one fails', async () => {
    const gate = deferred();
    const failing = queue.run(SLOT, () => gate.promise);
    const next = queue.run(SLOT, () => Promise.resolve('next'));
    gate.reject(new Error('boom'));
    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('next');
  });
});
