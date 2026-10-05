import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => v === true || v === 'true' || v === '1');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  // Empty = local MongoDB in development, or the built-in database when EMBEDDED_DB is on.
  MONGODB_URI: z.string().default(''),
  // With no MONGODB_URI, run MongoDB inside the server. Data is lost whenever the server restarts,
  // so this is only for trying SchoolBridge on a free host before a real database is connected.
  EMBEDDED_DB: bool.default(false),
  // Older name for EMBEDDED_DB. Hosts set up before the rename may still have it.
  DEMO_MODE: bool.default(false),
  // Let any school register itself from the login page.
  ALLOW_SCHOOL_SIGNUP: bool.default(true),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-only-refresh-secret-change-me'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL: z.string().default('30d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  PUBLIC_API_URL: z.string().default('http://localhost:4000'),

  // WhatsApp Cloud API. In "mock" mode nothing leaves the server: messages are logged
  // and kept in an in-memory outbox you can read at GET /api/v1/dev/whatsapp/outbox.
  WHATSAPP_MODE: z.enum(['mock', 'cloud']).default('mock'),
  WHATSAPP_API_VERSION: z.string().default('v25.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().default(''),
  // Only needed by the setup script (creating templates, subscribing webhooks).
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().default(''),
  WHATSAPP_ACCESS_TOKEN: z.string().default(''),
  WHATSAPP_APP_SECRET: z.string().default(''),
  WHATSAPP_VERIFY_TOKEN: z.string().default('dev-verify-token'),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().default('en'),
  // Comma-separated E.164 numbers. When set, cloud mode refuses to message anyone else.
  // Keep this set during the Meta test-number phase.
  WHATSAPP_ALLOWED_RECIPIENTS: z.string().default(''),
  // Cloud mode refuses to message numbers outside the allowlist unless this is true (go-live switch).
  WHATSAPP_ALLOW_ALL_RECIPIENTS: bool.default(false),

  // Process queue jobs inside the API process (handy for local dev and tests).
  INLINE_WORKER: bool.default(false),
  // Serve the built web app (apps/web/dist) from the API, so one service hosts everything.
  // Empty = auto-detect ../web/dist next to the API.
  WEB_DIST_DIR: z.string().default(''),
});

const parsed = Env.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config = { ...parsed.data, EMBEDDED_DB: parsed.data.EMBEDDED_DB || parsed.data.DEMO_MODE };

if (config.NODE_ENV === 'production') {
  if (config.JWT_SECRET.startsWith('dev-only') || config.JWT_REFRESH_SECRET.startsWith('dev-only')) {
    throw new Error('Set JWT_SECRET and JWT_REFRESH_SECRET in production');
  }
  if (!config.MONGODB_URI && !config.EMBEDDED_DB) {
    throw new Error('Set MONGODB_URI (or EMBEDDED_DB=true to try SchoolBridge without a database)');
  }
}

export const mongoUri = config.MONGODB_URI || 'mongodb://127.0.0.1:27017/schoolbridge';

/** No database connected on a host that allows the built-in one. Everything is lost on restart. */
export const embeddedDb = config.EMBEDDED_DB && !config.MONGODB_URI;

/** Login codes go out on WhatsApp. In test mode they are only shown on screen, which is fine locally but not on a live server. */
export const otpAvailable = config.WHATSAPP_MODE === 'cloud' || config.NODE_ENV !== 'production';

/** The WhatsApp preview (staff only, behind login) exists while WhatsApp is in test mode. */
export const devRoutesEnabled = config.WHATSAPP_MODE === 'mock';

export const allowedRecipients = config.WHATSAPP_ALLOWED_RECIPIENTS.split(',')
  .map((s) => s.trim())
  .filter(Boolean);
