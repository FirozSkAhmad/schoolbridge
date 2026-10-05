import PdfPrinter from 'pdfmake';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';

// Standard PDF fonts: no font files to ship. (Indic scripts need a bundled TTF; Phase 2.)
const printer = new PdfPrinter({
  Helvetica: { normal: 'Helvetica', bold: 'Helvetica-Bold', italics: 'Helvetica-Oblique', bolditalics: 'Helvetica-BoldOblique' },
});

export function renderPdf(def: TDocumentDefinitions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = printer.createPdfKitDocument({ defaultStyle: { font: 'Helvetica', fontSize: 9 }, ...def });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/** A titled table, landscape when wide. Used by every report export. */
export function tablePdf(opts: { title: string; subtitle?: string; headers: string[]; rows: (string | number)[][]; widths?: (string | number)[] }) {
  const landscape = opts.headers.length > 9;
  const body: Content = {
    table: {
      headerRows: 1,
      widths: opts.widths ?? opts.headers.map(() => (opts.headers.length > 12 ? 'auto' : '*')),
      body: [
        opts.headers.map((h) => ({ text: h, bold: true, fillColor: '#1f6f50', color: 'white' })),
        ...opts.rows.map((r) => r.map((c) => ({ text: String(c ?? '') }))),
      ],
    },
    layout: { hLineColor: '#dddddd', vLineColor: '#dddddd', fillColor: (i: number) => (i > 0 && i % 2 === 0 ? '#f4f7f5' : null) },
    fontSize: opts.headers.length > 20 ? 6 : 8,
  };
  return renderPdf({
    pageOrientation: landscape ? 'landscape' : 'portrait',
    pageMargins: [24, 32, 24, 32],
    content: [
      { text: opts.title, fontSize: 14, bold: true, margin: [0, 0, 0, 2] },
      ...(opts.subtitle ? [{ text: opts.subtitle, color: '#555555', margin: [0, 0, 0, 10] as [number, number, number, number] }] : []),
      body,
    ],
    footer: (page, pages) => ({ text: `SchoolBridge · page ${page} of ${pages}`, alignment: 'center', fontSize: 7, color: '#888888' }),
  });
}

export function sendPdf(res: import('express').Response, buf: Buffer, filename: string) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
}
