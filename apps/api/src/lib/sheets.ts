import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import type { Response } from 'express';
import { badRequest } from './errors.js';

export interface Table {
  headers: string[];
  /** Each row keyed by header text; `__row` is the 1-based spreadsheet row number. */
  rows: (Record<string, string> & { __row: number })[];
  /** Hidden "_ids" sheet of a pre-filled template, when present. */
  hidden?: Record<string, string>[];
}

export function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('').trim();
    if ('text' in v) return String(v.text).trim();
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('error' in v) return '';
  }
  return String(v).trim();
}

function sheetToObjects(ws: ExcelJS.Worksheet): Table {
  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, col) => (headers[col - 1] = cellText(cell.value)));
  const rows: Table['rows'] = [];
  ws.eachRow({ includeEmpty: false }, (row, n) => {
    if (n === 1) return;
    const obj: Record<string, string> & { __row: number } = { __row: n } as any;
    let any = false;
    headers.forEach((h, i) => {
      if (!h) return;
      const t = cellText(row.getCell(i + 1).value);
      if (t) any = true;
      obj[h] = t;
    });
    if (any) rows.push(obj);
  });
  return { headers: headers.filter(Boolean), rows };
}

export async function readTable(buf: Buffer, filename: string): Promise<Table> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = buf.toString('utf8').replace(/^\uFEFF/, '');
    const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() });
    return {
      headers: (parsed.meta.fields ?? []).filter(Boolean),
      rows: parsed.data.map((r, i) => {
        const o: any = { __row: i + 2 };
        for (const [k, v] of Object.entries(r)) o[k] = String(v ?? '').trim();
        return o;
      }),
    };
  }
  if (lower.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(buf as any);
    } catch {
      throw badRequest('Could not read this Excel file. Save it as .xlsx and try again.');
    }
    const ws = wb.worksheets.find((w) => w.state !== 'hidden' && w.state !== 'veryHidden') ?? wb.worksheets[0];
    if (!ws) throw badRequest('The file has no sheets');
    const table = sheetToObjects(ws);
    const ids = wb.getWorksheet('_ids');
    if (ids) table.hidden = sheetToObjects(ids).rows;
    return table;
  }
  throw badRequest('Upload an .xlsx or .csv file');
}

/** Find a column by any of its accepted names (case/space-insensitive). */
export function pick(headers: string[], ...names: string[]): string | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const wanted = names.map(norm);
  return headers.find((h) => wanted.includes(norm(h)));
}

export function styleHeader(ws: ExcelJS.Worksheet, row = 1) {
  const r = ws.getRow(row);
  r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6F50' } };
  r.alignment = { vertical: 'middle' };
}

export async function sendWorkbook(res: Response, wb: ExcelJS.Workbook, filename: string) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  const buf = await wb.xlsx.writeBuffer();
  res.send(Buffer.from(buf as ArrayBuffer));
}
