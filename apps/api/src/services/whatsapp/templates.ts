import type { OutboundMessage } from './client.js';

/**
 * Message templates. Names and body text must match what is submitted in WhatsApp Manager
 * (see docs/meta-setup.md). Body params fill {{1}}, {{2}}, ... in order.
 */

export const TEMPLATES = {
  absence_alert: {
    category: 'UTILITY',
    body: 'Dear Parent, {{1}} of Class {{2}} was marked absent today, {{3}}. If this is a mistake, please contact the class teacher. – {{4}}',
    buttons: ['Check attendance', 'Talk to school'],
    example: ['Ravi Kumar', '5-B', '5 Oct 2026', 'Sunrise Public School'],
  },
  late_arrival: {
    category: 'UTILITY',
    body: 'Dear Parent, {{1}} reached school late today at {{2}}. – {{3}}',
    buttons: [],
    example: ['Ravi Kumar', '9:20 AM', 'Sunrise Public School'],
  },
  result_published: {
    category: 'UTILITY',
    body: "Dear Parent, {{1}}'s {{2}} results are now available. Tap below to view the report card. – {{3}}",
    buttons: ['View report card'],
    example: ['Ravi Kumar', 'Half-Yearly 2026', 'Sunrise Public School'],
  },
  school_notice: {
    category: 'UTILITY',
    body: 'Notice from {{1}}: {{2}}. Reply NOTICES to see all recent notices.',
    buttons: [],
    example: ['Sunrise Public School', 'School will remain closed on 2 Oct for Gandhi Jayanti'],
  },
  login_otp: {
    category: 'AUTHENTICATION',
    body: '{{1}} is your verification code.',
    buttons: [],
    example: ['482913'],
  },
} as const;

export type TemplateName = keyof typeof TEMPLATES;

function fill(body: string, params: string[]) {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n) => params[Number(n) - 1] ?? '');
}

/** WhatsApp rejects template params with newlines, tabs or 4+ consecutive spaces. */
function clean(p: string) {
  return p.replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();
}

export function template(
  name: TemplateName,
  params: string[],
  opts: { quickReplyPayloads?: string[]; copyCode?: string } = {},
): OutboundMessage {
  const bodyParams = params.map(clean);
  return {
    kind: 'template',
    name,
    bodyParams,
    quickReplyPayloads: opts.quickReplyPayloads,
    copyCode: opts.copyCode,
    preview: fill(TEMPLATES[name].body, bodyParams) + (TEMPLATES[name].buttons.length ? `\n[${TEMPLATES[name].buttons.join('] [')}]` : ''),
  };
}

/**
 * Graph API payload to create a template in WhatsApp Manager
 * (POST /{whatsapp-business-account-id}/message_templates). Used by `npm run whatsapp -- templates`.
 */
export function templateCreatePayload(name: TemplateName, language: string) {
  const t = TEMPLATES[name];
  if (t.category === 'AUTHENTICATION') {
    // Meta fixes the body text of authentication templates; we only choose the options.
    return {
      name,
      language,
      category: t.category,
      components: [
        { type: 'BODY', add_security_recommendation: true },
        { type: 'FOOTER', code_expiration_minutes: 5 },
        { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE', text: 'Copy code' }] },
      ],
    };
  }
  const components: Record<string, unknown>[] = [{ type: 'BODY', text: t.body, example: { body_text: [[...t.example]] } }];
  if (t.buttons.length) components.push({ type: 'BUTTONS', buttons: t.buttons.map((text) => ({ type: 'QUICK_REPLY', text })) });
  return { name, language, category: t.category, components };
}
