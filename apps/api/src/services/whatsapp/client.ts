import { randomUUID } from 'node:crypto';
import { phoneToWa } from '@schoolbridge/shared';
import { config, allowedRecipients } from '../../config.js';
import { logger } from '../../lib/logger.js';
import { redis } from '../../lib/redis.js';

/**
 * WhatsApp Cloud API client.
 *
 * WHATSAPP_MODE=mock (default): nothing leaves the server. Every message is logged and
 * pushed to a Redis list so the dev simulator (GET /api/v1/dev/whatsapp/outbox) can show it.
 * WHATSAPP_MODE=cloud: calls graph.facebook.com with the configured phone number ID and token.
 */

export interface ListRow {
  id: string;
  title: string; // max 24 chars
  description?: string; // max 72 chars
}

export interface ReplyButton {
  id: string;
  title: string; // max 20 chars
}

export type OutboundMessage =
  | { kind: 'text'; body: string }
  | {
      kind: 'template';
      name: string;
      language?: string;
      bodyParams: string[];
      quickReplyPayloads?: string[];
      /** Authentication templates: the one-time code for the "Copy code" button. */
      copyCode?: string;
      preview: string;
    }
  | { kind: 'list'; body: string; button: string; rows: ListRow[]; header?: string; footer?: string }
  | { kind: 'buttons'; body: string; buttons: ReplyButton[] }
  | { kind: 'document'; file: Buffer; filename: string; mimeType: string; caption?: string };

export interface SendResult {
  waMessageId: string;
}

export class WhatsAppError extends Error {
  constructor(
    message: string,
    public code: string,
    /** false when retrying cannot help (bad number, template not approved, blocked recipient). */
    public retryable: boolean,
  ) {
    super(message);
  }
}

export interface WhatsAppClient {
  mode: 'mock' | 'cloud';
  send(to: string, msg: OutboundMessage): Promise<SendResult>;
}

const trim = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Plain-text rendering of a message, used for the mock outbox and MessageLog previews. */
export function renderPreview(msg: OutboundMessage): string {
  switch (msg.kind) {
    case 'text':
      return msg.body;
    case 'template':
      return msg.preview;
    case 'list':
      return `${msg.body}\n${msg.rows.map((r, i) => `${i + 1}. ${r.title}${r.description ? ` (${r.description})` : ''}`).join('\n')}`;
    case 'buttons':
      return `${msg.body}\n${msg.buttons.map((b) => `[${b.title}]`).join(' ')}`;
    case 'document':
      return `📄 ${msg.filename}${msg.caption ? `\n${msg.caption}` : ''}`;
  }
}

export const MOCK_OUTBOX_KEY = 'wa:mock:outbox';

export interface MockOutboxEntry {
  id: string;
  to: string;
  at: string;
  kind: OutboundMessage['kind'];
  preview: string;
  template?: string;
  rows?: ListRow[];
  buttons?: ReplyButton[];
  quickReplies?: string[];
  documentBase64?: string;
  filename?: string;
}

class MockWhatsAppClient implements WhatsAppClient {
  mode = 'mock' as const;

  async send(to: string, msg: OutboundMessage): Promise<SendResult> {
    const id = `wamid.mock.${randomUUID()}`;
    const entry: MockOutboxEntry = {
      id,
      to,
      at: new Date().toISOString(),
      kind: msg.kind,
      preview: renderPreview(msg),
      template: msg.kind === 'template' ? msg.name : undefined,
      rows: msg.kind === 'list' ? msg.rows : undefined,
      buttons: msg.kind === 'buttons' ? msg.buttons : undefined,
      quickReplies: msg.kind === 'template' ? msg.quickReplyPayloads : undefined,
      // Keep small documents so the simulator can offer a download.
      documentBase64: msg.kind === 'document' && msg.file.length < 512 * 1024 ? msg.file.toString('base64') : undefined,
      filename: msg.kind === 'document' ? msg.filename : undefined,
    };
    logger.info({ to, kind: msg.kind, preview: entry.preview.slice(0, 200) }, '[whatsapp:mock] send');
    try {
      await redis().multi().lpush(MOCK_OUTBOX_KEY, JSON.stringify(entry)).ltrim(MOCK_OUTBOX_KEY, 0, 499).exec();
    } catch (err) {
      logger.warn({ err }, 'mock outbox write failed');
    }
    return { waMessageId: id };
  }
}

