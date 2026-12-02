import * as XLSX from 'xlsx';
import type { ColumnDef, Language, MachineRecord, StatusDef } from '../types';
import { getStatusLabel } from './formatters';

export interface ParsedExcelSheet {
  headers: string[];
  rows: Record<string, string>[];
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedExcelSheet> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('Spreadsheet is empty.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
  if (rawRows.length < 2) {
    throw new Error('No data rows found in spreadsheet.');
  }

  const headers = rawRows[0].map((h, i) => String(h || `Column_${i + 1}`).trim());
  const rows = rawRows
    .slice(1)
    .filter((r) => r.some((cell) => String(cell ?? '').trim() !== ''))
    .map((r) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = String(r[idx] ?? '').trim();
      });
      return obj;
    });

  return { headers, rows };
}

export function autoMatchColumns(headers: string[], columns: ColumnDef[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  const normalize = (s: string) => s.toLowerCase().replace(/[\s_\-()]+/g, '');

  for (const header of headers) {
    const nh = normalize(header);
    const matched = columns.find((col) => {
      const nEn = normalize(col.labelEn);
      const nFa = normalize(col.labelFa);
      const nKey = normalize(col.key);
      return (
        nh === nEn ||
        nh === nFa ||
        nh === nKey ||
        nh.includes(nKey) ||
        nEn.includes(nh) ||
        (col.key === 'brand' && (nh.includes('برند') || nh.includes('سازنده'))) ||
        (col.key === 'model' && (nh.includes('مدل') || nh.includes('تیپ'))) ||
        (col.key === 'machineType' && (nh.includes('نوع') || nh.includes('دسته'))) ||
        (col.key === 'year' && (nh.includes('سال') || nh.includes('year'))) ||
        (col.key === 'salePrice' && (nh.includes('فروش') || nh.includes('قیمت'))) ||
        (col.key === 'purchasePrice' && nh.includes('خرید'))
      );
    });
    mapping[header] = matched ? matched.key : '';
  }

  return mapping;
}

export function downloadExcelTemplate(columns: ColumnDef[], lang: Language) {
  const editableCols = [...columns]
    .filter((c) => c.key !== 'id' && c.key !== 'driveFolderId' && c.key !== 'createdDate')
    .sort((a, b) => a.order - b.order);

  const headers = editableCols.map((c) => (lang === 'fa' ? c.labelFa : c.labelEn));
  const sampleRow = editableCols.map((c) => {
    if (c.key === 'brand') return 'Martin';
    if (c.key === 'model') return 'T75 PreX';
    if (c.key === 'machineType') return 'Panel Saw | دورکن';
    if (c.key === 'year') return 2021;
    if (c.key === 'country') return 'Germany';
    if (c.key === 'powerKw') return 7.5;
    if (c.key === 'salePrice') return 650000000;
    if (c.key === 'status') return 'ready';
    if (c.type === 'number') return 0;
    return '';
  });

  const ws = XLSX.utils.aoa_to_sheet([headers, sampleRow]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Machines');
  XLSX.writeFile(wb, 'RCG_Machines_Import_Template.xlsx');
}

export function exportMachinesToExcel(
  machines: MachineRecord[],
  columns: ColumnDef[],
  statuses: StatusDef[],
  lang: Language,
  format: 'xlsx' | 'csv'
) {
  const visibleCols = [...columns].filter((c) => c.visible).sort((a, b) => a.order - b.order);
  const headers = visibleCols.map((c) => (lang === 'fa' ? c.labelFa : c.labelEn));
  const rows = machines.map((m) =>
    visibleCols.map((c) => {
      if (c.key === 'id') return m.id;
      if (c.key === 'status') return getStatusLabel(m.status, statuses, lang);
      const val = m.values[c.key];
      if (typeof val === 'boolean') return val ? (lang === 'fa' ? 'بله' : 'Yes') : (lang === 'fa' ? 'خیر' : 'No');
      return val ?? '';
    })
  );

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'RCG Machines');
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'csv') {
    XLSX.writeFile(wb, `RCG_Machines_${stamp}.csv`, { bookType: 'csv' });
  } else {
    XLSX.writeFile(wb, `RCG_Machines_${stamp}.xlsx`);
  }
}
