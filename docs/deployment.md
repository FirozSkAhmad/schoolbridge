# Deploying SchoolBridge

One pilot school fits comfortably in the cheapest paid tiers, around ₹2,000–4,000 a month in total.

## The quick way: Render Blueprint (about 15 minutes)

The repo has a `render.yaml` that creates everything except the database: one web service that runs the API, the queue worker and the staff app together, and a Redis for the queue.

1. **MongoDB Atlas** ([cloud.mongodb.com](https://cloud.mongodb.com)) → **Create** a cluster → provider AWS, region **Mumbai (ap-south-1)** so student data stays in India. M0 (free) is fine to start.
   - **Database Access** → add a user with a long generated password.
   - **Network Access** → **Allow access from anywhere** (`0.0.0.0/0`). Render's outbound IPs change; the password is what protects the database.
   - **Connect → Drivers** → copy the connection string, put the password in, and add the database name before the `?`: `mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/schoolbridge?retryWrites=true&w=majority`
2. **Render** ([dashboard.render.com](https://dashboard.render.com)) → **New → Blueprint** → connect GitHub → pick the SchoolBridge repo → **Apply**.
3. Render asks for the values marked `sync: false`. Paste the Atlas string into `MONGODB_URI`. Leave the `WHATSAPP_*` ones empty for now.
4. Wait for the first deploy. The app is then at `https://schoolbridge-xxxx.onrender.com` — staff app, API and webhook all on that one address.
5. Create the school and its first admin, from the service's **Shell** tab:
   ```bash
   npm run bootstrap:prod -w @schoolbridge/api -- --school "Sunrise Public School" --code SUNRISE --admin "Your Name" --phone 98XXXXXXXX --password 'a-long-password'
   ```
   Or, for a **demo** to show a principal, load the demo school instead with `npm run seed:prod -w @schoolbridge/api` (this wipes the database), and set `ENABLE_DEV_ROUTES=true` so the parent simulator works. Never do either on a database with a real school in it.
6. Log in, then **Setup** (floors, classes, staff) → **Students → Import from Excel**.

Then follow [meta-setup.md](meta-setup.md) to turn on real WhatsApp. The webhook URL is `https://<your-render-address>/webhooks/whatsapp`, and the verify token is already generated in the service's **Environment** tab.

### Running the WhatsApp setup on Render

Once the five `WHATSAPP_*` values are set on the service, the same helper works from the **Shell** tab:

```bash
npm run whatsapp:prod -w @schoolbridge/api -- setup
npm run whatsapp:prod -w @schoolbridge/api -- test +9198XXXXXXXX
```

## Environment reference

Everything is in `.env.example`. In production the server refuses to start with the default dev JWT secrets (the blueprint generates real ones), and the parent simulator does not exist unless `ENABLE_DEV_ROUTES=true` together with `WHATSAPP_MODE=mock`.

## Running it elsewhere

Any host that runs Node 20+ works: `npm ci --include=dev && npm run build`, then `npm start`. Point `MONGODB_URI` and `REDIS_URL` at your database and Redis. Redis must not evict keys (`maxmemory-policy noeviction`) and should persist to disk, or a restart can drop alerts waiting in the queue. To run the worker as its own process, set `INLINE_WORKER=false` on the API and start `npm run start:worker -w @schoolbridge/api` separately.

## Before the pilot goes live

- **Backups.** Atlas takes daily snapshots on M10; on M0 run `mongodump` on a schedule.
- **Uptime check** on `GET /health`. If the app is down during the first period, teachers cannot mark attendance.
- **Error tracking** (Sentry) on the API and the web app.
- **Know where alerts go missing.** If alerts stop, the worker is nearly always the cause. The dashboard's "alerts sent" tile is the quickest signal.
- **Render's starter plan sleeps nothing**, but the free plan does: a sleeping service misses the first-period rush and Meta's webhooks. Do not run the pilot on a free web service.

## Later, with more schools

Every document carries `schoolId` and every query is scoped by it, so one deployment serves many schools as is. When it is time: move Mongo and Redis up a tier, run two web instances, and give the worker its own service (`INLINE_WORKER=false` plus a Render background worker running `npm run start:worker -w @schoolbridge/api`).
