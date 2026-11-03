import { Injectable } from '@nestjs/common';

/** A request the queue will not take. */
export class AiQueueRefusal extends Error {
  constructor(readonly code: 'queue_full' | 'too_many_pending') {
    super(code);
    this.name = 'AiQueueRefusal';
  }
}

export interface AiQueueSlot {
  profileId: string;
  maxConcurrent: number;
  maxQueued: number;
  /** Omitted for admins, who have no pending limit. */
  pending?: { key: string; max: number };
}

interface Lane {
  running: number;
  waiting: (() => void)[];
}

/**
 * A FIFO queue per profile, because a home GPU serves very few requests at a
 * time. In memory: a restart drops queued requests, and their callers get a
 * connection error.
 */
@Injectable()
export class AiQueue {
  private readonly lanes = new Map<string, Lane>();
  private readonly pendingByKey = new Map<string, number>();

  async run<T>(slot: AiQueueSlot, task: () => Promise<T>): Promise<T> {
    const { pending } = slot;
    if (pending && (this.pendingByKey.get(pending.key) ?? 0) >= pending.max) {
      throw new AiQueueRefusal('too_many_pending');
    }

    const lane = this.lane(slot.profileId);
    const mustWait =
      lane.running >= slot.maxConcurrent || lane.waiting.length > 0;
    if (mustWait && lane.waiting.length >= slot.maxQueued) {
      throw new AiQueueRefusal('queue_full');
    }

    this.addPending(pending?.key, 1);
    try {
      if (mustWait) {
        // The releasing call hands its running slot straight to this request.
        await new Promise<void>((resolve) => lane.waiting.push(resolve));
      } else {
        lane.running++;
      }
      try {
        return await task();
      } finally {
        this.release(slot.profileId, lane);
      }
    } finally {
      this.addPending(pending?.key, -1);
    }
  }

  private release(profileId: string, lane: Lane) {
    const next = lane.waiting.shift();
    if (next) {
      next();
      return;
    }
    lane.running--;
    if (lane.running === 0) this.lanes.delete(profileId);
  }

  private lane(profileId: string): Lane {
    let lane = this.lanes.get(profileId);
    if (!lane) {
      lane = { running: 0, waiting: [] };
      this.lanes.set(profileId, lane);
    }
    return lane;
  }

  private addPending(key: string | undefined, delta: number) {
    if (!key) return;
    const next = (this.pendingByKey.get(key) ?? 0) + delta;
    if (next > 0) this.pendingByKey.set(key, next);
    else this.pendingByKey.delete(key);
  }
}
