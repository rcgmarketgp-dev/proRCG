import React, { useEffect, useState } from 'react';
import {
  X,
  Edit3,
  Trash2,
  Share2,
  Printer,
  Upload,
  Camera,
  Star,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Wrench,
  Send,
  Sparkles,
  Loader2,
  RotateCcw,
  ExternalLink,
} from 'lucide-react';
import type {
  ColumnDef,
  CurrencyCode,
  DriveImage,
  Language,
  MachineRecord,
  StatusDef,
} from '../types';
import { getT } from '../i18n/translations';
import {
  formatCurrency,
  formatDateTime,
  getMachineTitle,
  getStatusBadgeClasses,
} from '../utils/formatters';
import { compressImageFile, prepareAiImagePayloads } from '../utils/imageTools';
import {
  deleteDriveFile,
  ensureMachineFolders,
  listMachineImages,
  uploadImageToDrive,
} from '../services/googleDrive';
import {
  analyzeMachineSpecs,
  generateInspectionNote,
  type CaptionSource,
} from '../services/captionApi';
import { ConfirmDialog } from './ConfirmDialog';
import { DirectoryGalleryBrowser } from './DirectoryGalleryBrowser';

interface MachineProfileDrawerProps {
  machine: MachineRecord;
  columns: ColumnDef[];
  statuses: StatusDef[];
  lang: Language;
  currency: CurrencyCode;
  accessToken: string | null;
  rootFolderId: string;
  onClose: () => void;
  onEdit: (machine: MachineRecord) => void;
  onDelete: (machineId: string) => void;
  onShare: (machine: MachineRecord, loadedImages: DriveImage[]) => void;
  onUpdateMachine: (updated: MachineRecord) => void;
  onToast: (msg: string) => void;
}

