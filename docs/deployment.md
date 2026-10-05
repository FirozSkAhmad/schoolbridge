# Deploying SchoolBridge

One pilot school fits comfortably in the cheapest tier of everything here, around ₹2,000–4,000 a month in total.

## Pieces

| Piece | What to use | Notes |
|---|---|---|
| MongoDB | Atlas, region **ap-south-1 (Mumbai)** | Free M0 works for a pilot; M10 for real use. Keeps student data in India. |
| Redis | Render Key Value, Railway Redis, or Upstash | Holds the alert queue and bot sessions. It must be durable enough that a restart does not lose queued alerts — Upstash's free tier is fine, an in-memory-only instance is not. |
| API | Render / Railway web service | `npm ci && npm run build`, start `npm run start -w @schoolbridge/api`. |
| Worker | Same repo, second service | Start `npm run start:worker -w @schoolbridge/api`. Or skip it and set `INLINE_WORKER=true` on the API — fine for one school. |
| Web app | Vercel, Netlify, Cloudflare Pages | Static build of `apps/web`, `VITE_API_URL` pointing at the API. |

## Environment

Set everything from `.env.example` on the API (and the worker, if separate). The ones that matter in production:

```
NODE_ENV=production
MONGODB_URI=mongodb+srv://…        # Atlas, Mumbai
REDIS_URL=rediss://…
JWT_SECRET=<openssl rand -hex 32>
JWT_REFRESH_SECRET=<another one>
CORS_ORIGIN=https://school.yourdomain.com
WHATSAPP_MODE=cloud                # see docs/meta-setup.md
```

The server refuses to start in production with the default dev secrets, and `/api/v1/dev/*` does not exist there at all.

## First run for a new school

There is no self-serve signup yet. For each school:

```bash
# against the production database, once
npm run seed            # ⚠️ wipes the database — demo data only, never on a live one
```

For a real school, create the School, the first admin User (with a `passwordHash`) and the floors by hand in Atlas or a small script, then do everything else from the admin screens: classes, staff, then the student import.

## Things to set up before the pilot

- **Backups.** Atlas does daily snapshots on M10; on M0 run `mongodump` on a schedule.
- **Uptime check** on `GET /health`. If the API is down during the first period, teachers cannot mark attendance.
- **Error tracking** (Sentry) on the API and the web app.
- **A worker that is actually running.** If alerts stop going out, this is nearly always it. The dashboard's "alerts sent" tile is the quickest signal.
- **Log retention.** `MessageLog` grows by a few thousand rows a month per school; that is nothing, but add a TTL index if you keep many schools.

## Scaling notes for later

The data model carries `schoolId` everywhere and every query is already scoped by it, so one deployment can serve many schools without changes. When that time comes: shard nothing, just move Redis and Mongo up a tier, run two API instances behind the load balancer, and give the worker its own instance. The queue (BullMQ) is the only stateful piece and it handles multiple workers already.
