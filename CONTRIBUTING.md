# Contributing to SchoolBridge

WhatsApp-first attendance and parent communication for Indian schools. See README.md to run it and docs/mvp-blueprint.md for the product plan.

## Shape

npm workspaces: `apps/api` (Express + BullMQ worker, one codebase, two entrypoints), `apps/web` (React PWA), `packages/shared` (types and helpers both use). Node 20+, MongoDB, Redis.

## Rules that matter

- **Nothing calls WhatsApp during a user request.** Routes write to Mongo and enqueue; the worker sends. Keeps the teacher's swipe instant and makes retries safe.
- **Every document carries `schoolId`,** and every query is scoped through the middleware in `src/middleware/auth.ts` (`sectionFilter`, `assertSection`, `rolesForSection`). Do not filter by scope inside a route by hand.
- **Alerts are idempotent.** The key is `schoolId:date:studentId:absence:phone` on `MessageLog.idempotencyKey` (unique). A student's parent never gets two alerts for the same day, whatever happens to the queue.
- **Parents only ever see `published` data** — marks and notices both.
- **WhatsApp is behind `services/whatsapp/client.ts`.** `WHATSAPP_MODE=mock` sends nothing and writes to a Redis outbox; `cloud` talks to Meta. Never add an app code path that calls Meta directly, and never let cloud mode message a number outside `WHATSAPP_ALLOWED_RECIPIENTS` unless `WHATSAPP_ALLOW_ALL_RECIPIENTS` is set. The one exception is the admin CLI `src/scripts/whatsapp.ts` (templates, webhook subscription, a test send), and its test send obeys the same allowlist.
- **The parent simulator (`/api/v1/dev/*`) is unauthenticated** and lists parents. It only exists in mock mode, and in production only with `ENABLE_DEV_ROUTES=true` for a demo deployment. Never turn that on with a real school's data.
- **Template bodies in `services/whatsapp/templates.ts` must match what is approved in WhatsApp Manager**, parameter for parameter. Changing one means resubmitting it (docs/meta-setup.md).
- **Message counts come from `MessageLog`,** not from stored counters — see `withLiveStats`. Several workers update the same notice at once.

## Tests

`npm test` runs integration tests against a real MongoDB and Redis, seeding the demo school first. No mocking of the database; the WhatsApp client is the mock one. If you add a flow, add it there — the suite covers role boundaries, the alert grace window, and the bot.

## Writing for users

Teachers and principals read every string. Plain sentences, no jargon, no "error occurred". Error text should say what to do next ("Fix these and upload again", "Ask the class teacher or admin").