export const MachineProfileDrawer: React.FC<MachineProfileDrawerProps> = ({
  machine,
  columns,
  statuses,
  lang,
  currency,
  accessToken,
  rootFolderId,
  onClose,
  onEdit,
  onDelete,
  onShare,
  onUpdateMachine,
  onToast,
}) => {
  const t = getT(lang);
  const [activeTab, setActiveTab] = useState<'specs' | 'gallery' | 'history'>('specs');
  const [noteInput, setNoteInput] = useState('');
  const [driveImages, setDriveImages] = useState<DriveImage[]>(machine.localImages || []);
  const [loadingImages, setLoadingImages] = useState(false);
  const [uploadingCat, setUploadingCat] = useState<'before' | 'after' | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [photoToDelete, setPhotoToDelete] = useState<DriveImage | null>(null);
  const [deletingPhoto, setDeletingPhoto] = useState(false);
  const [aiFillingSpecs, setAiFillingSpecs] = useState(false);
  const [aiGeneratingNote, setAiGeneratingNote] = useState(false);
  const [aiSummary, setAiSummary] = useState('');
  const [aiSources, setAiSources] = useState<CaptionSource[]>([]);
  const [aiFilledKeys, setAiFilledKeys] = useState<Set<string>>(new Set());
  const [aiPrevValues, setAiPrevValues] = useState<Record<string, string | number | boolean> | null>(
    null
  );

  const statusObj = statuses.find((s) => s.key === machine.status);
  const statusBadgeClass = getStatusBadgeClasses(statusObj?.color);

  // Sync localImages fallback whenever machine prop updates
  useEffect(() => {
    if (!accessToken) {
      setDriveImages(machine.localImages || []);
    }
  }, [machine.localImages, accessToken]);

  // Load images from Drive when opening the profile / gallery if signed in
  useEffect(() => {
    let cancelled = false;
    async function loadFromDrive() {
      if (!accessToken || (!machine.beforeFolderId && !machine.afterFolderId)) return;
      setLoadingImages(true);
      try {
        const imgs = await listMachineImages(
          accessToken,
          machine.beforeFolderId,
          machine.afterFolderId
        );
        if (!cancelled) {
          const merged = imgs.length > 0 ? imgs : machine.localImages || [];
          setDriveImages(merged);
        }
      } catch (err) {
        console.warn('Drive gallery load error:', err);
      } finally {
        if (!cancelled) setLoadingImages(false);
      }
    }
    loadFromDrive();
    return () => {
      cancelled = true;
    };
  }, [accessToken, machine.id, machine.beforeFolderId, machine.afterFolderId]);

  const handleUploadFiles = async (files: FileList | null, category: 'before' | 'after') => {
    if (!files || files.length === 0) return;
    setUploadingCat(category);
    try {
      const uploaded: DriveImage[] = [];
      let updatedFolders = {
        driveFolderId: machine.driveFolderId,
        beforeFolderId: machine.beforeFolderId,
        afterFolderId: machine.afterFolderId,
      };

      if (accessToken && rootFolderId) {
        if (!updatedFolders.beforeFolderId || !updatedFolders.afterFolderId) {
          const folders = await ensureMachineFolders(
            accessToken,
            rootFolderId,
            getMachineTitle(machine),
            machine.driveFolderId
          );
          updatedFolders = {
            driveFolderId: folders.folderId,
            beforeFolderId: folders.beforeFolderId,
            afterFolderId: folders.afterFolderId,
          };
        }
      }

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const { blob, dataUrl } = await compressImageFile(file);
        const cleanName = `${category}_${Date.now()}_${i + 1}.jpg`;

        if (accessToken && updatedFolders.beforeFolderId && updatedFolders.afterFolderId) {
          const targetFolder =
            category === 'before' ? updatedFolders.beforeFolderId : updatedFolders.afterFolderId;
          const driveImg = await uploadImageToDrive(accessToken, targetFolder, cleanName, blob, category);
          uploaded.push({ ...driveImg, localDataUrl: dataUrl });
        } else {
          uploaded.push({
            id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            name: cleanName,
            category,
            localDataUrl: dataUrl,
            createdTime: new Date().toISOString(),
          });
        }
      }

      const nextImages = [...uploaded, ...driveImages];
      setDriveImages(nextImages);

      const firstCover = machine.coverImageUrl || uploaded[0]?.thumbnailLink || uploaded[0]?.localDataUrl;
      const firstCoverId = machine.coverImageId || uploaded[0]?.id;

      onUpdateMachine({
        ...machine,
        ...updatedFolders,
        coverImageId: firstCoverId,
        coverImageUrl: firstCover,
        localImages: nextImages,
        updatedAt: new Date().toISOString(),
        history: [
          {
            id: `h_${Date.now()}`,
            action:
              lang === 'fa'
                ? `افزودن ${uploaded.length} تصویر (${category === 'before' ? 'قبل اورهال' : 'بعد اورهال'})`
                : `Uploaded ${uploaded.length} photo(s) (${category === 'before' ? 'Before' : 'After'} Overhaul)`,
            timestamp: new Date().toISOString(),
          },
          ...machine.history,
        ],
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploadingCat(null);
    }
  };

  const handleConfirmDeletePhoto = async () => {
    if (!photoToDelete) return;
    setDeletingPhoto(true);
    try {
      if (accessToken && !photoToDelete.id.startsWith('local_') && !photoToDelete.id.startsWith('seed-')) {
        await deleteDriveFile(accessToken, photoToDelete.id);
      }
      const nextImages = driveImages.filter((img) => img.id !== photoToDelete.id);
      setDriveImages(nextImages);

      const isRemovingCover = machine.coverImageId === photoToDelete.id;
      const replacementCover = isRemovingCover ? nextImages[0] : undefined;

      onUpdateMachine({
        ...machine,
        coverImageId: isRemovingCover ? replacementCover?.id : machine.coverImageId,
        coverImageUrl: isRemovingCover
          ? replacementCover?.thumbnailLink || replacementCover?.localDataUrl || undefined
          : machine.coverImageUrl,
        localImages: nextImages,
        updatedAt: new Date().toISOString(),
      });
      setPhotoToDelete(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingPhoto(false);
    }
  };

  const handleSetCover = (img: DriveImage) => {
    const coverUrl = img.thumbnailLink || img.localDataUrl || img.webContentLink;
    onUpdateMachine({
      ...machine,
      coverImageId: img.id,
      coverImageUrl: coverUrl,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim()) return;
    const newNote = {
      id: `note_${Date.now()}`,
      text: noteInput.trim(),
      createdAt: new Date().toISOString(),
    };
    onUpdateMachine({
      ...machine,
      notes: [newNote, ...(machine.notes || [])],
      history: [
        {
          id: `h_${Date.now()}`,
          action: lang === 'fa' ? 'ثبت یادداشت فنی جدید' : 'Added technical note',
          details: noteInput.trim(),
          timestamp: new Date().toISOString(),
        },
        ...(machine.history || []),
      ],
      updatedAt: new Date().toISOString(),
    });
    setNoteInput('');
  };

  const handleCreateFolderNow = async () => {
    if (!accessToken || !rootFolderId) return;
    try {
      const folders = await ensureMachineFolders(
        accessToken,
        rootFolderId,
        getMachineTitle(machine),
        machine.driveFolderId
      );
      onUpdateMachine({
        ...machine,
        driveFolderId: folders.folderId,
        beforeFolderId: folders.beforeFolderId,
        afterFolderId: folders.afterFolderId,
        values: { ...machine.values, driveFolderId: folders.folderId },
        updatedAt: new Date().toISOString(),
      });
      onToast(t.profile.driveFolderLinked);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Folder creation failed');
    }
  };

  const beforeImages = driveImages.filter((i) => i.category === 'before');
  const afterImages = driveImages.filter((i) => i.category === 'after');
  const sortedCols = [...columns].sort((a, b) => a.order - b.order);

  const currentPreviewImages =
    machine.previewImages && machine.previewImages.length > 0
      ? machine.previewImages
      : machine.coverImageUrl
        ? [machine.coverImageUrl]
        : [];

  const editableEmptyCols = sortedCols.filter((c) => {
    if (
      c.key === 'id' ||
      c.key === 'createdDate' ||
      c.key === 'driveFolderId' ||
      c.key === 'status' ||
      c.key === 'purchasePrice' ||
      c.key === 'salePrice'
    ) {
      return false;
    }
    const val = machine.values[c.key];
    return val === undefined || val === null || String(val).trim() === '';
  });

  const collectMachineImageSources = () => {
    const list: Array<{ id?: string; url?: string }> = [];
    if (machine.coverImageUrl) {
      list.push({ id: machine.coverImageId, url: machine.coverImageUrl });
    }
    (machine.previewImages || []).forEach((url, idx) => {
      list.push({ id: `preview_${idx}`, url });
    });
    driveImages.forEach((img) => {
      list.push({
        id: img.id,
        url: img.localDataUrl || img.thumbnailLink || img.webContentLink,
      });
    });
    return list;
  };

  const handleAiFillEmptySpecs = async () => {
    setAiFillingSpecs(true);
    try {
      const imgs = await prepareAiImagePayloads(
        collectMachineImageSources(),
        accessToken,
        3,
        1024
      );
      const res = await analyzeMachineSpecs({
        lang,
        currentValues: machine.values,
        columns: sortedCols,
        images: imgs,
      });

      const entries = Object.entries(res.suggestedValues);
      if (entries.length === 0) {
        setAiSummary(res.summary || t.form.aiNoEmptyFields);
        setAiSources(res.sources);
        onToast(res.summary || t.form.aiNoEmptyFields);
        return;
      }

      setAiPrevValues({ ...machine.values });
      const nextValues = { ...machine.values };
      const filled = new Set<string>();
      for (const [k, v] of entries) {
        const cur = nextValues[k];
        if (cur === undefined || cur === null || String(cur).trim() === '') {
          nextValues[k] = v;
          filled.add(k);
        }
      }

      const nowIso = new Date().toISOString();
      onUpdateMachine({
        ...machine,
        values: nextValues,
        updatedAt: nowIso,
        history: [
          {
            id: `h_${Date.now()}`,
            action:
              lang === 'fa'
                ? `تکمیل خودکار ${filled.size} مشخصه خالی با هوش مصنوعی`
                : `AI auto-filled ${filled.size} empty spec field(s)`,
            timestamp: nowIso,
          },
          ...(machine.history || []),
        ],
      });

      setAiFilledKeys(filled);
      setAiSummary(res.summary);
      setAiSources(res.sources);
      onToast(t.profile.aiSpecFilledToast.replace('{count}', String(filled.size)));
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'AI analysis failed');
    } finally {
      setAiFillingSpecs(false);
    }
  };

  const handleUndoAiSpecs = () => {
    if (!aiPrevValues) return;
    onUpdateMachine({
      ...machine,
      values: aiPrevValues,
      updatedAt: new Date().toISOString(),
    });
    setAiPrevValues(null);
    setAiFilledKeys(new Set());
    setAiSummary('');
    setAiSources([]);
  };

  const handleAiGenerateNote = async () => {
    setAiGeneratingNote(true);
    try {
      const imgs = await prepareAiImagePayloads(
        collectMachineImageSources(),
        accessToken,
        2,
        1024
      );
      const res = await generateInspectionNote({
        lang,
        currentValues: machine.values,
        notes: (machine.notes || []).map((n) => n.text),
        images: imgs,
      });
      if (res.note) {
        setNoteInput(res.note);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to draft inspection note');
    } finally {
      setAiGeneratingNote(false);
    }
  };

  const handleSaveDirectoryPath = (path: string) => {
    onUpdateMachine({
      ...machine,
      photoDirectoryPath: path || undefined,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleApplyDirectoryPreviews = (urls: string[]) => {
    const merged = Array.from(new Set([...currentPreviewImages, ...urls]));
    const nowIso = new Date().toISOString();
    onUpdateMachine({
      ...machine,
      previewImages: merged,
      coverImageUrl: merged[0] || machine.coverImageUrl,
      updatedAt: nowIso,
      history: [
        {
          id: `h_${Date.now()}`,
          action:
            lang === 'fa'
              ? `افزودن ${urls.length} تصویر پیش‌نمایش کارت از پوشه`
              : `Added ${urls.length} card preview photo(s) from directory`,
          timestamp: nowIso,
        },
        ...(machine.history || []),
      ],
    });
  };

  const handleRemovePreviewImage = (idx: number) => {
    const next = currentPreviewImages.filter((_, i) => i !== idx);
    onUpdateMachine({
      ...machine,
      previewImages: next,
      coverImageUrl: next[0] || undefined,
      updatedAt: new Date().toISOString(),
    });
  };

  const renderGallerySection = (cat: 'before' | 'after', items: DriveImage[], title: string) => (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-slate-900 dark:text-white">
          {title} <span className="text-xs font-normal text-slate-400 tabular-nums">({items.length})</span>
        </h4>
        <div className="flex items-center gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold cursor-pointer transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploadingCat === cat ? t.gallery.uploading : t.gallery.uploadPhotos}</span>
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              disabled={uploadingCat !== null}
              onChange={(e) => {
                handleUploadFiles(e.target.files, cat);
                e.target.value = '';
              }}
            />
          </label>
          <label className="sm:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
            <Camera className="w-3.5 h-3.5" />
            <span>{t.gallery.cameraCapture}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              disabled={uploadingCat !== null}
              onChange={(e) => {
                handleUploadFiles(e.target.files, cat);
                e.target.value = '';
              }}
            />
          </label>
        </div>
      </div>

      {/* Dropzone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleUploadFiles(e.dataTransfer.files, cat);
        }}
        className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950/50 text-center text-xs text-slate-500 dark:text-slate-400"
      >
        {t.gallery.dropHint}
      </div>

      {items.length === 0 ? (
        <p className="text-xs text-slate-400 py-3">{t.gallery.noPhotos}</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {items.map((img) => {
            const src = img.thumbnailLink || img.localDataUrl || img.webContentLink || '';
            const isCover = machine.coverImageId === img.id || machine.coverImageUrl === src;
            const globalIndex = driveImages.findIndex((d) => d.id === img.id);

            return (
              <div
                key={img.id}
                className="group relative aspect-[4/3] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800"
              >
                {src ? (
                  <img
                    src={src}
                    alt={img.name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    onClick={() => {
                      setZoom(1);
                      setLightboxIdx(globalIndex);
                    }}
                    className="w-full h-full object-cover cursor-pointer"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-400">
                    <Wrench className="w-6 h-6" />
                  </div>
                )}

                <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => handleSetCover(img)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold transition-colors ${
                      isCover
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-black/60 text-white hover:bg-black/80'
                    }`}
                  >
                    <Star className="w-3 h-3" />
                    <span>{isCover ? t.gallery.isCover : t.gallery.setCover}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPhotoToDelete(img)}
                    className="p-1.5 rounded bg-black/60 hover:bg-rose-600 text-white transition-colors"
                    title={t.gallery.deletePhoto}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/60 backdrop-blur-sm">
      <div className="w-full max-w-3xl h-full bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Top Drawer Bar */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 no-print">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                {getMachineTitle(machine)}
              </h2>
              <span className="text-xs font-mono text-slate-400 tabular-nums">{machine.id}</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {String(machine.values.machineType || '')} · {String(machine.values.location || '—')}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onShare(machine, driveImages)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.machines.share}</span>
            </button>
            <button
              type="button"
              onClick={() => onEdit(machine)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              title={t.machines.edit}
            >
              <Edit3 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              title={t.profile.printSpec}
            >
              <Printer className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(machine.id)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              title={t.machines.delete}
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              title={t.common.close}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Hero Photo & Primary Status Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-stretch">
            <div className="sm:col-span-3 aspect-[4/3] sm:aspect-auto sm:h-52 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-800">
              {machine.coverImageUrl ? (
                <img
                  src={machine.coverImageUrl}
                  alt={getMachineTitle(machine)}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                  <Wrench className="w-8 h-8" />
                  <span className="text-xs">{t.machines.noPhoto}</span>
                </div>
              )}
            </div>

            <div className="sm:col-span-2 p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                    {lang === 'fa' ? 'وضعیت دستگاه' : 'Status'}
                  </span>
                  <select
                    value={machine.status}
                    onChange={(e) =>
                      onUpdateMachine({
                        ...machine,
                        status: e.target.value,
                        values: { ...machine.values, status: e.target.value },
                        updatedAt: new Date().toISOString(),
                        history: [
                          {
                            id: `h_${Date.now()}`,
                            action: `${lang === 'fa' ? 'تغییر وضعیت به' : 'Status changed to'} ${e.target.value}`,
                            timestamp: new Date().toISOString(),
                          },
                          ...(machine.history || []),
                        ],
                      })
                    }
                    className={`w-full px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${statusBadgeClass}`}
                  >
                    {statuses.map((s) => (
                      <option key={s.key} value={s.key} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                        {lang === 'fa' ? s.labelFa : s.labelEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                    {lang === 'fa' ? 'قیمت فروش' : 'Sale Price'}
                  </span>
                  <span className="text-lg font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrency(machine.values.salePrice, currency, lang, t.machines.noPrice)}
                  </span>
                </div>
              </div>

              {machine.photoDirectoryPath && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block mb-0.5">
                    {t.gallery.directoryPathLabel}
                  </span>
                  <p
                    dir="ltr"
                    className="text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate"
                    title={machine.photoDirectoryPath}
                  >
                    {machine.photoDirectoryPath}
                  </p>
                </div>
              )}

              {accessToken && rootFolderId && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  {machine.driveFolderId ? (
                    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t.profile.driveFolderLinked}</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleCreateFolderNow}
                      className="inline-flex items-center gap-1.5 text-xs text-accent-600 hover:underline font-semibold"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>{t.profile.createDriveFolder}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Sub-Tabs */}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 w-fit no-print">
            {(
              [
                { id: 'specs', label: t.profile.tabSpecs },
                { id: 'gallery', label: `${t.profile.tabGallery} (${driveImages.length})` },
                { id: 'history', label: t.profile.tabHistory },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          {activeTab === 'specs' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-accent-200 dark:border-accent-900/50 bg-accent-50/40 dark:bg-accent-950/20 flex flex-wrap items-center justify-between gap-2 no-print">
                <div className="flex items-center gap-2 text-xs">
                  <Sparkles className="w-4 h-4 text-accent-600 shrink-0" />
                  <span className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                    {editableEmptyCols.length > 0
                      ? t.profile.aiEmptyCountBadge.replace('{count}', String(editableEmptyCols.length))
                      : t.form.aiNoEmptyFields}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {aiPrevValues && (
                    <button
                      type="button"
                      onClick={handleUndoAiSpecs}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{t.profile.aiUndoBtn}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={aiFillingSpecs || editableEmptyCols.length === 0}
                    onClick={handleAiFillEmptySpecs}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {aiFillingSpecs ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{aiFillingSpecs ? t.profile.aiFillingEmpty : t.profile.aiFillEmptyBtn}</span>
                  </button>
                </div>
              </div>

              {aiSummary && (
                <div className="p-3 rounded-xl border border-accent-200 dark:border-accent-900/60 bg-white dark:bg-slate-900/70 space-y-1.5">
                  <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                    {aiSummary}
                  </p>
                  {aiSources.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {aiSources.map((src, idx) => (
                        <a
                          key={`${src.url}-${idx}`}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-accent-700 dark:text-accent-300 hover:underline max-w-[240px] truncate"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {sortedCols
                  .filter((c) => c.key !== 'driveFolderId')
                  .map((col) => {
                    const val = col.key === 'id' ? machine.id : machine.values[col.key];
                    let display = String(val ?? '—');
                    if (col.key === 'salePrice' || col.key === 'purchasePrice') {
                      display = formatCurrency(val, currency, lang, '—');
                    } else if (typeof val === 'boolean') {
                      display = val ? t.form.yes : t.form.no;
                    } else if (val === '' || val === undefined || val === null) {
                      display = '—';
                    }

                    const isAiJustFilled = aiFilledKeys.has(col.key);

                    return (
                      <div
                        key={col.id}
                        className={`p-3.5 rounded-xl border bg-white dark:bg-slate-900/50 ${
                          isAiJustFilled
                            ? 'border-accent-400 dark:border-accent-600'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block">
                            {lang === 'fa' ? col.labelFa : col.labelEn}
                          </span>
                          {isAiJustFilled && (
                            <span className="px-1.5 py-0.5 rounded bg-accent-100 dark:bg-accent-900/50 text-accent-800 dark:text-accent-200 text-[10px] font-semibold">
                              {t.form.aiFilledBadge}
                            </span>
                          )}
                        </div>
                        {col.type === 'link' && display !== '—' ? (
                          <a
                            href={display}
                            target="_blank"
                            rel="noreferrer"
                            className="text-sm font-semibold text-accent-600 hover:underline mt-0.5 block truncate"
                          >
                            {display}
                          </a>
                        ) : (
                          <span className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 block tabular-nums">
                            {display}
                          </span>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {activeTab === 'gallery' && (
            <div className="space-y-6">
              <DirectoryGalleryBrowser
                machineId={machine.id}
                directoryPath={machine.photoDirectoryPath || ''}
                currentPreviewImages={currentPreviewImages}
                accessToken={accessToken}
                lang={lang}
                onSaveDirectoryPath={handleSaveDirectoryPath}
                onApplyPreviewImages={handleApplyDirectoryPreviews}
                onRemovePreviewImage={handleRemovePreviewImage}
                onToast={onToast}
              />

              <div className="border-t border-slate-200 dark:border-slate-800 pt-5 space-y-6">
                {!accessToken && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-200">
                    {t.gallery.driveHint}
                  </div>
                )}

                {loadingImages ? (
                  <div className="text-xs text-slate-500 py-4">{t.gallery.loadingDrive}</div>
                ) : (
                  <>
                    {renderGallerySection('after', afterImages, t.gallery.afterOverhaul)}
                    <div className="border-t border-slate-200 dark:border-slate-800 pt-5">
                      {renderGallerySection('before', beforeImages, t.gallery.beforeOverhaul)}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {activeTab === 'history' && (
            <div className="space-y-6">
              <div className="space-y-2">
                <form onSubmit={handleAddNote} className="flex gap-2">
                  <input
                    type="text"
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder={t.profile.addNotePlaceholder}
                    className="flex-1 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t.profile.addNote}</span>
                  </button>
                </form>
                <button
                  type="button"
                  disabled={aiGeneratingNote}
                  onClick={handleAiGenerateNote}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-accent-200 dark:border-accent-800 bg-accent-50/50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-300 text-xs font-semibold hover:bg-accent-100/70 dark:hover:bg-accent-950/60 disabled:opacity-50"
                >
                  {aiGeneratingNote ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {aiGeneratingNote ? t.profile.aiInspectionNoteBusy : t.profile.aiInspectionNoteBtn}
                  </span>
                </button>
              </div>

              <div className="space-y-2.5">
                {(machine.notes || []).length === 0 ? (
                  <p className="text-xs text-slate-400">{t.profile.noNotes}</p>
                ) : (
                  machine.notes.map((n) => (
                    <div
                      key={n.id}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-1"
                    >
                      <p className="text-sm text-slate-800 dark:text-slate-100">{n.text}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {formatDateTime(n.createdAt, lang)}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <h4 className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  {t.profile.historyLog}
                </h4>
                {(machine.history || []).length === 0 ? (
                  <p className="text-xs text-slate-400">{t.profile.noHistory}</p>
                ) : (
                  <div className="space-y-2">
                    {machine.history.map((h) => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between gap-3 text-xs py-1.5 border-b border-slate-100 dark:border-slate-800/70"
                      >
                        <span className="text-slate-700 dark:text-slate-300">{h.action}</span>
                        <span className="text-slate-400 tabular-nums shrink-0">
                          {formatDateTime(h.timestamp, lang)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Viewer */}
      {lightboxIdx !== null && driveImages[lightboxIdx] && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-between p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div className="w-full flex items-center justify-between text-white" onClick={(e) => e.stopPropagation()}>
            <span className="text-xs font-medium truncate">{driveImages[lightboxIdx].name}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, z - 0.5))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.5, z + 0.5))}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                className="p-2 rounded-lg bg-white/10 hover:bg-white/20"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 w-full flex items-center justify-center overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={
                driveImages[lightboxIdx].thumbnailLink ||
                driveImages[lightboxIdx].localDataUrl ||
                driveImages[lightboxIdx].webContentLink ||
                ''
              }
              alt={driveImages[lightboxIdx].name}
              referrerPolicy="no-referrer"
              style={{ transform: `scale(${zoom})` }}
              className="max-h-[80vh] max-w-full object-contain transition-transform duration-150"
            />
          </div>

          <div className="flex items-center gap-4 text-white" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setLightboxIdx((i) =>
                  i === null ? 0 : (i - 1 + driveImages.length) % driveImages.length
                )
              }
              className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <span className="text-xs tabular-nums">
              {lightboxIdx + 1} / {driveImages.length}
            </span>
            <button
              type="button"
              onClick={() =>
                setLightboxIdx((i) => (i === null ? 0 : (i + 1) % driveImages.length))
              }
              className="p-2.5 rounded-full bg-white/10 hover:bg-white/20"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}

      {/* Explicit Delete Photo Confirmation */}
      <ConfirmDialog
        open={Boolean(photoToDelete)}
        title={t.gallery.deletePhoto}
        description={t.gallery.confirmDeletePhoto.replace('{name}', photoToDelete?.name || '')}
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        destructive
        loading={deletingPhoto}
        onConfirm={handleConfirmDeletePhoto}
        onCancel={() => setPhotoToDelete(null)}
      />
    </div>
  );
};
