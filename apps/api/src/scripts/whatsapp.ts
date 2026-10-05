/**
 * WhatsApp Cloud API setup helper. Reads the WHATSAPP_* variables from apps/api/.env.
 *
 *   npm run whatsapp -- check                 # is the token, number and business account right?
 *   npm run whatsapp -- templates             # submit any missing templates for approval, show status
 *   npm run whatsapp -- subscribe             # connect the app to the business account's webhooks
 *   npm run whatsapp -- setup                 # all three above
 *   npm run whatsapp -- test +9198XXXXXXXX    # send Meta's hello_world to one allowed number
 *   npm run whatsapp -- test +9198XXXXXXXX absence   # send a sample absence_alert (once approved)
 *
 * Only `test` sends a message, and only to a number listed in WHATSAPP_ALLOWED_RECIPIENTS.
 */
import { normalizePhone, phoneToWa } from '@schoolbridge/shared';
import { allowedRecipients, config } from '../config.js';
import { TEMPLATES, templateCreatePayload, template, type TemplateName } from '../services/whatsapp/templates.js';

const GRAPH = `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}`;

function need(...keys: (keyof typeof config)[]) {
  const missing = keys.filter((k) => !config[k]);
  if (missing.length) {
    console.error(`Missing in apps/api/.env: ${missing.join(', ')}\nSee docs/meta-setup.md for where each one is in the Meta dashboard.`);
    process.exit(1);
  }
}

async function graph(method: 'GET' | 'POST', path: string, body?: unknown) {
  const res = await fetch(`${GRAPH}${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json.error ?? {};
    throw new Error(`${e.message ?? `HTTP ${res.status}`}${e.error_user_msg ? ` — ${e.error_user_msg}` : ''} (code ${e.code ?? res.status})`);
  }
  return json;
}

async function check() {
  need('WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_BUSINESS_ACCOUNT_ID');
  const debug = await graph('GET', `/me?fields=id,name`).catch((e) => ({ error: e.message }));
  if ('error' in debug) {
    console.log(`✗ Access token rejected: ${debug.error}`);
    console.log('  Temporary tokens expire after 24 hours. Generate a system-user token (docs/meta-setup.md §1).');
    process.exit(1);
  }
  console.log(`✓ Token works (acting as ${debug.name ?? debug.id})`);
  const phone = await graph('GET', `/${config.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,messaging_limit_tier`);
  console.log(`✓ Sending number ${phone.display_phone_number} "${phone.verified_name}" · quality ${phone.quality_rating ?? 'n/a'} · limit ${phone.messaging_limit_tier ?? 'test'}`);
  const waba = await graph('GET', `/${config.WHATSAPP_BUSINESS_ACCOUNT_ID}?fields=name,currency,timezone_id`);
  console.log(`✓ Business account "${waba.name}"`);
  const subs = await graph('GET', `/${config.WHATSAPP_BUSINESS_ACCOUNT_ID}/subscribed_apps`);
  console.log(subs.data?.length ? '✓ App is subscribed to webhooks' : '• App not subscribed to webhooks yet (run: npm run whatsapp -- subscribe)');
  if (!config.WHATSAPP_APP_SECRET) console.log('• WHATSAPP_APP_SECRET is empty — the server will refuse webhooks in cloud mode');
  if (!allowedRecipients.length && !config.WHATSAPP_ALLOW_ALL_RECIPIENTS) console.log('• WHATSAPP_ALLOWED_RECIPIENTS is empty — cloud mode will not message anyone');
}

async function templates() {
  need('WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_BUSINESS_ACCOUNT_ID');
  const lang = config.WHATSAPP_TEMPLATE_LANGUAGE;
  const existing = await graph('GET', `/${config.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates?fields=name,status,language,category,rejected_reason&limit=200`);
  const have = new Map<string, any>((existing.data ?? []).filter((t: any) => t.language === lang).map((t: any) => [t.name, t]));
  for (const name of Object.keys(TEMPLATES) as TemplateName[]) {
    if (have.has(name)) continue;
    try {
      const r = await graph('POST', `/${config.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates`, templateCreatePayload(name, lang));
      have.set(name, { name, status: r.status ?? 'PENDING', category: r.category ?? TEMPLATES[name].category, submitted: true });
    } catch (e) {
      have.set(name, { name, status: 'NOT SUBMITTED', error: (e as Error).message });
    }
  }
  console.log(`\nTemplates (${lang}):`);
  for (const name of Object.keys(TEMPLATES) as TemplateName[]) {
    const t = have.get(name);
    const mark = t.status === 'APPROVED' ? '✓' : t.status === 'REJECTED' || t.error ? '✗' : '…';
    const recat = t.category && t.category !== TEMPLATES[name].category ? ` (Meta set category ${t.category})` : '';
    console.log(`  ${mark} ${name.padEnd(17)} ${t.status}${t.submitted ? ' — just submitted' : ''}${recat}${t.rejected_reason && t.rejected_reason !== 'NONE' ? ` — ${t.rejected_reason}` : ''}${t.error ? ` — ${t.error}` : ''}`);
  }
  console.log('\nApproval usually takes minutes to a few hours. Run this again to see the latest status.');
}

async function subscribe() {
  need('WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_BUSINESS_ACCOUNT_ID');
  await graph('POST', `/${config.WHATSAPP_BUSINESS_ACCOUNT_ID}/subscribed_apps`);
  console.log('✓ App subscribed to the business account. Make sure the webhook URL and the "messages" field are set in the app dashboard.');
}

async function test(raw: string | undefined, kind = 'hello') {
  need('WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID');
  const to = normalizePhone(raw);
  if (!to) {
    console.error('Give a number: npm run whatsapp -- test +9198XXXXXXXX');
    process.exit(1);
  }
  if (!allowedRecipients.includes(to)) {
    console.error(`${to} is not in WHATSAPP_ALLOWED_RECIPIENTS. Add it there first (this is the safety net for test sends).`);
    process.exit(1);
  }
  let body: Record<string, unknown>;
  if (kind === 'absence') {
    const m = template('absence_alert', [...TEMPLATES.absence_alert.example], { quickReplyPayloads: ['ATTENDANCE:test', 'TALK'] });
    if (m.kind !== 'template') throw new Error('unreachable');
    body = {
      type: 'template',
      template: {
        name: m.name,
        language: { code: config.WHATSAPP_TEMPLATE_LANGUAGE },
        components: [
          { type: 'body', parameters: m.bodyParams.map((text) => ({ type: 'text', text })) },
          ...(m.quickReplyPayloads ?? []).map((payload, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] })),
        ],
      },
    };
  } else {
    // Meta pre-approves hello_world on every new business account.
    body = { type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } };
  }
  const r = await graph('POST', `/${config.WHATSAPP_PHONE_NUMBER_ID}/messages`, { messaging_product: 'whatsapp', to: phoneToWa(to), ...body });
  console.log(`✓ Sent ${kind === 'absence' ? 'absence_alert' : 'hello_world'} to ${to} (message id ${r.messages?.[0]?.id}). Check the phone.`);
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'check') await check();
  else if (cmd === 'templates') await templates();
  else if (cmd === 'subscribe') await subscribe();
  else if (cmd === 'setup') {
    await check();
    await subscribe();
    await templates();
  } else if (cmd === 'test') await test(rest[0], rest[1]);
  else {
    console.log('Usage: npm run whatsapp -- check | templates | subscribe | setup | test <phone> [absence]');
    process.exit(1);
  }
} catch (e) {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
}
