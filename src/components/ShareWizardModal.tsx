import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  X,
  Copy,
  Check,
  Download,
  Printer,
  Share2,
  Link as LinkIcon,
  Mail,
  MessageCircle,
  Send,
  Globe,
  Loader2,
  RotateCcw,
  ExternalLink,
  Archive,
  Images,
  Sparkles,
} from 'lucide-react';
import type {
  AppSettings,
  ColumnDef,
  DriveImage,
  Language,
  MachineRecord,
  StatusDef,
} from '../types';
import { getT } from '../i18n/translations';
import { formatCurrency, getMachineTitle, getStatusLabel } from '../utils/formatters';
import {
  blobToShareableFile,
  generateBrochureCollage,
  imageUrlToBlobViaCanvas,
  prepareAiImagePayloads,
} from '../utils/imageTools';
import { listMachineImages, setFilesPublicReadable } from '../services/googleDrive';
import { generateMachineCaption, type CaptionSource } from '../services/captionApi';
import { ConfirmDialog } from './ConfirmDialog';

interface ShareWizardModalProps {
  machine: MachineRecord;
  images: DriveImage[];
  columns: ColumnDef[];
  statuses: StatusDef[];
  settings: AppSettings;
  lang: Language;
  accessToken: string | null;
  onClose: () => void;
  onSaveTemplate: (template: string) => void;
  onToast: (msg: string) => void;
}

type OutputFormat = 'text' | 'collage' | 'pdf' | 'drive_link';

function toBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function fileToBase64Lines(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const b64 = btoa(binary);
  return b64.replace(/.{1,76}/g, '$&\r\n');
}

