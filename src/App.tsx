import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Cpu,
  Settings as SettingsIcon,
  Plus,
  RefreshCw,
  Sun,
  Moon,
  Languages,
  Check,
  X,
} from 'lucide-react';
import type {
  ActivePage,
  AppSettings,
  BackupPayload,
  ColumnDef,
  DriveImage,
  GoogleUserInfo,
  MachineRecord,
  StatusDef,
  SyncState,
} from './types';
import {
  DEFAULT_COLUMNS,
  DEFAULT_SETTINGS,
  DEFAULT_STATUSES,
  SEED_MACHINES,
} from './data/defaults';
import { getT } from './i18n/translations';
import { loadCachedState, saveCachedState } from './utils/offlineCache';
import {
  AuthExpiredError,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './services/googleAuth';
import {
  findOrCreateSpreadsheet,
  loadSheetData,
  syncAllToSheet,
} from './services/googleSheets';
import { ensureMachineFolders, ensureRootFolder } from './services/googleDrive';
import { DashboardView } from './components/DashboardView';
import { MachinesView } from './components/MachinesView';
import { MachineProfileDrawer } from './components/MachineProfileDrawer';
import { MachineFormModal } from './components/MachineFormModal';
import { ExcelImportModal } from './components/ExcelImportModal';
import { ShareWizardModal } from './components/ShareWizardModal';
import { SettingsView } from './components/SettingsView';
import { ConfirmDialog } from './components/ConfirmDialog';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { getMachineTitle } from './utils/formatters';

export default function App() {
  const [activePage, setActivePage] = useState<ActivePage>('dashboard');
  const [machines, setMachines] = useState<MachineRecord[]>(SEED_MACHINES);
  const [columns, setColumns] = useState<ColumnDef[]>(DEFAULT_COLUMNS);
  const [statuses, setStatuses] = useState<StatusDef[]>(DEFAULT_STATUSES);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [cacheHydrated, setCacheHydrated] = useState(false);

  // Google Auth & Sync state
  const [user, setUser] = useState<GoogleUserInfo | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [pendingSync, setPendingSync] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  // Active modals / drawers
  const [profileMachineId, setProfileMachineId] = useState<string | null>(null);
  const [editingMachine, setEditingMachine] = useState<MachineRecord | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<{
    machine: MachineRecord;
    images: DriveImage[];
  } | null>(null);
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);
  const [toast, setToast] = useState('');

  const lang = settings.language;
  const t = getT(lang);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3200);
  }, []);

  // 1. Hydrate from IndexedDB offline cache on mount
  useEffect(() => {
    loadCachedState().then((cached) => {
      if (cached) {
        if (cached.machines) setMachines(cached.machines);
        if (cached.columns) setColumns(cached.columns);
        if (cached.statuses) setStatuses(cached.statuses);
        if (cached.settings) setSettings((prev) => ({ ...prev, ...cached.settings }));
        if (cached.pendingSync) setPendingSync(true);
      }
      setCacheHydrated(true);
    });
  }, []);

  // 2. Persist state to IndexedDB whenever data changes
  useEffect(() => {
    if (!cacheHydrated) return;
    saveCachedState({
      machines,
      columns,
      statuses,
      settings,
      pendingSync,
    });
  }, [machines, columns, statuses, settings, pendingSync, cacheHydrated]);

  // 3. Apply language RTL/LTR, Theme Dark/Light, and Color Accent to <html>
  useEffect(() => {
    const html = document.documentElement;
    html.lang = settings.language;
    html.dir = settings.language === 'fa' ? 'rtl' : 'ltr';
    html.setAttribute('data-accent', settings.colorTheme);

    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const shouldDark =
      settings.themeMode === 'dark' || (settings.themeMode === 'system' && prefersDark);
    html.classList.toggle('dark', shouldDark);
  }, [settings.language, settings.themeMode, settings.colorTheme]);

  // 4. Online/offline tracking & Firebase Auth listener
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => {
      setIsOnline(false);
      setSyncState('offline');
    };
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);

    const unsub = initAuth(
      (u, token) => {
        setUser(u);
        setAccessToken(token);
      },
      (u) => {
        setUser(u);
        setAccessToken(null);
      }
    );

    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      unsub();
    };
  }, []);

  // Refs for latest state during sync
  const latestRef = useRef({ machines, columns, statuses, settings });
  latestRef.current = { machines, columns, statuses, settings };

  const pushToGoogleSheets = useCallback(
    async (
      tokenOverride?: string,
      sheetIdOverride?: string,
      dataOverride?: {
        machines: MachineRecord[];
        columns: ColumnDef[];
        statuses: StatusDef[];
      }
    ) => {
      const token = tokenOverride || getAccessToken() || accessToken;
      const sheetId = sheetIdOverride || latestRef.current.settings.spreadsheetId;
      if (!token || !sheetId || !navigator.onLine) {
        setPendingSync(true);
        return;
      }

      setSyncState('syncing');
      try {
        const d = dataOverride || latestRef.current;
        await syncAllToSheet(token, sheetId, d.columns, d.statuses, d.machines);
        setPendingSync(false);
        setSyncState('synced');
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          setAccessToken(null);
          showToast(t.auth.sessionExpired);
        } else {
          showToast(err instanceof Error ? err.message : 'Sync failed');
        }
        setPendingSync(true);
        setSyncState('error');
      }
    },
    [accessToken, showToast, t.auth.sessionExpired]
  );

  // Auto-sync when back online with pending changes
  useEffect(() => {
    if (isOnline && pendingSync && accessToken && settings.spreadsheetId) {
      pushToGoogleSheets(accessToken, settings.spreadsheetId);
    }
  }, [isOnline, pendingSync, accessToken, settings.spreadsheetId, pushToGoogleSheets]);

  // Google Sign-In bootstrap: find/create "RCG Machines DB" & "RCGapp" folder
  const handleGoogleSignIn = async () => {
    try {
      const { user: signedUser, accessToken: token } = await googleSignIn();
      setUser(signedUser);
      setAccessToken(token);
      setSyncState('syncing');

      const [{ spreadsheetId, spreadsheetName, isNew }, { rootFolderId }] = await Promise.all([
        findOrCreateSpreadsheet(token, settings.spreadsheetId || undefined),
        ensureRootFolder(token, settings.rootFolderId || undefined),
      ]);

      const nextSettings = {
        ...latestRef.current.settings,
        spreadsheetId,
        spreadsheetName,
        rootFolderId,
      };
      setSettings(nextSettings);

      if (isNew) {
        await syncAllToSheet(
          token,
          spreadsheetId,
          latestRef.current.columns,
          latestRef.current.statuses,
          latestRef.current.machines
        );
      } else {
        const remote = await loadSheetData(
          token,
          spreadsheetId,
          latestRef.current.columns,
          latestRef.current.statuses
        );
        setColumns(remote.columns);
        setStatuses(remote.statuses);
        if (remote.machines && remote.machines.length > 0) {
          setMachines(remote.machines);
        } else {
          await syncAllToSheet(
            token,
            spreadsheetId,
            remote.columns,
            remote.statuses,
            latestRef.current.machines
          );
        }
      }

      setPendingSync(false);
      setSyncState('synced');
      showToast(t.auth.synced);
    } catch (err) {
      setSyncState('error');
      showToast(err instanceof Error ? err.message : 'Google Sign-In failed');
    }
  };

  const handleGoogleLogout = async () => {
    await logout();
    setUser(null);
    setAccessToken(null);
    setSyncState('idle');
  };

  // Machine CRUD handlers
  const handleSaveMachine = async (record: MachineRecord, isNew: boolean) => {
    let enriched = record;

    // Auto-create Drive folder if connected
    if (isNew && accessToken && settings.rootFolderId) {
      try {
        const folders = await ensureMachineFolders(
          accessToken,
          settings.rootFolderId,
          getMachineTitle(record),
          record.driveFolderId
        );
        enriched = {
          ...record,
          driveFolderId: folders.folderId,
          beforeFolderId: folders.beforeFolderId,
          afterFolderId: folders.afterFolderId,
          values: { ...record.values, driveFolderId: folders.folderId },
        };
      } catch (err) {
        console.warn('Could not auto-create Drive folder:', err);
      }
    }

    const nextMachines = isNew
      ? [enriched, ...machines]
      : machines.map((m) => (m.id === enriched.id ? enriched : m));

    setMachines(nextMachines);
    setPendingSync(true);
    if (accessToken && settings.spreadsheetId) {
      await pushToGoogleSheets(accessToken, settings.spreadsheetId, {
        machines: nextMachines,
        columns,
        statuses,
      });
    }
  };

  const handleUpdateMachine = (updated: MachineRecord) => {
    const nextMachines = machines.map((m) => (m.id === updated.id ? updated : m));
    setMachines(nextMachines);
    setPendingSync(true);
    if (accessToken && settings.spreadsheetId) {
      pushToGoogleSheets(accessToken, settings.spreadsheetId, {
        machines: nextMachines,
        columns,
        statuses,
      });
    }
  };

  const handleInlineStatusChange = (machineId: string, newStatus: string) => {
    const target = machines.find((m) => m.id === machineId);
    if (!target) return;
    handleUpdateMachine({
      ...target,
      status: newStatus,
      values: { ...target.values, status: newStatus },
      updatedAt: new Date().toISOString(),
      history: [
        {
          id: `h_${Date.now()}`,
          action: `${lang === 'fa' ? 'تغییر وضعیت به' : 'Status ->'} ${newStatus}`,
          timestamp: new Date().toISOString(),
        },
        ...(target.history || []),
      ],
    });
  };

  const handleBulkStatusChange = (ids: string[], newStatus: string) => {
    const idSet = new Set(ids);
    const nextMachines = machines.map((m) =>
      idSet.has(m.id)
        ? {
            ...m,
            status: newStatus,
            values: { ...m.values, status: newStatus },
            updatedAt: new Date().toISOString(),
          }
        : m
    );
    setMachines(nextMachines);
    setPendingSync(true);
    if (accessToken && settings.spreadsheetId) {
      pushToGoogleSheets(accessToken, settings.spreadsheetId, {
        machines: nextMachines,
        columns,
        statuses,
      });
    }
  };

  const handleConfirmDeleteMachines = () => {
    if (!deleteConfirmIds || deleteConfirmIds.length === 0) return;
    const idSet = new Set(deleteConfirmIds);
    const nextMachines = machines.filter((m) => !idSet.has(m.id));
    setMachines(nextMachines);
    if (profileMachineId && idSet.has(profileMachineId)) {
      setProfileMachineId(null);
    }
    setDeleteConfirmIds(null);
    setPendingSync(true);
    if (accessToken && settings.spreadsheetId) {
      pushToGoogleSheets(accessToken, settings.spreadsheetId, {
        machines: nextMachines,
        columns,
        statuses,
      });
    }
  };

  const handleBulkImport = async (imported: MachineRecord[]) => {
    let enriched = imported;
    if (accessToken && settings.rootFolderId) {
      enriched = await Promise.all(
        imported.map(async (m) => {
          try {
            const folders = await ensureMachineFolders(
              accessToken,
              settings.rootFolderId,
              getMachineTitle(m)
            );
            return {
              ...m,
              driveFolderId: folders.folderId,
              beforeFolderId: folders.beforeFolderId,
              afterFolderId: folders.afterFolderId,
              values: { ...m.values, driveFolderId: folders.folderId },
            };
          } catch {
            return m;
          }
        })
      );
    }

    const nextMachines = [...enriched, ...machines];
    setMachines(nextMachines);
    setPendingSync(true);
    if (accessToken && settings.spreadsheetId) {
      await pushToGoogleSheets(accessToken, settings.spreadsheetId, {
        machines: nextMachines,
        columns,
        statuses,
      });
    }
    showToast(`${enriched.length} ${t.dashboard.units}`);
  };

  const handleRestoreBackup = (payload: BackupPayload, mode: 'replace' | 'merge') => {
    if (mode === 'replace') {
      setMachines(payload.machines || []);
      if (payload.columns?.length) setColumns(payload.columns);
      if (payload.statuses?.length) setStatuses(payload.statuses);
    } else {
      const existingIds = new Set(machines.map((m) => m.id));
      const additions = (payload.machines || []).filter((m) => !existingIds.has(m.id));
      setMachines([...additions, ...machines]);
    }
    setPendingSync(true);
    showToast(t.settings.settingsSaved);
  };

  const activeProfileMachine = machines.find((m) => m.id === profileMachineId) || null;

  const navItems: Array<{ id: ActivePage; label: string; icon: React.ReactNode }> = [
    { id: 'dashboard', label: t.nav.dashboard, icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'machines', label: t.nav.machines, icon: <Cpu className="w-4 h-4" /> },
    { id: 'settings', label: t.nav.settings, icon: <SettingsIcon className="w-4 h-4" /> },
  ];

  const renderUtilityButtons = () => (
    <div className="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onClick={() =>
          setSettings((s) => ({ ...s, language: s.language === 'fa' ? 'en' : 'fa' }))
        }
        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        title={t.settings.languageLabel}
      >
        <Languages className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() =>
          setSettings((s) => ({
            ...s,
            themeMode: s.themeMode === 'dark' ? 'light' : 'dark',
          }))
        }
        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        title={t.settings.themeMode}
      >
        {settings.themeMode === 'dark' ? (
          <Sun className="w-4 h-4" />
        ) : (
          <Moon className="w-4 h-4" />
        )}
      </button>

      {accessToken ? (
        <button
          type="button"
          onClick={() => pushToGoogleSheets()}
          disabled={syncState === 'syncing'}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">
            {syncState === 'syncing' ? t.auth.syncing : t.auth.synced}
          </span>
        </button>
      ) : (
        <GoogleSignInButton label={t.auth.signInWithGoogle} onClick={handleGoogleSignIn} />
      )}
    </div>
  );

  const renderMainContent = () => (
    <div className="space-y-5">
      {!accessToken && (
        <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="text-xs">
            <span className="font-bold text-slate-900 dark:text-white">{t.auth.localModeTitle}</span>
            <span className="text-slate-500 dark:text-slate-400 ms-2">{t.auth.localModeDesc}</span>
          </div>
          <GoogleSignInButton label={t.auth.signInWithGoogle} onClick={handleGoogleSignIn} />
        </div>
      )}

      {activePage === 'dashboard' && (
        <DashboardView
          machines={machines}
          statuses={statuses}
          lang={lang}
          currency={settings.currency}
          loading={!cacheHydrated}
          onSelectMachine={(m) => setProfileMachineId(m.id)}
          onViewAllMachines={() => setActivePage('machines')}
          onAddMachine={() => {
            setEditingMachine(null);
            setIsFormOpen(true);
          }}
        />
      )}

      {activePage === 'machines' && (
        <MachinesView
          machines={machines}
          columns={columns}
          statuses={statuses}
          lang={lang}
          currency={settings.currency}
          defaultViewMode={settings.layoutMode === 'sidebar' ? 'table' : 'card'}
          cardSize={settings.cardSize || 'md'}
          listDisplayMode={settings.listDisplayMode || 'paginated'}
          pageSize={settings.pageSize || 9}
          loading={!cacheHydrated}
          onSelectMachine={(m) => setProfileMachineId(m.id)}
          onAddMachine={() => {
            setEditingMachine(null);
            setIsFormOpen(true);
          }}
          onOpenImport={() => setIsImportOpen(true)}
          onShareMachine={(m) => setShareTarget({ machine: m, images: m.localImages || [] })}
          onInlineStatusChange={handleInlineStatusChange}
          onBulkStatusChange={handleBulkStatusChange}
          onDeleteMachines={(ids) => setDeleteConfirmIds(ids)}
          onChangeCardSize={(cardSize) => setSettings((s) => ({ ...s, cardSize }))}
          onChangeListDisplayMode={(listDisplayMode) =>
            setSettings((s) => ({ ...s, listDisplayMode }))
          }
          onChangePageSize={(pageSize) => setSettings((s) => ({ ...s, pageSize }))}
        />
      )}

      {activePage === 'settings' && (
        <SettingsView
          settings={settings}
          columns={columns}
          statuses={statuses}
          machines={machines}
          user={user}
          accessToken={accessToken}
          syncState={syncState}
          lang={lang}
          onUpdateSettings={setSettings}
          onUpdateColumns={(next) => {
            setColumns(next);
            setPendingSync(true);
          }}
          onUpdateStatuses={(next) => {
            setStatuses(next);
            setPendingSync(true);
          }}
          onRestoreData={handleRestoreBackup}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleLogout={handleGoogleLogout}
          onSyncNow={() => pushToGoogleSheets()}
          onCreateSpreadsheet={async () => {
            if (!accessToken) return;
            const res = await findOrCreateSpreadsheet(accessToken);
            setSettings((s) => ({
              ...s,
              spreadsheetId: res.spreadsheetId,
              spreadsheetName: res.spreadsheetName,
            }));
            await pushToGoogleSheets(accessToken, res.spreadsheetId);
          }}
          onSelectSpreadsheet={async (id, name) => {
            if (!accessToken) return;
            setSettings((s) => ({ ...s, spreadsheetId: id, spreadsheetName: name }));
            const remote = await loadSheetData(accessToken, id, columns, statuses);
            setColumns(remote.columns);
            setStatuses(remote.statuses);
            if (remote.machines) setMachines(remote.machines);
            showToast(t.auth.synced);
          }}
          onToast={showToast}
        />
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* LAYOUT 1: SIDEBAR WORKSPACE */}
      {settings.layoutMode === 'sidebar' && (
        <div className="min-h-screen flex">
          <aside className="hidden md:flex w-60 shrink-0 flex-col justify-between bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800 p-4 no-print">
            <div className="space-y-6">
              <div className="px-2 py-1">
                <span className="text-base font-bold text-slate-900 dark:text-white whitespace-nowrap">
                  {t.appName}
                </span>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActivePage(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      activePage === item.id
                        ? 'bg-accent-600 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
              </nav>
            </div>

            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 px-2">
              {isOnline ? (accessToken ? t.auth.synced : t.auth.localModeTitle) : t.auth.offline}
            </div>
          </aside>

          <div className="flex-1 flex flex-col min-w-0">
            <header className="h-14 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 no-print">
              <div className="flex items-center gap-4 md:hidden">
                <span className="text-sm font-bold whitespace-nowrap">{t.appShortName}</span>
                <nav className="flex items-center gap-2">
                  {navItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActivePage(item.id)}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                        activePage === item.id
                          ? 'bg-accent-600 text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </nav>
              </div>
              <div className="hidden md:block text-xs font-medium text-slate-500 dark:text-slate-400">
                {navItems.find((n) => n.id === activePage)?.label}
              </div>
              {renderUtilityButtons()}
            </header>

            <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto">
              {renderMainContent()}
            </main>
          </div>
        </div>
      )}

      {/* LAYOUT 2: TOP NAVIGATION + CARD GRID */}
      {settings.layoutMode === 'topnav' && (
        <div className="min-h-screen flex flex-col">
          <header className="h-16 px-4 sm:px-8 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-8 no-print">
            <span className="text-base font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0">
              {t.appName}
            </span>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 transition-colors ${
                    activePage === item.id
                      ? 'text-accent-600 dark:text-accent-200 font-bold border-b-2 border-accent-600'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>

            {renderUtilityButtons()}
          </header>

          <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">{renderMainContent()}</main>
        </div>
      )}

      {/* LAYOUT 3: COMPACT + MOBILE BOTTOM BAR */}
      {settings.layoutMode === 'compact' && (
        <div className="min-h-screen flex flex-col pb-16 sm:pb-0">
          <header className="h-14 px-4 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 no-print">
            <span className="text-sm font-bold whitespace-nowrap shrink-0">{t.appName}</span>
            <nav className="hidden sm:flex items-center gap-4 text-xs font-semibold">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  className={`px-3 py-1.5 rounded-lg whitespace-nowrap ${
                    activePage === item.id
                      ? 'bg-accent-600 text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
            {renderUtilityButtons()}
          </header>

          <main className="flex-1 p-4 max-w-6xl w-full mx-auto">{renderMainContent()}</main>

          {/* Compact Mobile Bottom Bar (<15% viewport height) */}
          <nav className="sm:hidden fixed bottom-0 inset-x-0 h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 grid grid-cols-4 z-30 no-print">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${
                  activePage === item.id ? 'text-accent-600' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setEditingMachine(null);
                setIsFormOpen(true);
              }}
              className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-accent-600"
            >
              <Plus className="w-4 h-4" />
              <span className="truncate">{t.nav.addMachine}</span>
            </button>
          </nav>
        </div>
      )}

      {/* Machine Profile Drawer */}
      {activeProfileMachine && (
        <MachineProfileDrawer
          machine={activeProfileMachine}
          columns={columns}
          statuses={statuses}
          lang={lang}
          currency={settings.currency}
          accessToken={accessToken}
          rootFolderId={settings.rootFolderId}
          onClose={() => setProfileMachineId(null)}
          onEdit={(m) => {
            setEditingMachine(m);
            setIsFormOpen(true);
          }}
          onDelete={(id) => setDeleteConfirmIds([id])}
          onShare={(m, imgs) => setShareTarget({ machine: m, images: imgs })}
          onUpdateMachine={handleUpdateMachine}
          onToast={showToast}
        />
      )}

      {/* Add / Edit Machine Modal */}
      {isFormOpen && (
        <MachineFormModal
          machine={editingMachine}
          columns={columns}
          statuses={statuses}
          lang={lang}
          accessToken={accessToken}
          onClose={() => {
            setIsFormOpen(false);
            setEditingMachine(null);
          }}
          onSave={handleSaveMachine}
        />
      )}

      {/* Bulk Excel Import Modal */}
      {isImportOpen && (
        <ExcelImportModal
          columns={columns}
          statuses={statuses}
          existingMachines={machines}
          lang={lang}
          onClose={() => setIsImportOpen(false)}
          onImport={handleBulkImport}
        />
      )}

      {/* Share Wizard Modal */}
      {shareTarget && (
        <ShareWizardModal
          machine={shareTarget.machine}
          images={shareTarget.images}
          columns={columns}
          statuses={statuses}
          settings={settings}
          lang={lang}
          accessToken={accessToken}
          onClose={() => setShareTarget(null)}
          onSaveTemplate={(tpl) =>
            setSettings((s) => ({
              ...s,
              shareTemplates: { ...s.shareTemplates, [lang]: tpl },
            }))
          }
          onToast={showToast}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={Boolean(deleteConfirmIds && deleteConfirmIds.length > 0)}
        title={t.machines.confirmDeleteTitle}
        description={
          deleteConfirmIds?.length === 1
            ? t.machines.confirmDeleteSingle.replace(
                '{name}',
                getMachineTitle(machines.find((m) => m.id === deleteConfirmIds[0]) || machines[0])
              )
            : t.machines.confirmDeleteBulk.replace(
                '{count}',
                String(deleteConfirmIds?.length || 0)
              )
        }
        confirmLabel={t.machines.delete}
        cancelLabel={t.common.cancel}
        destructive
        onConfirm={handleConfirmDeleteMachines}
        onCancel={() => setDeleteConfirmIds(null)}
      />

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed bottom-5 end-5 z-50 max-w-sm px-4 py-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xl flex items-center gap-3 text-xs font-semibold no-print">
          <Check className="w-4 h-4 text-emerald-400 dark:text-emerald-600 shrink-0" />
          <span>{toast}</span>
          <button type="button" onClick={() => setToast('')} className="opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
