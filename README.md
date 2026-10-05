# SchoolBridge

WhatsApp-first attendance and parent communication for small Indian schools.

A teacher swipes through the class list in the first period. Parents of absent students get a WhatsApp alert after a short grace window. Parents can message the school's number any time to check attendance, open a report card or read notices. Marks come in from Excel, go through check-and-publish, and admins download reports as Excel or PDF.

Built against [the MVP blueprint](docs/mvp-blueprint.md).

## What works today

| Area | State |
|---|---|
| Staff login (WhatsApp OTP or password), roles and scoping | ✅ |
| School setup: floors, classes, staff, assignments | ✅ |
| Student and parent import from Excel/CSV, with validation and preview | ✅ |
| Swipe attendance + list mode, offline tolerant, corrections with audit trail | ✅ |
| Delayed absence alerts, cancelled when a teacher corrects inside the window | ✅ |
| Parent WhatsApp bot: attendance, report card PDF, notices, consent (YES/STOP) | ✅ |
| Notices to the school, a floor or a class, with delivery counts | ✅ |
| Marks: pre-filled template, validation, preview, verify, publish, report cards | ✅ |
| Reports: daily, monthly register, low attendance, chronic absentees, teacher compliance, marks summary, WhatsApp delivery, notice reach — all with Excel and PDF | ✅ |
| Works without any Meta account, via a built-in WhatsApp simulator | ✅ |
| Photo/AI register reading, fees, homework, regional-language bot | Phase 2 |

## Run it locally

Needs Node 20+, MongoDB and Redis (`docker compose up -d` starts both).

```bash
npm install
cp .env.example apps/api/.env      # defaults are fine for local work
npm run seed                       # demo school: 6 classes, 200 students, 3 weeks of history
npm run dev:api                    # http://localhost:4000
npm run dev:web                    # http://localhost:5173
```

Log in with password **demo1234**:

| Who | Phone |
|---|---|
| Admin / principal | 9000000001 |
| Floor in-charge (ground, classes 1–3) | 9000000002 |
| Floor in-charge (first, classes 4–5) | 9000000003 |
| Class teachers 1-A … 5-B | 9000000010 … 9000000015 |
| First-period teacher, 5-B only | 9000000020 |

WhatsApp OTP login also works: in test mode the code is shown on the login screen.

### Seeing the WhatsApp side without Meta

`WHATSAPP_MODE=mock` (the default) means **nothing leaves the server**. Every message is logged and shown in the **Parent simulator** at `/simulator`, where you can pick a parent, tap the bot's menus and open the report card PDF. To watch the whole loop:

1. Log in as the 5-B class teacher and submit attendance with a couple of absentees.
2. As admin, open **Dashboard** → the tile turns green with the alert time.
3. Alerts wait out the grace window (10 minutes by default). To skip it:
   `curl -X POST localhost:4000/api/v1/dev/jobs/run-alerts-now`
4. Open **/simulator**, pick the absent student's parent, and the alert is there with its buttons.
5. **WhatsApp log** in the staff app shows every message and its status, plus a "call these parents" list for failures.

The dev endpoints under `/api/v1/dev/*` exist only outside production and refuse to run unless `WHATSAPP_MODE=mock`.

## Going live on WhatsApp

[docs/meta-setup.md](docs/meta-setup.md) is the step-by-step: creating the Meta app, the test number, the four message templates to submit, the webhook, and what changes for the school's own number. Nothing in the code needs editing — it is all environment variables.

Two safety switches worth knowing:

- `WHATSAPP_ALLOWED_RECIPIENTS` — in cloud mode the server refuses to message any number not on this list.
- `WHATSAPP_ALLOW_ALL_RECIPIENTS=true` — removes that restriction. Set it only when the school actually goes live.

Parents are only messaged if their consent is recorded (`requireOptIn`, on by default), which is what Meta's policy and the DPDP Act expect.

## Layout

```
apps/api         Express API + BullMQ worker (same codebase, two entrypoints)
  src/routes     HTTP endpoints
  src/services   attendance, marks, notices, bot, messaging, reports, WhatsApp client
  src/models     Mongoose schemas
  src/scripts    seed
  test           integration tests against a real MongoDB and Redis
apps/web         React PWA: teacher phone screens + admin desktop + parent simulator
packages/shared  types and helpers used by both
docs             blueprint, Meta setup, deployment
```

## Checks

```bash
npm run lint
npm run typecheck
npm test        # 38 integration tests; needs MongoDB and Redis running
npm run build
```

CI runs all four on every push and pull request.

## Deploying

See [docs/deployment.md](docs/deployment.md). In short: `render.yaml` gives a free hosted demo in a few clicks (in-memory database with the demo school, `DEMO_MODE=true`). A real school runs the same single service on a paid plan with MongoDB Atlas (Mumbai) and a Redis that keeps its data.