class CloudWhatsAppClient implements WhatsAppClient {
  mode = 'cloud' as const;
  private base = `https://graph.facebook.com/${config.WHATSAPP_API_VERSION}/${config.WHATSAPP_PHONE_NUMBER_ID}`;

  private async post(path: string, body: unknown): Promise<any> {
    const res = await fetch(`${this.base}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return this.handle(res);
  }

  private async handle(res: Response): Promise<any> {
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = json?.error ?? {};
      const code = String(e.code ?? res.status);
      // 131026 undeliverable, 131047 re-engagement window, 132xxx template problems, 100 bad params,
      // 131030 recipient not in allowed list (test number). Rate limits (130429, 131056) and 5xx are retryable.
      const retryable = res.status >= 500 || ['130429', '131056', '131000', '2', '4'].includes(code);
      throw new WhatsAppError(e.error_data?.details || e.message || `HTTP ${res.status}`, code, retryable);
    }
    return json;
  }

  private async uploadMedia(file: Buffer, filename: string, mimeType: string): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([new Uint8Array(file)], { type: mimeType }), filename);
    const res = await fetch(`${this.base}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.WHATSAPP_ACCESS_TOKEN}` },
      body: form,
    });
    const json = await this.handle(res);
    return json.id;
  }

  async send(to: string, msg: OutboundMessage): Promise<SendResult> {
    if (!config.WHATSAPP_PHONE_NUMBER_ID || !config.WHATSAPP_ACCESS_TOKEN) {
      throw new WhatsAppError('WhatsApp is not configured (phone number ID / token missing)', 'not_configured', false);
    }
    if (!config.WHATSAPP_ALLOW_ALL_RECIPIENTS && !allowedRecipients.includes(to)) {
      throw new WhatsAppError(`${to} is not in WHATSAPP_ALLOWED_RECIPIENTS`, 'recipient_not_allowed', false);
    }
    const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: phoneToWa(to) };
    let body: Record<string, unknown>;
    switch (msg.kind) {
      case 'text':
        body = { ...base, type: 'text', text: { body: msg.body, preview_url: false } };
        break;
      case 'template': {
        const components: unknown[] = [];
        if (msg.bodyParams.length) {
          components.push({ type: 'body', parameters: msg.bodyParams.map((text) => ({ type: 'text', text })) });
        }
        if (msg.copyCode) {
          components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: msg.copyCode }] });
        }
        msg.quickReplyPayloads?.forEach((payload, index) =>
          components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] }),
        );
        body = {
          ...base,
          type: 'template',
          template: { name: msg.name, language: { code: msg.language ?? config.WHATSAPP_TEMPLATE_LANGUAGE }, components },
        };
        break;
      }
      case 'list':
        body = {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'list',
            ...(msg.header ? { header: { type: 'text', text: trim(msg.header, 60) } } : {}),
            body: { text: trim(msg.body, 1024) },
            ...(msg.footer ? { footer: { text: trim(msg.footer, 60) } } : {}),
            action: {
              button: trim(msg.button, 20),
              sections: [
                {
                  title: 'Options',
                  rows: msg.rows.slice(0, 10).map((r) => ({
                    id: r.id,
                    title: trim(r.title, 24),
                    ...(r.description ? { description: trim(r.description, 72) } : {}),
                  })),
                },
              ],
            },
          },
        };
        break;
      case 'buttons':
        body = {
          ...base,
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: trim(msg.body, 1024) },
            action: { buttons: msg.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: trim(b.title, 20) } })) },
          },
        };
        break;
      case 'document': {
        const id = await this.uploadMedia(msg.file, msg.filename, msg.mimeType);
        body = { ...base, type: 'document', document: { id, filename: msg.filename, caption: msg.caption } };
        break;
      }
    }
    const json = await this.post('/messages', body);
    return { waMessageId: json.messages?.[0]?.id };
  }
}

let instance: WhatsAppClient | null = null;

export function whatsapp(): WhatsAppClient {
  if (!instance) instance = config.WHATSAPP_MODE === 'cloud' ? new CloudWhatsAppClient() : new MockWhatsAppClient();
  return instance;
}

/** Tests can swap in a fake. */
export function setWhatsAppClient(c: WhatsAppClient | null) {
  instance = c;
}
