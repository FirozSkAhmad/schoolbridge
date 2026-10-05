import { Router } from 'express';
import ExcelJS from 'exceljs';
import { notFound } from '../lib/errors.js';
import { sendPdf, tablePdf } from '../lib/pdf.js';
import { sendWorkbook, styleHeader } from '../lib/sheets.js';
import { ctx } from '../middleware/auth.js';
import { REPORTS, assertReportAllowed } from '../services/reports.js';

export const reportsRouter = Router();

reportsRouter.get('/', (_req, res) => res.json(Object.keys(REPORTS)));

// GET /reports/:name?format=json|xlsx|pdf&...filters
reportsRouter.get('/:name', async (req, res) => {
  const a = ctx(req);
  const name = String(req.params.name);
  const fn = REPORTS[name];
  if (!fn) throw notFound('Unknown report');
  const { format = 'json', ...query } = req.query as Record<string, string>;
  assertReportAllowed(a, name, query);
  const report = await fn(a, query);
  const base = `${name}_${new Date().toISOString().slice(0, 10)}`;

  if (format === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(name.slice(0, 31));
    ws.addRow([report.title]).font = { bold: true, size: 14 };
    ws.addRow([report.subtitle]).font = { color: { argb: 'FF555555' } };
    ws.addRow([]);
    ws.addRow(report.headers);
    styleHeader(ws, 4);
    report.rows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((c, i) => {
      const longest = Math.max(report.headers[i]?.length ?? 4, ...report.rows.slice(0, 200).map((r) => String(r[i] ?? '').length));
      c.width = Math.min(40, Math.max(4, longest + 2));
    });
    ws.views = [{ state: 'frozen', ySplit: 4 }];
    await sendWorkbook(res, wb, `${base}.xlsx`);
    return;
  }
  if (format === 'pdf') {
    sendPdf(res, await tablePdf(report), `${base}.pdf`);
    return;
  }
  res.json(report);
});
