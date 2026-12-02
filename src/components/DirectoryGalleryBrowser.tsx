import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Folder,
  FolderOpen,
  FileText,
  ChevronRight,
  ChevronLeft,
  Check,
  Eye,
  X,
  ZoomIn,
  ZoomOut,
  HardDrive,
  Layers,
  Trash2,
} from 'lucide-react';
import type { DirectoryFileItem, DirectoryFolderNode, Language } from '../types';
import { getT } from '../i18n/translations';
import {
  buildTreeFromDirectoryHandle,
  buildTreeFromFileList,
  collectAllFilesRecursive,
  getMachineDirHandle,
  preparePreviewUrlsFromDirectoryItems,
  saveMachineDirHandle,
} from '../utils/directoryBrowser';
import { browseDriveDirectoryFolder, extractDriveFolderId } from '../services/googleDrive';

interface DirectoryGalleryBrowserProps {
  machineId: string;
  directoryPath: string;
  currentPreviewImages: string[];
  accessToken: string | null;
  lang: Language;
  onSaveDirectoryPath: (path: string) => void;
  onApplyPreviewImages: (urls: string[]) => void;
  onRemovePreviewImage: (idx: number) => void;
  onToast: (msg: string) => void;
}

export const DirectoryGalleryBrowser: React.FC<DirectoryGalleryBrowserProps> = ({
  machineId,
  directoryPath,
  currentPreviewImages,
  accessToken,
  lang,
  onSaveDirectoryPath,
  onApplyPreviewImages,
  onRemovePreviewImage,
  onToast,
}) => {
  const t = getT(lang);
  const rtl = lang === 'fa';
  const fallbackInputRef = useRef<HTMLInputElement | null>(null);

  const [pathInput, setPathInput] = useState(directoryPath);
  const [rootNode, setRootNode] = useState<DirectoryFolderNode | null>(null);
  const [breadcrumbStack, setBreadcrumbStack] = useState<DirectoryFolderNode[]>([]);
  const [recursiveMode, setRecursiveMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedItemsMap, setSelectedItemsMap] = useState<Map<string, DirectoryFileItem>>(new Map());
  const [loading, setLoading] = useState(false);
  const [savingPreviews, setSavingPreviews] = useState(false);
  const [lightboxItem, setLightboxItem] = useState<DirectoryFileItem | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setPathInput(directoryPath);
  }, [directoryPath]);

  // Attempt to restore a previously granted local directory handle for this machine
  useEffect(() => {
    let active = true;
    getMachineDirHandle(machineId).then(async (handle) => {
      if (!handle || !active) return;
      try {
        const perm = await (
          handle as FileSystemDirectoryHandle & {
            queryPermission: (opts: { mode: string }) => Promise<string>;
          }
        ).queryPermission({ mode: 'read' });
        if (perm === 'granted') {
          const tree = await buildTreeFromDirectoryHandle(handle);
          if (active) {
            setRootNode(tree);
            setBreadcrumbStack([tree]);
          }
        }
      } catch {
        // Ignore silent handle restore failures
      }
    });
    return () => {
      active = false;
    };
  }, [machineId]);

  const currentFolder = breadcrumbStack[breadcrumbStack.length - 1] || rootNode;

  const displayedFiles = useMemo(() => {
    if (!currentFolder) return [];
    if (recursiveMode) {
      return collectAllFilesRecursive(currentFolder);
    }
    return currentFolder.files;
  }, [currentFolder, recursiveMode]);

  const handleBrowseLocalFolder = async () => {
    const picker = (
      window as Window & {
        showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;

    if (picker) {
      try {
        setLoading(true);
        const handle = await picker({ mode: 'read' });
        await saveMachineDirHandle(machineId, handle);
        const tree = await buildTreeFromDirectoryHandle(handle);
        setRootNode(tree);
        setBreadcrumbStack([tree]);
        setSelectedIds(new Set());
        setSelectedItemsMap(new Map());
        const nextPath = pathInput.trim() || handle.name;
        setPathInput(nextPath);
        onSaveDirectoryPath(nextPath);
        setLoading(false);
        return;
      } catch (err) {
        setLoading(false);
        if (err instanceof Error && err.name === 'AbortError') return;
        // Fall back to webkitdirectory when blocked in cross-origin iframe
      }
    }

    fallbackInputRef.current?.click();
  };

  const handleFallbackDirectoryChange = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLoading(true);
    const tree = buildTreeFromFileList(files);
    if (tree) {
      setRootNode(tree);
      setBreadcrumbStack([tree]);
      setSelectedIds(new Set());
      setSelectedItemsMap(new Map());
      const nextPath = pathInput.trim() || tree.name;
      setPathInput(nextPath);
      onSaveDirectoryPath(nextPath);
    }
    setLoading(false);
  };

  const handleOpenDriveFolder = async (folderIdOverride?: string, targetNode?: DirectoryFolderNode) => {
    const folderId = folderIdOverride || extractDriveFolderId(pathInput);
    if (!folderId) {
      onToast(
        lang === 'fa'
          ? 'لطفاً لینک یا شناسه معتبر پوشه Google Drive وارد کنید.'
          : 'Please enter a valid Google Drive folder URL or ID.'
      );
      return;
    }
    if (!accessToken) {
      onToast(t.auth.sessionExpired);
      return;
    }

    setLoading(true);
    try {
      const res = await browseDriveDirectoryFolder(
        accessToken,
        folderId,
        targetNode ? breadcrumbStack[breadcrumbStack.length - 1]?.path || '' : ''
      );
      const node: DirectoryFolderNode = {
        id: res.id,
        name: res.name,
        path: res.path,
        loaded: true,
        subfolders: res.subfolders.map((sf) => ({
          id: sf.id,
          name: sf.name,
          path: sf.path,
          subfolders: [],
          files: [],
          loaded: false,
        })),
        files: res.files,
      };

      if (targetNode) {
        setBreadcrumbStack((prev) => [...prev, node]);
      } else {
        setRootNode(node);
        setBreadcrumbStack([node]);
        onSaveDirectoryPath(pathInput.trim() || folderId);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load Drive folder');
    } finally {
      setLoading(false);
    }
  };

  const handleEnterSubfolder = async (sub: DirectoryFolderNode) => {
    if (!sub.loaded && accessToken) {
      await handleOpenDriveFolder(sub.id, sub);
      return;
    }
    setBreadcrumbStack((prev) => [...prev, sub]);
  };

  const toggleSelectFile = (item: DirectoryFileItem) => {
    if (!item.isImage) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    setSelectedItemsMap((prev) => {
      const next = new Map(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.set(item.id, item);
      return next;
    });
  };

  const handleSelectAllInFolder = () => {
    const imgs = displayedFiles.filter((f) => f.isImage);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      imgs.forEach((f) => next.add(f.id));
      return next;
    });
    setSelectedItemsMap((prev) => {
      const next = new Map(prev);
      imgs.forEach((f) => next.set(f.id, f));
      return next;
    });
  };

  const handleApplySelectedAsPreviews = async () => {
    const items = Array.from(selectedItemsMap.values());
    if (items.length === 0) return;
    setSavingPreviews(true);
    try {
      const compressedUrls = await preparePreviewUrlsFromDirectoryItems(items);
      if (compressedUrls.length > 0) {
        onApplyPreviewImages(compressedUrls);
        setSelectedIds(new Set());
        setSelectedItemsMap(new Map());
        onToast(t.gallery.previewUpdatedToast);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to prepare preview photos');
    } finally {
      setSavingPreviews(false);
    }
  };

  const isDriveUrl = Boolean(extractDriveFolderId(pathInput));
  const imageFilesList = displayedFiles.filter((f) => f.isImage);

  return (
    <div className="space-y-4">
      {/* Directory Address / Path Input */}
      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
            <HardDrive className="w-4 h-4 text-accent-600" />
            <span>{t.gallery.directoryPathLabel}</span>
          </label>
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            dir="ltr"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder={t.gallery.directoryPathPlaceholder}
            className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
          />

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onSaveDirectoryPath(pathInput.trim());
                if (isDriveUrl) {
                  handleOpenDriveFolder();
                } else {
                  onToast(t.settings.settingsSaved);
                }
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
            >
              {isDriveUrl ? t.gallery.loadDriveFolder : t.gallery.savePath}
            </button>

            <button
              type="button"
              onClick={handleBrowseLocalFolder}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold whitespace-nowrap"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{t.gallery.browseLocalFolder}</span>
            </button>
          </div>
        </div>

        {/* Hidden webkitdirectory input fallback (works seamlessly inside iframes too) */}
        <input
          ref={fallbackInputRef}
          type="file"
          multiple
          className="hidden"
          webkitdirectory=""
          onChange={(e) => {
            handleFallbackDirectoryChange(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      {/* Active Card Preview Photos Strip */}
      {currentPreviewImages.length > 0 && (
        <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              {t.gallery.currentCardPreviews.replace('{count}', String(currentPreviewImages.length))}
            </h4>
          </div>
          <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
            {currentPreviewImages.map((src, idx) => (
              <div
                key={`${idx}-${src.slice(0, 24)}`}
                className="relative w-20 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 group"
              >
                <img
                  src={src}
                  alt={`Preview ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => onRemovePreviewImage(idx)}
                  title={t.gallery.removePreview}
                  className="absolute top-1 end-1 p-1 rounded bg-black/70 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
                <span className="absolute bottom-1 start-1 px-1.5 py-0.5 rounded bg-black/70 text-[10px] text-white tabular-nums">
                  {idx + 1}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Directory Explorer View */}
      {loading ? (
        <div className="p-8 rounded-xl border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
          {t.common.loading}
        </div>
      ) : !currentFolder ? (
        <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
          {t.gallery.noFolderLoaded}
        </div>
      ) : (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          {/* Explorer Toolbar & Breadcrumbs */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {breadcrumbStack.map((node, idx) => (
                <React.Fragment key={node.id}>
                  {idx > 0 &&
                    (rtl ? (
                      <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    ))}
                  <button
                    type="button"
                    onClick={() => setBreadcrumbStack(breadcrumbStack.slice(0, idx + 1))}
                    className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                      idx === breadcrumbStack.length - 1
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {idx === 0 ? node.name || t.gallery.rootFolder : node.name}
                  </button>
                </React.Fragment>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setRecursiveMode((r) => !r)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>
                  {recursiveMode ? t.gallery.showFolderByFolder : t.gallery.showAllRecursive}
                </span>
              </button>

              {imageFilesList.length > 0 && (
                <button
                  type="button"
                  onClick={handleSelectAllInFolder}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t.gallery.selectAllImages}
                </button>
              )}
            </div>
          </div>

          {/* Subfolders Grid */}
          {!recursiveMode && currentFolder.subfolders.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              {currentFolder.subfolders.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => handleEnterSubfolder(sub)}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 hover:border-accent-500 flex items-center gap-2.5 text-start transition-colors"
                >
                  <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      {sub.name}
                    </p>
                    {sub.loaded && (
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {t.gallery.filesCount.replace('{count}', String(sub.files.length))}
                      </p>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Files & Images Grid */}
          {displayedFiles.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">{t.gallery.noPhotos}</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {displayedFiles.map((item) => {
                const isSelected = selectedIds.has(item.id);
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl overflow-hidden border transition-colors flex flex-col ${
                      isSelected
                        ? 'border-accent-500 ring-2 ring-accent-500/30'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="relative aspect-[4/3] bg-slate-100 dark:bg-slate-800">
                      {item.isImage && item.previewUrl ? (
                        <img
                          src={item.previewUrl}
                          alt={item.name}
                          referrerPolicy="no-referrer"
                          loading="lazy"
                          onClick={() => {
                            setZoom(1);
                            setLightboxItem(item);
                          }}
                          className="w-full h-full object-cover cursor-pointer"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 p-3 text-slate-400">
                          <FileText className="w-7 h-7" />
                          <span className="text-[11px] text-center truncate max-w-full">
                            {item.name}
                          </span>
                        </div>
                      )}

                      {item.isImage && (
                        <>
                          <button
                            type="button"
                            onClick={() => toggleSelectFile(item)}
                            className={`absolute top-2 start-2 w-6 h-6 rounded-md border flex items-center justify-center transition-colors ${
                              isSelected
                                ? 'bg-accent-600 border-accent-600 text-white'
                                : 'bg-white/90 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700 text-transparent hover:border-accent-500'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setZoom(1);
                              setLightboxItem(item);
                            }}
                            className="absolute top-2 end-2 p-1.5 rounded-md bg-black/55 hover:bg-black/80 text-white"
                            title={item.name}
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>

                    <div className="px-2.5 py-2 bg-white dark:bg-slate-900 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                        {item.name}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Selection Action Bar */}
          {selectedIds.size > 0 && (
            <div className="sticky bottom-0 p-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 flex flex-wrap items-center justify-between gap-3 shadow-lg">
              <span className="text-xs font-bold tabular-nums">
                {t.gallery.selectedPreviewCount.replace('{count}', String(selectedIds.size))}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds(new Set());
                    setSelectedItemsMap(new Map());
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/10 dark:bg-slate-900/10 text-xs font-semibold"
                >
                  {t.gallery.clearSelection}
                </button>
                <button
                  type="button"
                  disabled={savingPreviews}
                  onClick={handleApplySelectedAsPreviews}
                  className="px-4 py-1.5 rounded-lg bg-accent-500 hover:bg-accent-600 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {savingPreviews ? '...' : t.gallery.applyPreviewPhotos}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* File Preview Lightbox */}
      {lightboxItem && lightboxItem.previewUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-between p-4"
          onClick={() => setLightboxItem(null)}
        >
          <div
            className="w-full flex items-center justify-between text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">{lightboxItem.name}</p>
              <p className="text-[11px] text-slate-400 truncate">{lightboxItem.path}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggleSelectFile(lightboxItem)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  selectedIds.has(lightboxItem.id)
                    ? 'bg-accent-600 text-white'
                    : 'bg-white/10 hover:bg-white/20 text-white'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>{t.gallery.applyPreviewPhotos}</span>
              </button>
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
                onClick={() => setLightboxItem(null)}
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
              src={lightboxItem.previewUrl}
              alt={lightboxItem.name}
              referrerPolicy="no-referrer"
              style={{ transform: `scale(${zoom})` }}
              className="max-h-[82vh] max-w-full object-contain transition-transform duration-150"
            />
          </div>
        </div>
      )}
    </div>
  );
};
