import React, { useRef, useState } from 'react';
import {
  X,
  Sparkles,
  ImagePlus,
  Loader2,
  RotateCcw,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import type { ColumnDef, DriveImage, Language, MachineRecord, StatusDef } from '../types';
import { getT } from '../i18n/translations';
import { compressImageFile, prepareAiImagePayloads } from '../utils/imageTools';
import { analyzeMachineSpecs, type CaptionSource } from '../services/captionApi';

interface MachineFormModalProps {
  machine: MachineRecord | null;
  columns: ColumnDef[];
  statuses: StatusDef[];
  lang: Language;
  accessToken?: string | null;
  onClose: () => void;
  onSave: (machine: MachineRecord, isNew: boolean) => Promise<void> | void;
}

interface AttachedFormPhoto {
  id: string;
  name: string;
  dataUrl: string;
}

export const MachineFormModal: React.FC<MachineFormModalProps> = ({
  machine,
  columns,
  statuses,
  lang,
  accessToken,
  onClose,
  onSave,
}) => {
  const t = getT(lang);
  const isNew = !machine;
  const photoInputRef = useRef<HTMLInputElement>(null);

  const editableColumns = [...columns]
    .filter((c) => c.key !== 'id' && c.key !== 'createdDate' && c.key !== 'driveFolderId')
    .sort((a, b) => a.order - b.order);

  const [values, setValues] = useState<Record<string, string | number | boolean>>(() => {
    if (machine) return { ...machine.values };
    const initial: Record<string, string | number | boolean> = {
      status: statuses[0]?.key || 'ready',
    };
    editableColumns.forEach((col) => {
      if (col.type === 'checkbox') initial[col.key] = false;
      else if (initial[col.key] === undefined) initial[col.key] = '';
    });
    return initial;
  });

  const [photoDirectoryPath, setPhotoDirectoryPath] = useState(
    machine?.photoDirectoryPath || ''
  );
  const [attachedPhotos, setAttachedPhotos] = useState<AttachedFormPhoto[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSummary, setAiSummary] = useState('');
  const [aiSources, setAiSources] = useState<CaptionSource[]>([]);
  const [aiFilledKeys, setAiFilledKeys] = useState<Set<string>>(new Set());
  const [aiFieldReasons, setAiFieldReasons] = useState<Record<string, string>>({});
  const [undoSnapshot, setUndoSnapshot] = useState<Record<string, string | number | boolean> | null>(
    null
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const handleAttachPhotos = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: AttachedFormPhoto[] = [];
    for (const file of Array.from(fileList).slice(0, 4)) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const { dataUrl } = await compressImageFile(file, 1400, 0.85);
        added.push({
          id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          dataUrl,
        });
      } catch {
        // Ignore broken image
      }
    }
    if (added.length > 0) {
      setAttachedPhotos((prev) => [...prev, ...added].slice(0, 6));
    }
    if (photoInputRef.current) photoInputRef.current.value = '';
  };

  const handleAiFillEmptyFields = async () => {
    setError('');
    setAiLoading(true);
    try {
      const candidateSources: Array<{ id?: string; url?: string }> = [];
      attachedPhotos.forEach((p) => {
        candidateSources.push({ id: p.id, url: p.dataUrl });
      });
      if (candidateSources.length === 0 && machine) {
        if (machine.coverImageUrl) {
          candidateSources.push({ id: machine.coverImageId, url: machine.coverImageUrl });
        }
        (machine.previewImages || []).forEach((url, idx) => {
          candidateSources.push({ id: `preview_${idx}`, url });
        });
        (machine.localImages || []).forEach((img) => {
          candidateSources.push({
            id: img.id,
            url: img.localDataUrl || img.thumbnailLink || img.webContentLink,
          });
        });
      }

      const imagePayloads =
        candidateSources.length > 0
          ? await prepareAiImagePayloads(candidateSources, accessToken, 3, 1024)
          : [];

      const res = await analyzeMachineSpecs({
        lang,
        currentValues: values,
        columns: editableColumns,
        images: imagePayloads,
      });

      const entries = Object.entries(res.suggestedValues);
      if (entries.length === 0) {
        setAiSummary(res.summary || t.form.aiNoEmptyFields);
        setAiSources(res.sources);
        return;
      }

      setUndoSnapshot({ ...values });
      const nextFilled = new Set<string>();
      setValues((prev) => {
        const updated = { ...prev };
        for (const [k, v] of entries) {
          const cur = updated[k];
          if (cur === undefined || cur === null || String(cur).trim() === '') {
            updated[k] = v;
            nextFilled.add(k);
          }
        }
        return updated;
      });
      setAiFilledKeys(nextFilled);
      setAiFieldReasons(res.fieldReasons);
      setAiSummary(
        res.summary || t.form.aiAppliedSummary.replace('{count}', String(nextFilled.size))
      );
      setAiSources(res.sources);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI analysis failed');
    } finally {
      setAiLoading(false);
    }
  };

  const handleUndoAiFill = () => {
    if (!undoSnapshot) return;
    setValues(undoSnapshot);
    setUndoSnapshot(null);
    setAiFilledKeys(new Set());
    setAiFieldReasons({});
    setAiSummary('');
    setAiSources([]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    for (const col of editableColumns) {
      if (col.required) {
        const val = values[col.key];
        if (val === undefined || val === null || String(val).trim() === '') {
          setError(
            t.form.requiredError.replace('{field}', lang === 'fa' ? col.labelFa : col.labelEn)
          );
          return;
        }
      }
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const id =
        machine?.id ||
        `RCG-${Math.floor(100 + Math.random() * 900)}-${Date.now().toString().slice(-3)}`;
      const status = String(values.status || statuses[0]?.key || 'ready');

      const newDriveImgs: DriveImage[] = attachedPhotos.map((p) => ({
        id: p.id,
        name: p.name,
        category: 'after',
        localDataUrl: p.dataUrl,
        createdTime: nowIso,
      }));
      const mergedLocalImages = [...(machine?.localImages || []), ...newDriveImgs];
      const mergedPreviewImages = [
        ...(machine?.previewImages || []),
        ...attachedPhotos.map((p) => p.dataUrl),
      ].filter((u, i, arr) => arr.indexOf(u) === i);

      const record: MachineRecord = {
        id,
        status,
        coverImageId: machine?.coverImageId || newDriveImgs[0]?.id,
        coverImageUrl: machine?.coverImageUrl || newDriveImgs[0]?.localDataUrl,
        previewImages: mergedPreviewImages.length > 0 ? mergedPreviewImages : undefined,
        photoDirectoryPath: photoDirectoryPath.trim() || undefined,
        driveFolderId: machine?.driveFolderId,
        beforeFolderId: machine?.beforeFolderId,
        afterFolderId: machine?.afterFolderId,
        createdAt: machine?.createdAt || nowIso,
        updatedAt: nowIso,
        localImages: mergedLocalImages,
        notes: machine?.notes || [],
        history: [
          {
            id: `h_${Date.now()}`,
            action: isNew
              ? lang === 'fa'
                ? 'ثبت دستگاه جدید'
                : 'Created machine'
              : lang === 'fa'
                ? 'ویرایش مشخصات دستگاه'
                : 'Updated specifications',
            timestamp: nowIso,
          },
          ...(machine?.history || []),
        ],
        values: {
          ...values,
          id,
          status,
          createdDate: String(machine?.values.createdDate || nowIso.slice(0, 10)),
          driveFolderId: machine?.driveFolderId || '',
        },
      };

      await onSave(record, isNew);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {isNew ? t.form.addTitle : t.form.editTitle}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
          {/* AI Photo & Authoritative Search Assistant */}
          <div className="p-4 rounded-xl border border-accent-200 dark:border-accent-900/60 bg-accent-50/40 dark:bg-accent-950/20 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-accent-800 dark:text-accent-200">
                  <Sparkles className="w-4 h-4 text-accent-600 dark:text-accent-400" />
                  <span>{t.form.aiFillTitle}</span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  {t.form.aiFillDesc}
                </p>
              </div>
            </div>

            <input
              ref={photoInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => handleAttachPhotos(e.target.files)}
              className="hidden"
            />

            {attachedPhotos.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                {attachedPhotos.map((p) => (
                  <div
                    key={p.id}
                    className="relative w-16 h-14 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100"
                  >
                    <img src={p.dataUrl} alt={p.name} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() =>
                        setAttachedPhotos((prev) => prev.filter((item) => item.id !== p.id))
                      }
                      className="absolute top-0.5 end-0.5 p-0.5 rounded bg-black/65 text-white hover:bg-rose-600"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{t.form.aiAttachPhoto}</span>
              </button>

              <button
                type="button"
                disabled={aiLoading}
                onClick={handleAiFillEmptyFields}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60"
              >
                {aiLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{aiLoading ? t.form.aiAnalyzing : t.form.aiAnalyzeBtn}</span>
              </button>

              {undoSnapshot && (
                <button
                  type="button"
                  onClick={handleUndoAiFill}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-900"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t.form.aiUndoFill}</span>
                </button>
              )}
            </div>

            {aiSummary && (
              <div className="p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-accent-200/70 dark:border-accent-900/50 space-y-1.5">
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {aiSummary}
                </p>
                {aiSources.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {aiSources.map((src, i) => (
                      <a
                        key={`${src.url}-${i}`}
                        href={src.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-accent-700 dark:text-accent-300 hover:underline max-w-[230px] truncate"
                      >
                        <ExternalLink className="w-3 h-3 shrink-0" />
                        <span className="truncate">{src.title}</span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {editableColumns.map((col) => {
              const label = lang === 'fa' ? col.labelFa : col.labelEn;
              const rawVal = values[col.key];
              const isAiFilled = aiFilledKeys.has(col.key);
              const reasonHint = aiFieldReasons[col.key];

              const renderLabelRow = () => (
                <div className="flex items-center justify-between gap-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                    {label} {col.required && <span className="text-rose-500">*</span>}
                  </label>
                  {isAiFilled && (
                    <span
                      title={reasonHint || t.form.aiFilledBadge}
                      className="px-1.5 py-0.5 rounded bg-accent-100 dark:bg-accent-900/50 text-accent-800 dark:text-accent-200 text-[10px] font-semibold"
                    >
                      {t.form.aiFilledBadge}
                    </span>
                  )}
                </div>
              );

              if (col.key === 'status') {
                return (
                  <div key={col.id} className="space-y-1.5">
                    {renderLabelRow()}
                    <select
                      value={String(rawVal || statuses[0]?.key || 'ready')}
                      onChange={(e) => setValues((v) => ({ ...v, status: e.target.value }))}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                    >
                      {statuses.map((s) => (
                        <option key={s.key} value={s.key}>
                          {lang === 'fa' ? s.labelFa : s.labelEn}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              }

              if (col.type === 'dropdown') {
                return (
                  <div key={col.id} className="space-y-1.5">
                    {renderLabelRow()}
                    <select
                      value={String(rawVal || '')}
                      onChange={(e) => setValues((v) => ({ ...v, [col.key]: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white ${
                        isAiFilled
                          ? 'border-accent-400 dark:border-accent-600'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <option value="">—</option>
                      {(col.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              }

              if (col.type === 'checkbox') {
                return (
                  <div key={col.id} className="flex items-center gap-2.5 pt-6">
                    <input
                      id={`field-${col.id}`}
                      type="checkbox"
                      checked={Boolean(rawVal)}
                      onChange={(e) => setValues((v) => ({ ...v, [col.key]: e.target.checked }))}
                      className="w-4 h-4 rounded"
                    />
                    <label
                      htmlFor={`field-${col.id}`}
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                    >
                      {label}
                    </label>
                  </div>
                );
              }

              const isLongText = col.key === 'conditionNotes';
              return (
                <div key={col.id} className={`space-y-1.5 ${isLongText ? 'sm:col-span-2' : ''}`}>
                  {renderLabelRow()}
                  {isLongText ? (
                    <textarea
                      rows={3}
                      value={String(rawVal ?? '')}
                      onChange={(e) => setValues((v) => ({ ...v, [col.key]: e.target.value }))}
                      className={`w-full px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white ${
                        isAiFilled
                          ? 'border-accent-400 dark:border-accent-600'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    />
                  ) : (
                    <input
                      type={
                        col.type === 'number'
                          ? 'number'
                          : col.type === 'date'
                            ? 'date'
                            : col.type === 'link'
                              ? 'url'
                              : 'text'
                      }
                      step="any"
                      value={String(rawVal ?? '')}
                      onChange={(e) =>
                        setValues((v) => ({
                          ...v,
                          [col.key]:
                            col.type === 'number'
                              ? e.target.value === ''
                                ? ''
                                : Number(e.target.value)
                              : e.target.value,
                        }))
                      }
                      className={`w-full px-3 py-2 rounded-lg border bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white tabular-nums ${
                        isAiFilled
                          ? 'border-accent-400 dark:border-accent-600'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    />
                  )}
                </div>
              );
            })}

            <div className="sm:col-span-2 space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                {t.gallery.directoryPathLabel}
              </label>
              <input
                type="text"
                dir="ltr"
                value={photoDirectoryPath}
                onChange={(e) => setPhotoDirectoryPath(e.target.value)}
                placeholder={t.gallery.directoryPathPlaceholder}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t.form.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60"
            >
              {saving ? t.form.saving : t.form.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
