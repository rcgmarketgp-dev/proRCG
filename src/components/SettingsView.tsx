import React, { useState } from 'react';
import JSZip from 'jszip';
import {
  RefreshCw,
  Download,
  Upload,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  HardDrive,
  FileSpreadsheet,
  LogOut,
  Check,
} from 'lucide-react';
import type {
  AppSettings,
  BackupPayload,
  ColorTheme,
  ColumnDef,
  ColumnType,
  CurrencyCode,
  GoogleUserInfo,
  Language,
  LayoutMode,
  MachineRecord,
  StatusColor,
  StatusDef,
  SyncState,
  ThemeMode,
} from '../types';
import { getT } from '../i18n/translations';
import { formatDateTime, getStatusBadgeClasses } from '../utils/formatters';
import { listUserSpreadsheets, SpreadsheetSummary } from '../services/googleSheets';
import { uploadBackupToDrive, ensureRootFolder } from '../services/googleDrive';
import { GoogleSignInButton } from './GoogleSignInButton';
import { ConfirmDialog } from './ConfirmDialog';

interface SettingsViewProps {
  settings: AppSettings;
  columns: ColumnDef[];
  statuses: StatusDef[];
  machines: MachineRecord[];
  user: GoogleUserInfo | null;
  accessToken: string | null;
  syncState: SyncState;
  lang: Language;
  onUpdateSettings: (next: AppSettings) => void;
  onUpdateColumns: (next: ColumnDef[]) => void;
  onUpdateStatuses: (next: StatusDef[]) => void;
  onRestoreData: (payload: BackupPayload, mode: 'replace' | 'merge') => void;
  onGoogleSignIn: () => Promise<void>;
  onGoogleLogout: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onCreateSpreadsheet: () => Promise<void>;
  onSelectSpreadsheet: (id: string, name: string) => Promise<void>;
  onToast: (msg: string) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  columns,
  statuses,
  machines,
  user,
  accessToken,
  syncState,
  lang,
  onUpdateSettings,
  onUpdateColumns,
  onUpdateStatuses,
  onRestoreData,
  onGoogleSignIn,
  onGoogleLogout,
  onSyncNow,
  onCreateSpreadsheet,
  onSelectSpreadsheet,
  onToast,
}) => {
  const t = getT(lang);
  const [activeTab, setActiveTab] = useState<'sync' | 'columns' | 'backup' | 'appearance'>('sync');
  const [signingIn, setSigningIn] = useState(false);
  const [spreadsheets, setSpreadsheets] = useState<SpreadsheetSummary[]>([]);
  const [loadingSheets, setLoadingSheets] = useState(false);

  // Column creator state
  const [newColFa, setNewColFa] = useState('');
  const [newColEn, setNewColEn] = useState('');
  const [newColType, setNewColType] = useState<ColumnType>('text');
  const [newColOptions, setNewColOptions] = useState('');

  // Status creator state
  const [newStatusFa, setNewStatusFa] = useState('');
  const [newStatusEn, setNewStatusEn] = useState('');
  const [newStatusColor, setNewStatusColor] = useState<StatusColor>('blue');

  // Restore backup state
  const [restorePreview, setRestorePreview] = useState<BackupPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'replace' | 'merge'>('merge');
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);
  const [backingUpDrive, setBackingUpDrive] = useState(false);

  const sortedCols = [...columns].sort((a, b) => a.order - b.order);

  const handleLoadSpreadsheets = async () => {
    if (!accessToken) return;
    setLoadingSheets(true);
    try {
      const list = await listUserSpreadsheets(accessToken);
      setSpreadsheets(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to list spreadsheets');
    } finally {
      setLoadingSheets(false);
    }
  };

  const handleAddColumn = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColFa.trim() && !newColEn.trim()) return;
    const baseKey = (newColEn || newColFa)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || `custom_${Date.now()}`;

    const key = columns.some((c) => c.key === baseKey) ? `${baseKey}_${Date.now().toString().slice(-3)}` : baseKey;
    const maxOrder = Math.max(0, ...columns.map((c) => c.order));

    const newCol: ColumnDef = {
      id: `col-${Date.now()}`,
      key,
      labelFa: newColFa.trim() || newColEn.trim(),
      labelEn: newColEn.trim() || newColFa.trim(),
      type: newColType,
      visible: true,
      required: false,
      order: maxOrder + 1,
      options:
        newColType === 'dropdown'
          ? newColOptions
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
    };

    onUpdateColumns([...columns, newCol]);
    setNewColFa('');
    setNewColEn('');
    setNewColOptions('');
    onToast(t.settings.settingsSaved);
  };

  const handleMoveColumn = (colId: string, dir: -1 | 1) => {
    const idx = sortedCols.findIndex((c) => c.id === colId);
    const swapIdx = idx + dir;
    if (idx < 0 || swapIdx < 0 || swapIdx >= sortedCols.length) return;
    const copy = [...sortedCols];
    [copy[idx], copy[swapIdx]] = [copy[swapIdx], copy[idx]];
    onUpdateColumns(copy.map((c, i) => ({ ...c, order: i + 1 })));
  };

  const handleAddStatus = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newStatusFa.trim() && !newStatusEn.trim()) return;
    const key =
      (newStatusEn || newStatusFa)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') || `status_${Date.now()}`;

    const next: StatusDef = {
      id: `status-${Date.now()}`,
      key: statuses.some((s) => s.key === key) ? `${key}_${Date.now().toString().slice(-2)}` : key,
      labelFa: newStatusFa.trim() || newStatusEn.trim(),
      labelEn: newStatusEn.trim() || newStatusFa.trim(),
      color: newStatusColor,
    };

    onUpdateStatuses([...statuses, next]);
    setNewStatusFa('');
    setNewStatusEn('');
  };

  const buildBackupPayload = (): BackupPayload => ({
    app: 'RCG_MACHINE_MANAGER',
    version: '2.0',
    exportedAt: new Date().toISOString(),
    machines,
    columns,
    statuses,
    settings,
  });

  const handleExportJson = () => {
    const payload = buildBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RCG_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onUpdateSettings({ ...settings, lastBackupAt: new Date().toISOString() });
  };

  const handleExportZip = async () => {
    const zip = new JSZip();
    const payload = buildBackupPayload();
    zip.file('backup.json', JSON.stringify(payload, null, 2));

    const imgFolder = zip.folder('images');
    machines.forEach((m) => {
      (m.localImages || []).forEach((img, idx) => {
        if (img.localDataUrl && img.localDataUrl.startsWith('data:')) {
          const b64 = img.localDataUrl.split(',')[1];
          if (b64) {
            imgFolder?.file(`${m.id}/${img.category}_${idx + 1}_${img.name}`, b64, { base64: true });
          }
        }
      });
    });

    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RCG_Full_Backup_${new Date().toISOString().slice(0, 10)}.zip`;
    a.click();
    URL.revokeObjectURL(url);
    onUpdateSettings({ ...settings, lastBackupAt: new Date().toISOString() });
  };

  const handleSaveBackupToDrive = async () => {
    if (!accessToken) {
      onToast(t.auth.sessionExpired);
      return;
    }
    setBackingUpDrive(true);
    try {
      const { rootFolderId, backupsFolderId } = await ensureRootFolder(accessToken, settings.rootFolderId);
      if (rootFolderId !== settings.rootFolderId) {
        onUpdateSettings({ ...settings, rootFolderId });
      }
      const payload = buildBackupPayload();
      const fileName = `RCG_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      await uploadBackupToDrive(accessToken, backupsFolderId, fileName, JSON.stringify(payload, null, 2));
      onUpdateSettings({ ...settings, rootFolderId, lastBackupAt: new Date().toISOString() });
      onToast(lang === 'fa' ? 'نسخه پشتیبان در Google Drive ذخیره شد.' : 'Backup saved to Google Drive.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Drive backup failed');
    } finally {
      setBackingUpDrive(false);
    }
  };

  const handleBackupFileSelected = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BackupPayload;
      if (!Array.isArray(parsed.machines)) {
        throw new Error('Invalid backup JSON format.');
      }
      setRestorePreview(parsed);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Invalid JSON file');
    }
  };

  const colorOptions: Array<{ id: ColorTheme; label: string; swatch: string }> = [
    { id: 'blue', label: lang === 'fa' ? 'آبی' : 'Blue', swatch: '#2563eb' },
    { id: 'emerald', label: lang === 'fa' ? 'سبز زمردی' : 'Emerald', swatch: '#059669' },
    { id: 'amber', label: lang === 'fa' ? 'نارنجی صنعتی' : 'Amber', swatch: '#d97706' },
    { id: 'violet', label: lang === 'fa' ? 'بنفش' : 'Violet', swatch: '#7c3aed' },
    { id: 'wood', label: lang === 'fa' ? 'چوبی / گردویی' : 'Walnut Wood', swatch: '#9a582a' },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
        {t.settings.title}
      </h1>

      {/* Settings Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 w-fit">
        {(
          [
            { id: 'sync', label: t.settings.tabSync },
            { id: 'columns', label: t.settings.tabColumns },
            { id: 'backup', label: t.settings.tabBackup },
            { id: 'appearance', label: t.settings.tabAppearance },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* TAB 1: GOOGLE SYNC & DB */}
      {activeTab === 'sync' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.settings.googleConnection}
            </h2>

            {user && accessToken ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-3 min-w-0">
                    {user.photoURL && (
                      <img
                        src={user.photoURL}
                        alt={user.displayName}
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-full shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {user.displayName}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onGoogleLogout}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t.auth.signOut}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={syncState === 'syncing'}
                    onClick={onSyncNow}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
                    <span>{syncState === 'syncing' ? t.auth.syncing : t.auth.syncNow}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t.auth.localModeDesc}
                </p>
                <GoogleSignInButton
                  label={t.auth.signInWithGoogle}
                  loading={signingIn}
                  onClick={async () => {
                    setSigningIn(true);
                    try {
                      await onGoogleSignIn();
                    } finally {
                      setSigningIn(false);
                    }
                  }}
                />
              </div>
            )}

            {/* Spreadsheet & Drive status */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300">
                {t.settings.spreadsheetTitle}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                {settings.spreadsheetName} {settings.spreadsheetId ? `(${settings.spreadsheetId})` : '—'}
              </p>

              {accessToken && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onCreateSpreadsheet}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{t.settings.createDbBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSpreadsheets}
                    disabled={loadingSheets}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <span>{t.settings.pickDbBtn}</span>
                  </button>
                </div>
              )}

              {spreadsheets.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pt-1">
                  {spreadsheets.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onSelectSpreadsheet(s.id, s.name)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-accent-500 text-start text-xs flex items-center justify-between"
                    >
                      <span className="font-semibold truncate">{s.name}</span>
                      {settings.spreadsheetId === s.id && <Check className="w-3.5 h-3.5 text-emerald-600" />}
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-2">
                <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5" />
                  <span>{t.settings.driveRootTitle}</span>
                </h3>
                <p className="text-xs text-slate-500 font-mono mt-1 truncate">
                  {settings.rootFolderId || '—'}
                </p>
              </div>
            </div>
          </div>

          {/* Setup Guide & Client ID */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.settings.setupGuideTitle}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {t.settings.setupGuideText}
            </p>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block">
                {t.settings.clientIdLabel}
              </label>
              <input
                type="text"
                dir="ltr"
                value={settings.clientIdOverride}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, clientIdOverride: e.target.value })
                }
                placeholder="xxxxxx.apps.googleusercontent.com"
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: COLUMNS & STATUSES */}
      {activeTab === 'columns' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Dynamic Columns List & Creator */}
          <div className="lg:col-span-2 p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.settings.columnManager}
            </h2>

            <form onSubmit={handleAddColumn} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <input
                type="text"
                value={newColFa}
                onChange={(e) => setNewColFa(e.target.value)}
                placeholder={t.settings.colLabelFa}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <input
                type="text"
                value={newColEn}
                onChange={(e) => setNewColEn(e.target.value)}
                placeholder={t.settings.colLabelEn}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <select
                value={newColType}
                onChange={(e) => setNewColType(e.target.value as ColumnType)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              >
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="date">Date</option>
                <option value="dropdown">Dropdown</option>
                <option value="checkbox">Checkbox</option>
                <option value="link">Link</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t.settings.addColumn}</span>
              </button>
              {newColType === 'dropdown' && (
                <input
                  type="text"
                  value={newColOptions}
                  onChange={(e) => setNewColOptions(e.target.value)}
                  placeholder={t.settings.colOptions}
                  className="sm:col-span-4 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
              )}
            </form>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[440px] overflow-y-auto">
              {sortedCols.map((col, idx) => (
                <div key={col.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <input
                      type="text"
                      value={lang === 'fa' ? col.labelFa : col.labelEn}
                      onChange={(e) =>
                        onUpdateColumns(
                          columns.map((c) =>
                            c.id === col.id
                              ? lang === 'fa'
                                ? { ...c, labelFa: e.target.value }
                                : { ...c, labelEn: e.target.value }
                              : c
                          )
                        )
                      }
                      className="px-2 py-1 rounded border border-transparent hover:border-slate-200 dark:hover:border-slate-700 focus:border-accent-500 bg-transparent font-semibold text-slate-800 dark:text-slate-100 w-44"
                    />
                    <span className="text-[11px] font-mono text-slate-400">{col.type}</span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveColumn(col.id, -1)}
                      className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sortedCols.length - 1}
                      onClick={() => handleMoveColumn(col.id, 1)}
                      className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateColumns(
                          columns.map((c) => (c.id === col.id ? { ...c, visible: !c.visible } : c))
                        )
                      }
                      className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                    >
                      {col.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                    {!col.isSystem && (
                      <button
                        type="button"
                        onClick={() => onUpdateColumns(columns.filter((c) => c.id !== col.id))}
                        className="p-1.5 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Status Manager */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.settings.statusManager}
            </h2>

            <form onSubmit={handleAddStatus} className="space-y-2.5 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <input
                type="text"
                value={newStatusFa}
                onChange={(e) => setNewStatusFa(e.target.value)}
                placeholder={t.settings.colLabelFa}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <input
                type="text"
                value={newStatusEn}
                onChange={(e) => setNewStatusEn(e.target.value)}
                placeholder={t.settings.colLabelEn}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
              />
              <div className="flex items-center gap-2">
                <select
                  value={newStatusColor}
                  onChange={(e) => setNewStatusColor(e.target.value as StatusColor)}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="amber">Amber</option>
                  <option value="emerald">Emerald</option>
                  <option value="blue">Blue</option>
                  <option value="violet">Violet</option>
                  <option value="rose">Rose</option>
                  <option value="slate">Slate</option>
                </select>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold"
                >
                  {t.common.add}
                </button>
              </div>
            </form>

            <div className="space-y-2">
              {statuses.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800"
                >
                  <span className={`px-2.5 py-1 rounded-md text-xs font-semibold border ${getStatusBadgeClasses(st.color)}`}>
                    {lang === 'fa' ? st.labelFa : st.labelEn}
                  </span>
                  {!st.isDefault && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatuses(statuses.filter((s) => s.id !== st.id))}
                      className="p-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BACKUP & RESTORE */}
      {activeTab === 'backup' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                {t.settings.tabBackup}
              </h2>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {t.settings.lastBackup}{' '}
                {settings.lastBackupAt ? formatDateTime(settings.lastBackupAt, lang) : t.settings.never}
              </span>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleExportJson}
                className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
              >
                <span>{t.settings.backupExportJson}</span>
                <Download className="w-4 h-4 text-slate-500" />
              </button>

              <button
                type="button"
                onClick={handleExportZip}
                className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold"
              >
                <span>{t.settings.backupExportZip}</span>
                <Download className="w-4 h-4 text-slate-500" />
              </button>

              {accessToken && (
                <button
                  type="button"
                  disabled={backingUpDrive}
                  onClick={handleSaveBackupToDrive}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold disabled:opacity-60"
                >
                  <span>{t.settings.backupSaveDrive}</span>
                  <HardDrive className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.settings.backupRestoreTitle}
            </h2>

            <label className="block p-5 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center cursor-pointer hover:border-accent-500">
              <Upload className="w-6 h-6 text-slate-400 mx-auto mb-1.5" />
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                JSON Backup File
              </span>
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => handleBackupFileSelected(e.target.files?.[0])}
              />
            </label>

            {restorePreview && (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                  {t.settings.restorePreview
                    .replace('{count}', String(restorePreview.machines.length))
                    .replace('{cols}', String(restorePreview.columns?.length || 0))}
                </p>

                <div className="flex items-center gap-4 text-xs">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="restoreMode"
                      checked={restoreMode === 'merge'}
                      onChange={() => setRestoreMode('merge')}
                    />
                    <span>{t.settings.restoreModeMerge}</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-600">
                    <input
                      type="radio"
                      name="restoreMode"
                      checked={restoreMode === 'replace'}
                      onChange={() => setRestoreMode('replace')}
                    />
                    <span>{t.settings.restoreModeReplace}</span>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => setConfirmRestoreOpen(true)}
                  className="px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold"
                >
                  {t.settings.applyRestore}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: APPEARANCE & COMPANY */}
      {activeTab === 'appearance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-5">
            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                {t.settings.themeMode}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'light', label: t.settings.themeLight },
                    { id: 'dark', label: t.settings.themeDark },
                    { id: 'system', label: t.settings.themeSystem },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, themeMode: m.id as ThemeMode })}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold ${
                      settings.themeMode === m.id
                        ? 'border-accent-500 bg-accent-50/50 dark:bg-accent-900/20 text-accent-700 dark:text-accent-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                {t.settings.colorPalette}
              </label>
              <div className="flex flex-wrap gap-2">
                {colorOptions.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, colorTheme: c.id })}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold ${
                      settings.colorTheme === c.id
                        ? 'border-slate-900 dark:border-white'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <span className="w-3.5 h-3.5 rounded-full" style={{ backgroundColor: c.swatch }} />
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-2">
                {t.settings.layoutStyle}
              </label>
              <div className="space-y-2">
                {(
                  [
                    { id: 'sidebar', label: t.settings.layoutSidebar },
                    { id: 'topnav', label: t.settings.layoutTopnav },
                    { id: 'compact', label: t.settings.layoutCompact },
                  ] as const
                ).map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, layoutMode: l.id as LayoutMode })}
                    className={`w-full px-3.5 py-2.5 rounded-lg border text-start text-xs font-semibold ${
                      settings.layoutMode === l.id
                        ? 'border-accent-500 bg-accent-50/50 dark:bg-accent-900/20 text-accent-700 dark:text-accent-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                  {t.settings.languageLabel}
                </label>
                <select
                  value={settings.language}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, language: e.target.value as Language })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                >
                  <option value="fa">فارسی (RTL)</option>
                  <option value="en">English (LTR)</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                  {t.settings.currencyLabel}
                </label>
                <select
                  value={settings.currency}
                  onChange={(e) =>
                    onUpdateSettings({ ...settings, currency: e.target.value as CurrencyCode })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-semibold"
                >
                  <option value="TOMAN">تومان / Toman</option>
                  <option value="RIAL">ریال / IRR</option>
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Company Branding */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t.settings.companyBranding}
            </h2>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                  {t.settings.companyName}
                </label>
                <input
                  type="text"
                  value={settings.companyName}
                  onChange={(e) => onUpdateSettings({ ...settings, companyName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                  {t.settings.companyPhone}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={settings.companyPhone}
                  onChange={(e) => onUpdateSettings({ ...settings, companyPhone: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm tabular-nums"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                  {t.settings.companyAddress}
                </label>
                <input
                  type="text"
                  value={settings.companyAddress}
                  onChange={(e) => onUpdateSettings({ ...settings, companyAddress: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                  {t.settings.companyWebsite}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  value={settings.companyWebsite}
                  onChange={(e) => onUpdateSettings({ ...settings, companyWebsite: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRestoreOpen}
        title={t.settings.confirmRestoreTitle}
        description={t.settings.confirmRestoreDesc.replace(
          '{mode}',
          restoreMode === 'replace' ? t.settings.restoreModeReplace : t.settings.restoreModeMerge
        )}
        confirmLabel={t.settings.applyRestore}
        cancelLabel={t.common.cancel}
        destructive={restoreMode === 'replace'}
        onConfirm={() => {
          if (restorePreview) {
            onRestoreData(restorePreview, restoreMode);
            setRestorePreview(null);
          }
          setConfirmRestoreOpen(false);
        }}
        onCancel={() => setConfirmRestoreOpen(false)}
      />
    </div>
  );
};