export const ShareWizardModal: React.FC<ShareWizardModalProps> = ({
  machine,
  images,
  columns,
  statuses,
  settings,
  lang,
  accessToken,
  onClose,
  onSaveTemplate,
  onToast,
}) => {
  const t = getT(lang);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [remoteDriveImages, setRemoteDriveImages] = useState<DriveImage[]>([]);

  // Load Drive images automatically if user opens Share directly from machine card
  useEffect(() => {
    let cancelled = false;
    async function loadDrivePhotos() {
      if (!accessToken || (!machine.beforeFolderId && !machine.afterFolderId)) return;
      if (images.some((img) => !img.id.startsWith('local_') && !img.id.startsWith('seed-'))) return;
      try {
        const fetched = await listMachineImages(
          accessToken,
          machine.beforeFolderId,
          machine.afterFolderId
        );
        if (!cancelled && fetched.length > 0) {
          setRemoteDriveImages(fetched);
        }
      } catch {
        // Keep local/preview photos gracefully
      }
    }
    loadDrivePhotos();
    return () => {
      cancelled = true;
    };
  }, [accessToken, machine.beforeFolderId, machine.afterFolderId, images]);

  const shareableCols = useMemo(
    () =>
      [...columns]
        .filter((c) => c.key !== 'id' && c.key !== 'driveFolderId' && c.key !== 'purchasePrice')
        .sort((a, b) => a.order - b.order),
    [columns]
  );

  const [selectedSpecKeys, setSelectedSpecKeys] = useState<Set<string>>(
    () => new Set(shareableCols.filter((c) => c.isKeySpec).map((c) => c.key))
  );
  const [hidePrice, setHidePrice] = useState(false);

  const allPhotos = useMemo<DriveImage[]>(() => {
    const result: DriveImage[] = [];
    const seenUrls = new Set<string>();

    const addUnique = (img: DriveImage) => {
      const key = img.localDataUrl || img.thumbnailLink || img.webContentLink || img.id;
      if (key && seenUrls.has(key)) return;
      if (key) seenUrls.add(key);
      result.push(img);
    };

    images.forEach(addUnique);
    remoteDriveImages.forEach(addUnique);

    if (machine.previewImages && machine.previewImages.length > 0) {
      machine.previewImages.forEach((url, idx) => {
        addUnique({
          id: `preview_${idx}`,
          name: `preview_${idx + 1}.jpg`,
          category: 'after',
          localDataUrl: url,
        });
      });
    }

    if (machine.coverImageUrl) {
      addUnique({
        id: machine.coverImageId || 'cover',
        name: 'cover.jpg',
        category: 'after',
        localDataUrl: machine.coverImageUrl,
      });
    }

    return result;
  }, [images, remoteDriveImages, machine.previewImages, machine.coverImageUrl, machine.coverImageId]);

  const [photoFilter, setPhotoFilter] = useState<'all' | 'before' | 'after'>('all');
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<Set<string>>(
    () => new Set(allPhotos.slice(0, 12).map((p) => p.id))
  );
  const userTouchedPhotoSelection = useRef(false);

  // Sync new Drive photos into default selection if user has not manually modified selection yet
  useEffect(() => {
    if (userTouchedPhotoSelection.current) return;
    setSelectedPhotoIds(new Set(allPhotos.slice(0, 12).map((p) => p.id)));
  }, [allPhotos]);

  const [outputFormat, setOutputFormat] = useState<OutputFormat>('text');
  const [template, setTemplate] = useState(settings.shareTemplates[lang]);
  const [showTemplateEditor, setShowTemplateEditor] = useState(false);
  const [customCaption, setCustomCaption] = useState<string | null>(null);
  const [captionSources, setCaptionSources] = useState<CaptionSource[]>([]);
  const [generatingCaption, setGeneratingCaption] = useState(false);
  const [captionError, setCaptionError] = useState('');
  const [collageBlob, setCollageBlob] = useState<Blob | null>(null);
  const [collageUrl, setCollageUrl] = useState<string>('');
  const [publicLinks, setPublicLinks] = useState<string[]>([]);
  const [confirmPublicOpen, setConfirmPublicOpen] = useState(false);
  const [makingPublic, setMakingPublic] = useState(false);
  const [generatingCollage, setGeneratingCollage] = useState(false);
  const [preparedFiles, setPreparedFiles] = useState<File[]>([]);
  const [preparingFiles, setPreparingFiles] = useState(false);
  const [copied, setCopied] = useState(false);
  const [emailRecipient, setEmailRecipient] = useState('');
  const [emailSubject, setEmailSubject] = useState(() => getMachineTitle(machine));
  const [showEmailPanel, setShowEmailPanel] = useState(false);

  const filteredPhotos = useMemo(() => {
    if (photoFilter === 'all') return allPhotos;
    return allPhotos.filter((p) => p.category === photoFilter);
  }, [allPhotos, photoFilter]);

  const chosenPhotos = useMemo(
    () => allPhotos.filter((p) => selectedPhotoIds.has(p.id)),
    [allPhotos, selectedPhotoIds]
  );

  const selectedSpecItems = useMemo(() => {
    const items: Array<{ label: string; value: string }> = [];
    shareableCols.forEach((col) => {
      if (!selectedSpecKeys.has(col.key)) return;
      if (hidePrice && col.key === 'salePrice') return;
      const label = lang === 'fa' ? col.labelFa : col.labelEn;
      let val =
        col.key === 'status' ? getStatusLabel(machine.status, statuses, lang) : machine.values[col.key];
      if (col.key === 'salePrice') {
        val = formatCurrency(val, settings.currency, lang, t.machines.noPrice);
      }
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        items.push({ label, value: String(val) });
      }
    });
    return items;
  }, [shareableCols, selectedSpecKeys, hidePrice, machine, statuses, lang, settings.currency, t.machines.noPrice]);

  const specLines = useMemo(
    () => selectedSpecItems.map((item) => `• ${item.label}: ${item.value}`),
    [selectedSpecItems]
  );

  const templateMessageBase = useMemo(() => {
    return template
      .replace('{brand}', String(machine.values.brand || ''))
      .replace('{model}', String(machine.values.model || ''))
      .replace('{specs}', specLines.join('\n'))
      .replace('{phone}', settings.companyPhone || '')
      .replace('{company}', settings.companyName || '')
      .replace('{address}', settings.companyAddress || '');
  }, [template, machine, specLines, settings]);

  const activeCaptionText = customCaption !== null ? customCaption : templateMessageBase;

  const generatedMessage = useMemo(() => {
    let text = activeCaptionText.trim();
    const phone = (settings.companyPhone || '').trim();
    if (phone && !text.includes(phone)) {
      const contactLine =
        lang === 'fa'
          ? `📞 تماس: ${phone}${settings.companyName ? ` | ${settings.companyName}` : ''}`
          : `📞 Contact: ${phone}${settings.companyName ? ` | ${settings.companyName}` : ''}`;
      text = `${text}\n\n${contactLine}`;
    }
    if (publicLinks.length > 0) {
      return `${text}\n\n🔗 ${publicLinks.join('\n')}`;
    }
    return text;
  }, [activeCaptionText, publicLinks, settings.companyPhone, settings.companyName, lang]);

  const resolvePhotoFiles = useCallback(async (): Promise<File[]> => {
    const safeTitle =
      getMachineTitle(machine)
        .replace(/[^\w\u0600-\u06FF-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'machine';

    if (outputFormat === 'collage' && collageBlob) {
      return [new File([collageBlob], `${safeTitle}_brochure.png`, { type: 'image/png' })];
    }

    const files: File[] = [];
    for (let i = 0; i < chosenPhotos.length; i++) {
      const photo = chosenPhotos[i];
      let blob: Blob | null = null;
      const directSrc = photo.localDataUrl || '';

      try {
        if (directSrc) {
          const res = await fetch(directSrc);
          if (res.ok) blob = await res.blob();
        } else if (
          accessToken &&
          !photo.id.startsWith('local_') &&
          !photo.id.startsWith('seed-') &&
          !photo.id.startsWith('preview_') &&
          photo.id !== 'cover'
        ) {
          const res = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(photo.id)}?alt=media`,
            { headers: { Authorization: `Bearer ${accessToken}` } }
          );
          if (res.ok) blob = await res.blob();
        }

        if (!blob) {
          const fallbackUrl = photo.webContentLink || photo.thumbnailLink || '';
          if (fallbackUrl) {
            const res = await fetch(fallbackUrl).catch(() => null);
            if (res && res.ok) {
              blob = await res.blob();
            } else {
              blob = await imageUrlToBlobViaCanvas(fallbackUrl);
            }
          }
        }
      } catch {
        // Fallback via canvas if fetch failed
        const anyUrl = photo.localDataUrl || photo.thumbnailLink || photo.webContentLink || '';
        if (anyUrl) {
          blob = await imageUrlToBlobViaCanvas(anyUrl);
        }
      }

      if (blob && blob.size > 0) {
        const indexPrefix = String(i + 1).padStart(2, '0');
        const rawBase = photo.name?.replace(/\.[^.]+$/, '') || `${safeTitle}_${indexPrefix}`;
        const shareable = await blobToShareableFile(blob, `${indexPrefix}_${rawBase}`);
        files.push(shareable);
      }
    }

    return files;
  }, [machine, outputFormat, collageBlob, chosenPhotos, accessToken]);

  // Pre-build shareable File[] in advance when entering Step 3 or 4 so navigator.share keeps user gesture intact
  useEffect(() => {
    if (step < 3) return;
    let cancelled = false;
    setPreparingFiles(true);
    resolvePhotoFiles()
      .then((files) => {
        if (!cancelled) setPreparedFiles(files);
      })
      .finally(() => {
        if (!cancelled) setPreparingFiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, resolvePhotoFiles]);

  const handleGenerateAuthoritativeCaption = async () => {
    setGeneratingCaption(true);
    setCaptionError('');
    try {
      const sanitizedValues: Record<string, string | number | boolean> = {};
      Object.entries(machine.values).forEach(([k, v]) => {
        if (k === 'purchasePrice' || k === 'driveFolderId') return;
        if (hidePrice && k === 'salePrice') return;
        if (k === 'salePrice') {
          sanitizedValues[k] = formatCurrency(v, settings.currency, lang, t.machines.noPrice);
        } else {
          sanitizedValues[k] = v;
        }
      });

      const imagePayloads =
        chosenPhotos.length > 0
          ? await prepareAiImagePayloads(
              chosenPhotos.map((p) => ({
                id: p.id,
                url: p.localDataUrl || p.thumbnailLink || p.webContentLink,
              })),
              accessToken,
              2,
              1024
            )
          : [];

      const res = await generateMachineCaption({
        lang,
        machineTitle: getMachineTitle(machine),
        machineId: machine.id,
        statusLabel: getStatusLabel(machine.status, statuses, lang),
        hidePrice,
        template,
        values: sanitizedValues,
        selectedSpecs: selectedSpecItems,
        notes: (machine.notes || []).map((n) => n.text),
        images: imagePayloads,
        company: {
          name: settings.companyName,
          phone: settings.companyPhone,
          address: settings.companyAddress,
          website: settings.companyWebsite,
        },
      });
      setCustomCaption(res.caption);
      if (res.emailSubject) setEmailSubject(res.emailSubject);
      setCaptionSources(res.sources);
      onToast(t.share.aiCaptionApplied);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to generate caption';
      setCaptionError(msg);
      onToast(msg);
    } finally {
      setGeneratingCaption(false);
    }
  };

  const handleGoToPreview = async () => {
    if (outputFormat === 'collage') {
      setGeneratingCollage(true);
      try {
        const urls = chosenPhotos
          .map((p) => p.localDataUrl || p.thumbnailLink || '')
          .filter(Boolean);
        const blob = await generateBrochureCollage({
          title: getMachineTitle(machine),
          companyName: settings.companyName,
          companyPhone: settings.companyPhone,
          specLines,
          imageUrls: urls,
          rtl: lang === 'fa',
        });
        setCollageBlob(blob);
        setCollageUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Collage generation failed');
      } finally {
        setGeneratingCollage(false);
      }
    }
    setStep(4);
  };

  const handleMakeDriveLinksPublic = async () => {
    if (!accessToken) {
      onToast(t.auth.sessionExpired);
      setConfirmPublicOpen(false);
      return;
    }
    const driveIds = chosenPhotos
      .map((p) => p.id)
      .filter(
        (id) =>
          !id.startsWith('local_') &&
          !id.startsWith('seed-') &&
          !id.startsWith('preview_') &&
          id !== 'cover'
      );

    if (driveIds.length === 0) {
      onToast(lang === 'fa' ? 'تصویری روی Google Drive انتخاب نشده است.' : 'No Google Drive images selected.');
      setConfirmPublicOpen(false);
      return;
    }

    setMakingPublic(true);
    try {
      const res = await setFilesPublicReadable(accessToken, driveIds);
      setPublicLinks(res.map((r) => r.webViewLink));
      setConfirmPublicOpen(false);
      setStep(4);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update Drive permissions');
    } finally {
      setMakingPublic(false);
    }
  };

  const handleCopyText = async () => {
    await navigator.clipboard.writeText(generatedMessage);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const triggerFilesDownload = (files: File[]) => {
    files.forEach((file, idx) => {
      setTimeout(() => {
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
      }, idx * 180);
    });
  };

  const getActiveFiles = async (): Promise<File[]> => {
    if (preparedFiles.length > 0) return preparedFiles;
    setPreparingFiles(true);
    try {
      const resolved = await resolvePhotoFiles();
      setPreparedFiles(resolved);
      return resolved;
    } finally {
      setPreparingFiles(false);
    }
  };

  const handleDownloadSelectedPhotos = async () => {
    const files = await getActiveFiles();
    if (files.length === 0) {
      onToast(t.gallery.noPhotos);
      return;
    }
    triggerFilesDownload(files);
  };

  const handleCopyAndDownload = async () => {
    await navigator.clipboard.writeText(generatedMessage).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    const files = await getActiveFiles();
    if (files.length > 0) {
      triggerFilesDownload(files);
    }
    onToast(t.share.copiedAndDownloadedToast.replace('{count}', String(files.length)));
  };

  const canShareUnifiedWithFiles = (files: File[]): boolean => {
    if (typeof navigator === 'undefined' || !navigator.share) return false;
    if (files.length === 0) return true;
    if (typeof navigator.canShare !== 'function') return false;
    try {
      return navigator.canShare({
        title: getMachineTitle(machine),
        text: generatedMessage,
        files,
      });
    } catch {
      return false;
    }
  };

  const handleNativeShare = async () => {
    // Use pre-prepared files synchronously inside user click gesture!
    const files = preparedFiles.length > 0 ? preparedFiles : await getActiveFiles();
    const title = getMachineTitle(machine);

    if (navigator.share) {
      // 1) Unified share: ALL selected photos + text together in ONE message
      if (files.length === 0 || canShareUnifiedWithFiles(files)) {
        try {
          const shareData: ShareData =
            files.length > 0
              ? { title, text: generatedMessage, files }
              : { title, text: generatedMessage };
          await navigator.share(shareData);
          if (files.length > 0) onToast(t.share.unifiedMobileSharedToast);
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }

      // 2) Some desktop browsers allow files-only in Web Share without simultaneous text param
      if (files.length > 0 && typeof navigator.canShare === 'function') {
        try {
          if (navigator.canShare({ files })) {
            await navigator.clipboard.writeText(generatedMessage).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 2500);
            await navigator.share({ title, files });
            onToast(t.share.copiedAndDownloadedToast.replace('{count}', String(files.length)));
            return;
          }
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
    }

    // 3) Guaranteed desktop/iframe fallback: copy unified text + download ALL selected photo files
    await navigator.clipboard.writeText(generatedMessage).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
    if (files.length > 0) {
      triggerFilesDownload(files);
    }
    onToast(t.share.copiedAndDownloadedToast.replace('{count}', String(files.length)));
  };

  const handleMessengerClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const files = preparedFiles;
    const title = getMachineTitle(machine);

    // On mobile / supported browsers, intercept link to send ALL selected photos + text together in ONE unified message
    if (files.length > 0 && canShareUnifiedWithFiles(files)) {
      e.preventDefault();
      navigator
        .share({
          title,
          text: generatedMessage,
          files,
        })
        .catch((err) => {
          if (err instanceof Error && err.name === 'AbortError') return;
        });
      return;
    }

    // Desktop / iframe flow: copy caption + download all selected photos, while anchor opens messenger with caption prefilled
    navigator.clipboard?.writeText(generatedMessage).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
    if (files.length > 0) {
      triggerFilesDownload(files);
      onToast(t.share.copiedAndDownloadedToast.replace('{count}', String(files.length)));
    }
  };

  const handleDownloadUnifiedZip = async () => {
    setPreparingFiles(true);
    try {
      const files = preparedFiles.length > 0 ? preparedFiles : await resolvePhotoFiles();
      const zip = new JSZip();
      const safeTitle =
        getMachineTitle(machine)
          .replace(/[^\w\u0600-\u06FF-]+/g, '_')
          .replace(/^_+|_+$/g, '') || 'machine';

      // UTF-8 BOM ensures Persian caption text opens cleanly everywhere
      zip.file('caption_and_specs.txt', `\uFEFF${generatedMessage}`);
      files.forEach((f) => {
        zip.file(f.name, f);
      });

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeTitle}_share_package.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } finally {
      setPreparingFiles(false);
    }
  };

  const handleDownloadEmlDraft = async () => {
    const files = await getActiveFiles();
    const subject = emailSubject.trim() || getMachineTitle(machine);
    const recipient = emailRecipient.trim();
    const safeTitle =
      subject.replace(/[^\w\u0600-\u06FF-]+/g, '_').replace(/^_+|_+$/g, '') || 'machine';

    if (files.length === 0) {
      window.location.href = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(
        subject
      )}&body=${encodeURIComponent(generatedMessage)}`;
      return;
    }

    const boundary = `----=_RCG_Part_${Date.now()}`;
    const subjectB64 = toBase64Utf8(subject);
    const textB64 = toBase64Utf8(generatedMessage).replace(/.{1,76}/g, '$&\r\n');

    const parts: string[] = [
      'X-Unsent: 1',
      ...(recipient ? [`To: ${recipient}`] : []),
      `Subject: =?UTF-8?B?${subjectB64}?=`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: base64',
      '',
      textB64,
    ];

    for (const file of files) {
      const b64Lines = await fileToBase64Lines(file);
      const mime = file.type || 'image/jpeg';
      const encodedName = `=?UTF-8?B?${toBase64Utf8(file.name)}?=`;
      parts.push(
        `--${boundary}`,
        `Content-Type: ${mime}; name="${encodedName}"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="${encodedName}"`,
        '',
        b64Lines
      );
    }
    parts.push(`--${boundary}--`, '');

    const emlBlob = new Blob([parts.join('\r\n')], { type: 'message/rfc822' });
    const url = URL.createObjectURL(emlBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeTitle}_message.eml`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleDownloadCollage = () => {
    if (!collageUrl) return;
    const a = document.createElement('a');
    a.href = collageUrl;
    a.download = `${getMachineTitle(machine).replace(/\s+/g, '_')}_brochure.png`;
    a.click();
  };

  const attachedCount = outputFormat === 'collage' && collageUrl ? 1 : chosenPhotos.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[92vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">{t.share.title}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{getMachineTitle(machine)}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper Bar */}
        <div className="px-6 py-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 grid grid-cols-4 gap-2 text-xs no-print">
          {[
            { num: 1, label: t.share.step1 },
            { num: 2, label: t.share.step2 },
            { num: 3, label: t.share.step3 },
            { num: 4, label: t.share.step4 },
          ].map((s) => (
            <button
              key={s.num}
              type="button"
              onClick={() => setStep(s.num as 1 | 2 | 3 | 4)}
              className={`py-1.5 px-2 rounded-lg font-semibold truncate transition-colors ${
                step === s.num
                  ? 'bg-accent-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
              }`}
            >
              {s.num}. {s.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {t.share.selectSpecsDesc}
                </p>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hidePrice}
                    onChange={(e) => setHidePrice(e.target.checked)}
                    className="w-4 h-4 rounded"
                  />
                  <span>{t.share.hidePrice}</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {shareableCols.map((col) => {
                  const checked = selectedSpecKeys.has(col.key);
                  return (
                    <label
                      key={col.id}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-2 cursor-pointer text-xs ${
                        checked
                          ? 'border-accent-500 bg-accent-50/40 dark:bg-accent-900/20'
                          : 'border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {lang === 'fa' ? col.labelFa : col.labelEn}
                      </span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedSpecKeys((prev) => {
                            const next = new Set(prev);
                            if (next.has(col.key)) next.delete(col.key);
                            else next.add(col.key);
                            return next;
                          })
                        }
                        className="w-4 h-4 rounded"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {t.share.selectPhotosDesc}
                  </p>
                  <p className="text-[11px] font-semibold text-accent-600 dark:text-accent-300 mt-0.5 tabular-nums">
                    {t.share.selectedPhotosCounter.replace('{count}', String(chosenPhotos.length))}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={photoFilter}
                    onChange={(e) => setPhotoFilter(e.target.value as typeof photoFilter)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="all">{t.share.allCategories}</option>
                    <option value="after">{t.gallery.afterOverhaul}</option>
                    <option value="before">{t.gallery.beforeOverhaul}</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      userTouchedPhotoSelection.current = true;
                      setSelectedPhotoIds(new Set(filteredPhotos.map((p) => p.id)));
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                  >
                    {t.share.selectAll}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      userTouchedPhotoSelection.current = true;
                      setSelectedPhotoIds(new Set());
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs"
                  >
                    {t.share.deselectAll}
                  </button>
                </div>
              </div>

              {filteredPhotos.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">{t.gallery.noPhotos}</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {filteredPhotos.map((p) => {
                    const src = p.thumbnailLink || p.localDataUrl || '';
                    const isPicked = selectedPhotoIds.has(p.id);
                    return (
                      <div
                        key={p.id}
                        onClick={() => {
                          userTouchedPhotoSelection.current = true;
                          setSelectedPhotoIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(p.id)) next.delete(p.id);
                            else next.add(p.id);
                            return next;
                          });
                        }}
                        className={`relative aspect-[4/3] rounded-xl overflow-hidden border cursor-pointer ${
                          isPicked
                            ? 'border-accent-500 ring-2 ring-accent-500/40'
                            : 'border-slate-200 dark:border-slate-800 opacity-75'
                        }`}
                      >
                        <img
                          src={src}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute top-2 end-2 w-5 h-5 rounded-full bg-white/90 text-slate-900 flex items-center justify-center text-xs font-bold">
                          {isPicked ? '✓' : ''}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    { id: 'text', label: t.share.formatText },
                    { id: 'collage', label: t.share.formatCollage },
                    { id: 'pdf', label: t.share.formatPdf },
                    { id: 'drive_link', label: t.share.formatDriveLink },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setOutputFormat(fmt.id)}
                    className={`p-4 rounded-xl border text-start text-sm font-semibold transition-colors ${
                      outputFormat === fmt.id
                        ? 'border-accent-500 bg-accent-50/50 dark:bg-accent-900/20 text-accent-700 dark:text-accent-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>

              <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {t.share.captionTextLabel}
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    {customCaption !== null && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomCaption(null);
                          setCaptionSources([]);
                          setCaptionError('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{t.share.useTemplateMode}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={generatingCaption}
                      onClick={handleGenerateAuthoritativeCaption}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      {generatingCaption ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Globe className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {generatingCaption ? t.share.aiCaptionGenerating : t.share.aiCaptionBtn}
                      </span>
                    </button>
                  </div>
                </div>

                <textarea
                  rows={8}
                  value={activeCaptionText}
                  onChange={(e) => setCustomCaption(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed text-slate-900 dark:text-white"
                />

                {captionError && (
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                    {captionError}
                  </div>
                )}

                {captionSources.length > 0 ? (
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                      {t.share.aiCaptionSources}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {captionSources.map((src, idx) => (
                        <a
                          key={`${src.url}-${idx}`}
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-accent-600 dark:text-accent-300 hover:underline max-w-[260px] truncate"
                        >
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{src.title}</span>
                        </a>
                      ))}
                    </div>
                  </div>
                ) : (
                  !captionError && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.share.aiCaptionHint}
                    </p>
                  )
                )}

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setShowTemplateEditor((v) => !v)}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline"
                  >
                    {t.share.editBaseTemplate}
                  </button>

                  {showTemplateEditor && (
                    <div className="mt-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                          {t.share.templateLabel}
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            onSaveTemplate(template);
                            onToast(t.settings.settingsSaved);
                          }}
                          className="text-xs font-semibold text-accent-600 hover:underline"
                        >
                          {t.share.saveTemplate}
                        </button>
                      </div>
                      <textarea
                        rows={4}
                        value={template}
                        onChange={(e) => setTemplate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs leading-relaxed text-slate-900 dark:text-white"
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              {/* Collage mode */}
              {outputFormat === 'collage' && collageUrl && (
                <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950">
                  <div className="max-h-[380px] flex justify-center">
                    <img src={collageUrl} alt="Brochure Collage" className="max-h-[380px] object-contain" />
                  </div>
                  <pre className="p-4 border-t border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-wrap font-sans">
                    {generatedMessage}
                  </pre>
                </div>
              )}

              {/* PDF mode with ALL selected photos */}
              {outputFormat === 'pdf' && (
                <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white text-slate-900 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                    <div>
                      <h3 className="text-lg font-bold">{settings.companyName}</h3>
                      <p className="text-xs text-slate-500">
                        {settings.companyPhone} · {settings.companyAddress}
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-400">{machine.id}</span>
                  </div>
                  <h4 className="text-base font-bold">{getMachineTitle(machine)}</h4>
                  {chosenPhotos.length > 0 && (
                    <div
                      className={`grid gap-2 ${
                        chosenPhotos.length === 1
                          ? 'grid-cols-1'
                          : chosenPhotos.length === 2
                            ? 'grid-cols-2'
                            : 'grid-cols-2 sm:grid-cols-3'
                      }`}
                    >
                      {chosenPhotos.map((p) => (
                        <img
                          key={p.id}
                          src={p.localDataUrl || p.thumbnailLink}
                          alt={p.name || getMachineTitle(machine)}
                          referrerPolicy="no-referrer"
                          className="w-full h-44 object-cover rounded-lg border border-slate-200"
                        />
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {specLines.map((line, i) => (
                      <div key={i} className="py-1 border-b border-slate-100">
                        {line}
                      </div>
                    ))}
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-50 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap font-sans border border-slate-100">
                    {generatedMessage}
                  </pre>
                </div>
              )}

              {/* Unified Message Card (All selected photos + full caption text as ONE message) */}
              {(outputFormat === 'text' || outputFormat === 'drive_link') && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950 overflow-hidden shadow-sm">
                  <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-100">
                      <Images className="w-4 h-4 text-accent-600" />
                      <span>{t.share.unifiedMessagePreview}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-accent-50 dark:bg-accent-950/60 text-accent-700 dark:text-accent-300 text-[11px] font-semibold tabular-nums">
                        {t.share.attachedPhotosCount.replace('{count}', String(chosenPhotos.length))}
                      </span>
                      {chosenPhotos.length > 0 && (
                        <button
                          type="button"
                          disabled={preparingFiles}
                          onClick={handleDownloadSelectedPhotos}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-600 hover:underline disabled:opacity-50 no-print"
                        >
                          <Download className="w-3 h-3" />
                          <span>{t.share.downloadPhotos}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {chosenPhotos.length > 0 && (
                    <div className="p-3.5 border-b border-slate-200/80 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40">
                      <div
                        className={`grid gap-2 ${
                          chosenPhotos.length === 1
                            ? 'grid-cols-1 max-w-sm'
                            : chosenPhotos.length === 2
                              ? 'grid-cols-2'
                              : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4'
                        }`}
                      >
                        {chosenPhotos.map((p, idx) => (
                          <div
                            key={p.id}
                            className="relative aspect-[4/3] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800"
                          >
                            <img
                              src={p.localDataUrl || p.thumbnailLink || ''}
                              alt={p.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                            <span className="absolute top-1.5 start-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-white text-[10px] font-bold tabular-nums">
                              {idx + 1}
                            </span>
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                        {preparingFiles
                          ? t.share.preparingFiles
                          : t.share.filesReadyBadge.replace('{count}', String(preparedFiles.length))}
                      </p>
                    </div>
                  )}

                  <pre className="p-4 text-xs leading-relaxed text-slate-800 dark:text-slate-100 whitespace-pre-wrap font-sans">
                    {generatedMessage}
                  </pre>
                </div>
              )}

              {/* Direct Unified Share Actions */}
              <div className="space-y-2.5 no-print">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={preparingFiles}
                    onClick={handleNativeShare}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-accent-600 hover:bg-accent-700 text-white text-xs font-bold disabled:opacity-60 shadow-sm"
                  >
                    {preparingFiles ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Share2 className="w-4 h-4" />
                    )}
                    <span>
                      {preparingFiles
                        ? t.share.preparingFiles
                        : attachedCount > 0
                          ? t.share.shareTextAndPhotos.replace('{count}', String(attachedCount))
                          : t.share.nativeShare}
                    </span>
                  </button>

                  {chosenPhotos.length > 0 && (
                    <button
                      type="button"
                      disabled={preparingFiles}
                      onClick={handleCopyAndDownload}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-60"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.share.copyAndDownload}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={preparingFiles}
                    onClick={handleDownloadUnifiedZip}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>{t.share.downloadZipBundle}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyText}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? t.share.copied : t.share.copyText}</span>
                  </button>

                  <a
                    href={`https://api.whatsapp.com/send?text=${encodeURIComponent(generatedMessage)}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={handleMessengerClick}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>{t.share.whatsapp}</span>
                  </a>

                  <a
                    href={`https://t.me/share/url?url=${encodeURIComponent(
                      publicLinks[0] || settings.companyWebsite || 'https://zil.ink/rcg-group'
                    )}&text=${encodeURIComponent(generatedMessage)}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={handleMessengerClick}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t.share.telegram}</span>
                  </a>

                  <button
                    type="button"
                    disabled={generatingCaption}
                    onClick={handleGenerateAuthoritativeCaption}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-accent-300 dark:border-accent-800 bg-accent-50/60 dark:bg-accent-950/30 text-accent-700 dark:text-accent-300 text-xs font-semibold hover:bg-accent-100/70 disabled:opacity-60"
                  >
                    {generatingCaption ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{t.share.aiQuickCaptionBtn}</span>
                  </button>

                  <button
                    type="button"
                    disabled={preparingFiles}
                    onClick={() => setShowEmailPanel((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border text-xs font-semibold disabled:opacity-60 ${
                      showEmailPanel
                        ? 'border-accent-500 bg-accent-50/70 dark:bg-accent-950/40 text-accent-700 dark:text-accent-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>
                      {chosenPhotos.length > 0 ? t.share.emailWithAttachments : t.share.email}
                    </span>
                  </button>

                  {collageUrl && (
                    <button
                      type="button"
                      onClick={handleDownloadCollage}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.share.downloadImage}</span>
                    </button>
                  )}

                  {outputFormat === 'pdf' && (
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{t.share.printPdf}</span>
                    </button>
                  )}
                </div>

                {showEmailPanel && (
                  <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {t.share.autoEmailSectionTitle}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                          {t.share.emailRecipientLabel}
                        </label>
                        <input
                          type="email"
                          dir="ltr"
                          value={emailRecipient}
                          onChange={(e) => setEmailRecipient(e.target.value)}
                          placeholder={t.share.emailRecipientPlaceholder}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 block">
                          {t.share.emailSubjectLabel}
                        </label>
                        <input
                          type="text"
                          value={emailSubject}
                          onChange={(e) => setEmailSubject(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      {t.share.autoTemplateNotice
                        .replace('{phone}', settings.companyPhone || '—')
                        .replace('{count}', String(attachedCount))}
                    </p>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={preparingFiles}
                        onClick={handleDownloadEmlDraft}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60"
                      >
                        <Mail className="w-3.5 h-3.5" />
                        <span>{t.share.emailWithAttachments}</span>
                      </button>

                      <a
                        href={`mailto:${encodeURIComponent(
                          emailRecipient.trim()
                        )}?subject=${encodeURIComponent(
                          emailSubject.trim() || getMachineTitle(machine)
                        )}&body=${encodeURIComponent(generatedMessage)}`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-900"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t.share.sendEmailMailto}</span>
                      </a>
                    </div>
                  </div>
                )}

                {chosenPhotos.length > 0 && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {t.share.messengerHint}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between no-print">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4)}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-40"
          >
            {t.share.prevStep}
          </button>

          {step < 3 && (
            <button
              type="button"
              onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4)}
              className="px-5 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold"
            >
              {t.share.nextStep}
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              disabled={generatingCollage}
              onClick={() => {
                if (outputFormat === 'drive_link') {
                  setConfirmPublicOpen(true);
                } else {
                  handleGoToPreview();
                }
              }}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60"
            >
              {outputFormat === 'drive_link' && <LinkIcon className="w-3.5 h-3.5" />}
              <span>{generatingCollage ? t.share.generatingCollage : t.share.nextStep}</span>
            </button>
          )}

          {step === 4 && (
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold"
            >
              {t.common.close}
            </button>
          )}
        </div>
      </div>

      {/* Mandatory confirmation before setting Drive files to Anyone with link */}
      <ConfirmDialog
        open={confirmPublicOpen}
        title={t.share.confirmPublicTitle}
        description={t.share.confirmPublicDesc.replace('{count}', String(chosenPhotos.length))}
        confirmLabel={t.share.makePublicBtn}
        cancelLabel={t.common.cancel}
        loading={makingPublic}
        onConfirm={handleMakeDriveLinksPublic}
        onCancel={() => setConfirmPublicOpen(false)}
      />
    </div>
  );
};
