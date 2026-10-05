import { Queue, type JobsOptions } from 'bullmq';
import { newRedisConnection } from '../lib/redis.js';

/**
 * Queues (see blueprint §3):
 *  - alerts:     delayed absence alerts, one job per absent student, cancellable inside the grace window
 *  - outbound:   every WhatsApp template send, with retries and a rate limit
 *  - broadcasts: fan-out jobs (notice publish, results publish) that create outbound jobs
 *  - webhooks:   inbound WhatsApp webhook payloads (parent bot, delivery statuses)
 */
export const QUEUE_NAMES = ['alerts', 'outbound', 'broadcasts', 'webhooks'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

const queues = new Map<QueueName, Queue>();

export function queue(name: QueueName): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, {
      connection: newRedisConnection(),
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: { age: 7 * 24 * 3600, count: 5000 },
        removeOnFail: { age: 30 * 24 * 3600 },
      },
    });
    queues.set(name, q);
  }
  return q;
}

export async function enqueue(name: QueueName, jobName: string, data: unknown, opts?: JobsOptions) {
  return queue(name).add(jobName, data, opts);
}

/** BullMQ custom job IDs may not contain ":", so idempotency keys use "|" in job IDs. */
export const jobIdFor = (key: string) => key.replace(/:/g, '|');

export async function closeQueues() {
  await Promise.all([...queues.values()].map((q) => q.close()));
  queues.clear();
}
