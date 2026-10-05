import { Worker, type Job } from 'bullmq';
import { newRedisConnection } from '../lib/redis.js';
import { logger } from '../lib/logger.js';
import { processAbsenceAlert } from '../services/attendance.js';
import { deliverQueued } from '../services/messaging.js';
import { broadcastNotice } from '../services/notices.js';
import { broadcastResults } from '../services/marks.js';
import { processWebhook } from '../services/webhookProcessor.js';

const workers: Worker[] = [];

const handlers: Record<string, (job: Job) => Promise<unknown>> = {
  'alerts:absence-alert': (job) => processAbsenceAlert(job.data.recordId),
  'outbound:send': (job) => deliverQueued(job.data.logId, job.data.message, job.attemptsMade + 1, job.opts.attempts ?? 1),
  'broadcasts:notice': (job) => broadcastNotice(job.data.noticeId),
  'broadcasts:results': (job) => broadcastResults(job.data.uploadId),
  'webhooks:whatsapp': (job) => processWebhook(job.data),
};

export function startWorkers() {
  for (const name of ['alerts', 'outbound', 'broadcasts', 'webhooks']) {
    const w = new Worker(
      name,
      async (job) => {
        const h = handlers[`${name}:${job.name}`];
        if (!h) throw new Error(`No handler for ${name}:${job.name}`);
        return h(job);
      },
      {
        connection: newRedisConnection(),
        concurrency: name === 'outbound' ? 10 : 5,
        // Stay well inside Cloud API throughput limits.
        ...(name === 'outbound' ? { limiter: { max: 40, duration: 1000 } } : {}),
      },
    );
    w.on('failed', (job, err) => logger.warn({ queue: name, job: job?.name, id: job?.id, err: err.message }, 'job failed'));
    workers.push(w);
  }
}

export async function stopWorkers() {
  await Promise.all(workers.map((w) => w.close()));
  workers.length = 0;
}
