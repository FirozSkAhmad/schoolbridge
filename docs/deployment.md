# Deploying SchoolBridge

One pilot school fits comfortably in the cheapest paid tiers, around ₹2,000–4,000 a month in total.

## Up and running in five minutes (free)

`render.yaml` sets up one free Render web service that runs the staff app, the API and the queue worker, plus a free Redis. There is nothing to fill in.

1. Open [render.com/deploy?repo=https://github.com/FirozSkAhmad/schoolbridge](https://render.com/deploy?repo=https://github.com/FirozSkAhmad/schoolbridge), or in the [Render dashboard](https://dashboard.render.com) choose **New → Blueprint** and pick the repository. Render may ask you to connect GitHub and allow it to see the repository first.
2. Click **Apply** (Render calls it **Deploy Blueprint** on some screens). The first build takes a few minutes. After that, every push to `main` redeploys on its own.
3. Open the address Render shows, like `https://schoolbridge-demo.onrender.com`, and tap **Register your school**. The principal's home page then walks through school details, floors, classes, staff, class teachers and students.

Until a database is connected, the server keeps everything in a built-in database that is **cleared whenever it restarts**, and the principal sees a red warning across the top. Connect one before entering real students:

## Keeping the data: a free MongoDB Atlas database

1. Sign in at [cloud.mongodb.com](https://cloud.mongodb.com) → **Create** a cluster → **M0 (free)**, provider AWS, region **Mumbai (ap-south-1)** so student data stays in India.
2. **Database Access** → **Add new database user** → pick a username and click **Autogenerate secure password**. Keep that password somewhere safe.
3. **Network Access** → **Add IP address** → **Allow access from anywhere** (`0.0.0.0/0`). Render's outbound IPs change; the password is what protects the database.
4. **Connect → Drivers** → copy the connection string, put the password in, and add the database name before the `?`: `mongodb+srv://user:pass@cluster0.xxxx.mongodb.net/schoolbridge?retryWrites=true&w=majority`
5. In Render → the **schoolbridge-demo** service → **Environment** → **Add environment variable**: key `MONGODB_URI`, value the string from step 4 → **Save, rebuild and deploy**.

Once it is back up the red warning is gone. Register the school again (the built-in database was cleared) and everything from then on is kept.

The free plan **sleeps** after 15 minutes without visitors; the next visit wakes it in about a minute. Fine for trying it out and for training staff.

## Going live with a real school

A real school also needs a Redis that never loses queued alerts and a server that never sleeps. In `render.yaml`:

- web service: `plan: starter`, and add the `WHATSAPP_*` variables from [meta-setup.md](meta-setup.md) with `sync: false` (with `WHATSAPP_VERIFY_TOKEN` as `generateValue: true`). Remove `EMBEDDED_DB` and the `db:prepare` step from the build command so a missing `MONGODB_URI` stops the server instead of starting it empty.
- Redis: `plan: starter`, which keeps data on disk.

To create a school without the public sign-up (set `ALLOW_SCHOOL_SIGNUP=false`), use the service's **Shell** tab:

```bash
npm run bootstrap:prod -w @schoolbridge/api -- --school "Sunrise Public School" --code SUNRISE --admin "Your Name" --phone 98XXXXXXXX --password 'a-long-password'
```

Then follow [meta-setup.md](meta-setup.md) to turn on real WhatsApp. The webhook URL is `https://<your-render-address>/webhooks/whatsapp`, and the verify token is in the service's **Environment** tab.

### Running the WhatsApp setup on Render

Once the five `WHATSAPP_*` values are set on the service, the same helper works from the **Shell** tab:

```bash
npm run whatsapp:prod -w @schoolbridge/api -- setup
npm run whatsapp:prod -w @schoolbridge/api -- test +9198XXXXXXXX
```

## Environment reference

Everything is in `.env.example`. The ones that matter on a host:

- `MONGODB_URI`: the school's database. In production the server refuses to start without it unless `EMBEDDED_DB=true`.
- `EMBEDDED_DB=true`: with `MONGODB_URI` empty, run a built-in MongoDB that is wiped on restart. Ignored once `MONGODB_URI` is set.
- `ALLOW_SCHOOL_SIGNUP`: `true` (default) shows **Register your school** on the login page. Set `false` to add schools only with `bootstrap:prod`.
- `JWT_SECRET`, `JWT_REFRESH_SECRET`: the server refuses to start in production with the dev defaults (the blueprint generates real ones).
- `WHATSAPP_MODE`: `mock` sends nothing and shows staff a **WhatsApp preview** instead; `cloud` sends for real. The preview only exists in `mock` mode, needs a login, and only shows parents of the classes that person can see.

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
