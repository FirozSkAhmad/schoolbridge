# Deploying SchoolBridge

One pilot school fits comfortably in the cheapest paid tiers, around ₹2,000–4,000 a month in total.

## A demo link in five minutes (free)

`render.yaml` sets up a self-contained demo: one free Render web service that runs the staff app, the API, the queue worker and its own in-memory MongoDB loaded with the demo school, plus a free Redis. There is nothing to fill in.

1. Open [render.com/deploy?repo=https://github.com/FirozSkAhmad/schoolbridge](https://render.com/deploy?repo=https://github.com/FirozSkAhmad/schoolbridge), or in the [Render dashboard](https://dashboard.render.com) choose **New → Blueprint** and pick the repository. Render may ask you to connect GitHub and allow it to see the repository first.
2. Click **Apply** (Render calls it **Deploy Blueprint** on some screens). The first build takes a few minutes.
3. Open the address Render shows, like `https://schoolbridge-demo.onrender.com`. The login page has one-tap buttons for the principal, a floor in-charge, a class teacher and the first-period teacher, and a link to the parent WhatsApp simulator.

What to know about the demo:

- **The data is made up** (Sunrise Public School, 200 students, three weeks of history) and **resets whenever the server restarts**.
- **WhatsApp is in test mode.** Nothing reaches a real phone. Messages show up in the parent simulator. Its **Send waiting absence alerts now** button skips the 10-minute grace window.
- **The free plan sleeps** after 15 minutes without visitors. The next visit wakes it in about a minute and starts a fresh demo. Before showing it to a principal, open it once to wake it up.

## Going live with a real school

A real school needs a database that keeps its data, a Redis that never loses queued alerts, and a server that never sleeps. Change `render.yaml` like this (or ask for it to be done):

- web service: `plan: starter`, `buildCommand: npm ci --include=dev && npm run build`, remove `DEMO_MODE`, add `MONGODB_URI` with `sync: false`, and add the `WHATSAPP_*` variables from [meta-setup.md](meta-setup.md) with `sync: false` (with `WHATSAPP_VERIFY_TOKEN` as `generateValue: true`).
- Redis: `plan: starter`, which keeps data on disk.

Then:

1. **MongoDB Atlas** ([cloud.mongodb.com](https://cloud.mongodb.com)) → **Create** a cluster → provider AWS, region **Mumbai (ap-south-1)** so student data stays in India. M0 (free) is fine to start.
   - **Database Access** → add a user with a long generated password.
   - **Network Access** → **Allow access from anywhere** (`0.0.0.0/0`). Render's outbound IPs change; the password is what protects the database.
   - **Connect → Drivers** → copy the connection string, put the password in, and add the database name before the `?`: `mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/schoolbridge?retryWrites=true&w=majority`
2. In Render, paste the Atlas string into `MONGODB_URI` when the Blueprint asks for it. Leave the `WHATSAPP_*` ones empty for now.
3. Create the school and its first admin from the service's **Shell** tab:
   ```bash
   npm run bootstrap:prod -w @schoolbridge/api -- --school "Sunrise Public School" --code SUNRISE --admin "Your Name" --phone 98XXXXXXXX --password 'a-long-password'
   ```
4. Log in, then **Setup** (floors, classes, staff) → **Students → Import from Excel**.

Then follow [meta-setup.md](meta-setup.md) to turn on real WhatsApp. The webhook URL is `https://<your-render-address>/webhooks/whatsapp`, and the verify token is in the service's **Environment** tab.

### Running the WhatsApp setup on Render

Once the five `WHATSAPP_*` values are set on the service, the same helper works from the **Shell** tab:

```bash
npm run whatsapp:prod -w @schoolbridge/api -- setup
npm run whatsapp:prod -w @schoolbridge/api -- test +9198XXXXXXXX
```

## Environment reference

Everything is in `.env.example`. In production the server refuses to start with the default dev JWT secrets (the blueprint generates real ones), and the parent simulator does not exist unless `DEMO_MODE=true` or `ENABLE_DEV_ROUTES=true`, and only ever with `WHATSAPP_MODE=mock`. `DEMO_MODE` never reads `MONGODB_URI`, so it cannot touch a real school's database.

## Running it elsewhere

Any host that runs Node 20+ works: `npm ci --include=dev && npm run build`, then `npm start`. Point `MONGODB_URI` and `REDIS_URL` at your database and Redis. Redis must not evict keys (`maxmemory-policy noeviction`) and should persist to disk, or a restart can drop alerts waiting in the queue. To run the worker as its own process, set `INLINE_WORKER=false` on the API and start `npm run start:worker -w @schoolbridge/api` separately.

## Before the pilot goes live

- **Backups.** Atlas takes daily snapshots on M10; on M0 run `mongodump` on a schedule.
- **Uptime check** on `GET /health`. If the app is down during the first period, teachers cannot mark attendance.
- **Error tracking** (Sentry) on the API and the web app.
- **Know where alerts go missing.** If alerts stop, the worker is nearly always the cause. The dashboard's "alerts sent" tile is the quickest signal.
- **Never run a real school on the free plan.** A sleeping service misses the first-period rush and Meta's webhooks.

## Later, with more schools

Every document carries `schoolId` and every query is scoped by it, so one deployment serves many schools as is. When it is time: move Mongo and Redis up a tier, run two web instances, and give the worker its own service (`INLINE_WORKER=false` plus a Render background worker running `npm run start:worker -w @schoolbridge/api`).
