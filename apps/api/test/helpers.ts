import request from 'supertest';
import { createApp } from '../src/app.js';
import { connectDb, disconnectDb } from '../src/lib/db.js';
import { closeRedis, redis } from '../src/lib/redis.js';
import { closeQueues } from '../src/services/queue.js';
import { startWorkers, stopWorkers } from '../src/jobs/index.js';
import { seedSampleSchool } from '../src/services/sampleSchool.js';

export const app = createApp();
export type Seed = Awaited<ReturnType<typeof seedSampleSchool>>;

export async function setup(): Promise<Seed> {
  await connectDb();
  await redis().flushdb();
  const seed = await seedSampleSchool();
  startWorkers();
  return seed;
}

export async function teardown() {
  await stopWorkers();
  await closeQueues();
  await closeRedis();
  await disconnectDb();
}

export async function login(phone: string, password = 'demo1234') {
  const res = await request(app).post('/api/v1/auth/password').send({ phone, password });
  if (res.status !== 200) throw new Error(`login failed for ${phone}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.accessToken as string;
}

export function api(token: string) {
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
  return {
    get: (url: string) => auth(request(app).get(`/api/v1${url}`)),
    post: (url: string, body?: object) => auth(request(app).post(`/api/v1${url}`)).send(body ?? {}),
    put: (url: string, body?: object) => auth(request(app).put(`/api/v1${url}`)).send(body ?? {}),
    delete: (url: string) => auth(request(app).delete(`/api/v1${url}`)),
    patch: (url: string, body?: object) => auth(request(app).patch(`/api/v1${url}`)).send(body ?? {}),
    upload: (url: string, fields: Record<string, string>, file: Buffer, name: string) => {
      let r = auth(request(app).post(`/api/v1${url}`));
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r.attach('file', file, name);
    },
  };
}

export async function waitFor<T>(fn: () => PromiseLike<T>, timeoutMs = 10_000): Promise<NonNullable<Exclude<T, false>>> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v as NonNullable<Exclude<T, false>>;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Binary response parser for supertest (xlsx/pdf downloads). */
export function binary(res: any, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
}
