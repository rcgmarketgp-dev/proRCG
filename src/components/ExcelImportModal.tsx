import React, { useMemo, useState } from 'react';
import { X, Upload, Download, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { ColumnDef, Language, MachineRecord, StatusDef } from '../types';
import { getT } from '../i18n/translations';
import {
  autoMatchColumns,
  downloadExcelTemplate,
  parseSpreadsheetFile,
} from '../utils/excelExport';

interface ExcelImportModalProps {
  columns: ColumnDef[];
  statuses: StatusDef[];
  existingMachines: MachineRecord[];
  lang: Language;
  onClose: () => void;
  onImport: (newMachines: MachineRecord[]) => Promise<void> | void;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  columns,
  statuses,
  existingMachines,
  lang,
  onClose,
  onImport,
}) => {
  const t = getT(lang);
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);

  const mappableCols = useMemo(
    () => [...columns].filter((c) => c.key !== 'driveFolderId').sort((a, b) => a.order - b.order),
    [columns]
  );

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      const parsed = await parseSpreadsheetFile(file);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping(autoMatchColumns(parsed.headers, mappableCols));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse spreadsheet');
    }
  };

  const validatedRows = useMemo(() => {
    const existingKeys = new Set(
      existingMachines.map((m) =>
        `${String(m.values.model || '').trim().toLowerCase()}::${String(
          m.values.serialNumber || ''
        )
          .trim()
          .toLowerCase()}`
      )
    );

    const requiredKeys = mappableCols.filter((c) => c.required).map((c) => c.key);

    return rows.map((row, idx) => {
      const values: Record<string, string | number | boolean> = {};
      Object.entries(mapping).forEach(([fileHeader, colKey]) => {
        if (!colKey) return;
        const col = mappableCols.find((c) => c.key === colKey);
        const raw = row[fileHeader] ?? '';
        if (col?.type === 'number') {
          const n = Number(String(raw).replace(/,/g, ''));
          values[colKey] = raw === '' || Number.isNaN(n) ? '' : n;
        } else if (col?.type === 'checkbox') {
          values[colKey] = raw === 'true' || raw === '1' || raw === 'بله' || raw === 'Yes';
        } else {
          values[colKey] = raw;
        }
      });

      const missingRequired = requiredKeys.filter((k) => {
        if (k === 'status') return false; // defaults cleanly
        return String(values[k] ?? '').trim() === '';
      });

      const dupKey = `${String(values.model || '').trim().toLowerCase()}::${String(
        values.serialNumber || ''
      )
        .trim()
        .toLowerCase()}`;
      const isDuplicate =
        Boolean(String(values.model || '').trim()) && existingKeys.has(dupKey);

      const rawStatus = String(values.status || '').trim().toLowerCase();
      const matchedStatus = statuses.find(
        (s) =>
          s.key.toLowerCase() === rawStatus ||
          s.labelEn.toLowerCase() === rawStatus ||
          s.labelFa.toLowerCase() === rawStatus
      );
      const resolvedStatus = matchedStatus?.key || statuses[0]?.key || 'ready';
      values.status = resolvedStatus;

      return {
        rowNumber: idx + 2,
        values,
        status: resolvedStatus,
        isDuplicate,
        errorMsg:
          missingRequired.length > 0
            ? missingRequired
                .map((k) => {
                  const col = mappableCols.find((c) => c.key === k);
                  return lang === 'fa' ? col?.labelFa : col?.labelEn;
                })
                .join(', ')
            : '',
      };
    });
  }, [rows, mapping, existingMachines, mappableCols, statuses, lang]);

  const validImportable = useMemo(
    () =>
      validatedRows.filter(
        (r) => !r.errorMsg && (!skipDuplicates || !r.isDuplicate)
      ),
    [validatedRows, skipDuplicates]
  );

  const dupCount = validatedRows.filter((r) => r.isDuplicate).length;
  const errCount = validatedRows.filter((r) => Boolean(r.errorMsg)).length;

  const handleImportNow = async () => {
    if (validImportable.length === 0) return;
    setImporting(true);
    try {
      const now = new Date().toISOString();
      const newRecords: MachineRecord[] = validImportable.map((item, idx) => {
        const id =
          String(item.values.id || '').trim() ||
          `RCG-${Date.now().toString().slice(-4)}-${idx + 1}`;
        return {
          id,
          status: item.status,
          createdAt: now,
          updatedAt: now,
          notes: [],
          history: [
            {
              id: `h_${Date.now()}_${idx}`,
              action: lang === 'fa' ? 'ورود گروهی از فایل اکسل' : 'Imported via Excel',
              timestamp: now,
            },
          ],
          values: {
            ...item.values,
            id,
            status: item.status,
            createdDate: String(item.values.createdDate || now.slice(0, 10)),
          },
        };
      });

      await onImport(newRecords);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.importModal.title}</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => downloadExcelTemplate(columns, lang)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.importModal.downloadTemplate}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Upload Zone */}
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className="block p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/50 text-center cursor-pointer hover:border-accent-500 transition-colors"
          >
            <Upload className="w-7 h-7 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {t.importModal.selectFile}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{t.importModal.dropZone}</p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
          </label>

          {headers.length > 0 && (
            <>
              {/* Column Mapping */}
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {t.importModal.stepMap}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {headers.map((header) => (
                    <div
                      key={header}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-1.5"
                    >
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 block truncate">
                        {header}
                      </span>
                      <select
                        value={mapping[header] || ''}
                        onChange={(e) =>
                          setMapping((prev) => ({ ...prev, [header]: e.target.value }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                      >
                        <option value="">{t.importModal.ignoreColumn}</option>
                        {mappableCols.map((col) => (
                          <option key={col.id} value={col.key}>
                            {lang === 'fa' ? col.labelFa : col.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Validation Summary & Preview Table */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {t.importModal.rowsDetected.replace('{count}', String(rows.length))}
                    </span>
                    {dupCount > 0 && (
                      <span className="text-amber-600 dark:text-amber-400 font-medium tabular-nums">
                        · {t.importModal.duplicatesWarning.replace('{count}', String(dupCount))}
                      </span>
                    )}
                    {errCount > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-medium tabular-nums">
                        · {t.importModal.errorsWarning.replace('{count}', String(errCount))}
                      </span>
                    )}
                  </div>

                  {dupCount > 0 && (
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="w-4 h-4 rounded"
                      />
                      <span>{t.importModal.skipDuplicates}</span>
                    </label>
                  )}
                </div>

                <div className="max-h-60 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-950 sticky top-0 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3 text-start">#</th>
                        <th className="py-2 px-3 text-start">{lang === 'fa' ? 'برند' : 'Brand'}</th>
                        <th className="py-2 px-3 text-start">{lang === 'fa' ? 'مدل' : 'Model'}</th>
                        <th className="py-2 px-3 text-start">{lang === 'fa' ? 'نوع' : 'Type'}</th>
                        <th className="py-2 px-3 text-start">{lang === 'fa' ? 'نتیجه' : 'Validation'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {validatedRows.slice(0, 50).map((r) => (
                        <tr key={r.rowNumber}>
                          <td className="py-2 px-3 tabular-nums text-slate-400">{r.rowNumber}</td>
                          <td className="py-2 px-3">{String(r.values.brand || '—')}</td>
                          <td className="py-2 px-3">{String(r.values.model || '—')}</td>
                          <td className="py-2 px-3">{String(r.values.machineType || '—')}</td>
                          <td className="py-2 px-3">
                            {r.errorMsg ? (
                              <span className="inline-flex items-center gap-1 text-rose-600 font-medium">
                                <AlertCircle className="w-3.5 h-3.5" />
                                <span>{r.errorMsg}</span>
                              </span>
                            ) : r.isDuplicate ? (
                              <span className="text-amber-600 font-medium">{t.importModal.rowDuplicate}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-600 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{t.importModal.rowValid}</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={validImportable.length === 0 || importing}
            onClick={handleImportNow}
            className="px-5 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-50"
          >
            {importing
              ? t.importModal.importing
              : t.importModal.importNow.replace('{count}', String(validImportable.length))}
          </button>
        </div>
      </div>
    </div>
  );
};
