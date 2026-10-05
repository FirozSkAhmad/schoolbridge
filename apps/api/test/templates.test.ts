import { describe, expect, it } from 'vitest';
import { TEMPLATES, template, templateCreatePayload, type TemplateName } from '../src/services/whatsapp/templates.js';

describe('WhatsApp templates', () => {
  it('builds Graph API create payloads with one sample value per placeholder', () => {
    for (const name of Object.keys(TEMPLATES) as TemplateName[]) {
      const t = TEMPLATES[name];
      const p = templateCreatePayload(name, 'en') as any;
      expect(p.name).toBe(name);
      expect(p.category).toBe(t.category);
      if (t.category === 'AUTHENTICATION') {
        expect(p.components.find((c: any) => c.type === 'BUTTONS').buttons[0].otp_type).toBe('COPY_CODE');
        continue;
      }
      const body = p.components.find((c: any) => c.type === 'BODY');
      const placeholders = t.body.match(/\{\{\d+\}\}/g)!.length;
      expect(body.example.body_text[0]).toHaveLength(placeholders);
      const buttons = p.components.find((c: any) => c.type === 'BUTTONS');
      expect(buttons?.buttons.map((b: any) => b.text) ?? []).toEqual([...t.buttons]);
    }
  });

  it('cleans parameters WhatsApp would reject', () => {
    const m = template('school_notice', ['Sunrise', 'Line one\nline two\twith     gaps']) as any;
    expect(m.bodyParams[1]).toBe('Line one line two with   gaps');
  });
});
