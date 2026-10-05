# SchoolBridge

WhatsApp-first attendance and parent communication for small Indian schools.

A teacher swipes through the class list in the first period. Parents of absent students get a WhatsApp alert after a short grace window. Parents can message the school's number any time to check attendance, open a report card or read notices. Marks come in from Excel, go through check-and-publish, and the principal downloads reports as Excel or PDF.

Built against [the MVP blueprint](docs/mvp-blueprint.md).

## What works today

| Area | State |
|---|---|
| School registration: the principal signs up and a checklist walks them through setup | ✅ |
| Floors with in-charges, classes with a class teacher and subject teachers | ✅ |
| Staff with roles; roles are sets of powers, each reaching own class, classes taught, floor or whole school | ✅ |
| Staff login (password, or WhatsApp code once WhatsApp is live), forced password change on first login | ✅ |
| Student and parent import from Excel/CSV, with validation and preview | ✅ |
| Swipe attendance + list mode, offline tolerant, corrections with audit trail | ✅ |
| Delayed absence alerts, cancelled when a teacher corrects inside the window | ✅ |
| Parent WhatsApp bot: attendance, report card PDF, notices, consent (YES/STOP) | ✅ |
| Notices to the school, a floor or a class, with delivery counts | ✅ |
| Marks: pre-filled template, validation, preview, verify, publish, report cards | ✅ |
| Reports: daily, monthly register, low attendance, chronic absentees, teacher compliance, marks summary, WhatsApp delivery, notice reach — all with Excel and PDF | ✅ |
| Works without any Meta account: staff see what parents would get under WhatsApp preview | ✅ |
| Photo/AI register reading, fees, homework, regional-language bot | Phase 2 |

## Run it locally

Needs Node 20+, MongoDB and Redis (`docker compose up -d` starts both).

```bash
npm install
cp .env.example apps/api/.env      # defaults are fine for local work
npm run seed                       # sample school: 6 classes, 200 students, 3 weeks of history
npm run dev:api                    # http://localhost:4000
npm run dev:web                    # http://localhost:5173
```

Or skip the seed and tap **Register your school** on the login page to start from an empty school.

The sample school's staff all use the password **demo1234**:

| Who | Phone |
|---|---|
| Principal | 9000000001 |
| Floor in-charge (ground, classes 1–3) | 9000000002 |
| Floor in-charge (first, classes 4–5) | 9000000003 |
| Class teachers 1-A … 5-B | 9000000010 … 9000000015 |
| Maths teacher in 5-B (not a class teacher) | 9000000020 |

WhatsApp code login also works locally: in test mode the code is shown on the login screen.

### Seeing the WhatsApp side without Meta

`WHATSAPP_MODE=mock` (the default) means **nothing leaves the server**. Every message is logged, and staff who can see parent messages get a **WhatsApp preview** page in the side menu, where they can pick a parent, see what arrived, tap the bot's menus and open the report card PDF. To watch the whole loop with the sample school:

1. Log in as the 5-B class teacher (9000000015) and submit attendance with a couple of absentees.
2. As the principal, open **Attendance dashboard**: the class turns green with the alert time.
3. Alerts wait out the grace window (10 minutes by default). **WhatsApp preview → Send waiting absence alerts now** skips it.
4. In **WhatsApp preview**, pick the absent student's parent: the alert is there with its buttons.
5. **Messages to parents** shows every message and its status, plus a "call these parents" list for failures.

The preview and its endpoints under `/api/v1/dev/*` need a login, only show parents of the classes that person can see, and only exist while `WHATSAPP_MODE=mock`.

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
  src/scripts    seed, bootstrap, WhatsApp setup
  test           integration tests against a real MongoDB and Redis
apps/web         React PWA: teacher phone screens, principal dashboard, WhatsApp preview
packages/shared  types and helpers used by both
docs             blueprint, Meta setup, deployment
```

## Checks

```bash
npm run lint
npm run typecheck
npm test        # integration tests; need MongoDB and Redis running
npm run build
node apps/web/e2e/pages.mjs http://localhost:4000   # opens every page in a browser against a running server
```

CI runs all of these on every push and pull request, the page check against the production build.

## Deploying

See [docs/deployment.md](docs/deployment.md). In short: `render.yaml` puts the app on a free Render service in a few clicks, where a principal registers their school. Add a free MongoDB Atlas cluster as `MONGODB_URI` so the data is kept; until then a built-in database is used and cleared on every restart. A real school runs the same single service on a paid plan so it never sleeps.
