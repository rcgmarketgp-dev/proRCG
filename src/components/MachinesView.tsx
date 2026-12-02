import React, { useMemo, useState } from 'react';
import {
  Search,
  LayoutGrid,
  Table as TableIcon,
  Plus,
  FileSpreadsheet,
  Download,
  Share2,
  Trash2,
  Printer,
  Wrench,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
} from 'lucide-react';
import type {
  CardSize,
  ColumnDef,
  CurrencyCode,
  Language,
  ListDisplayMode,
  MachineRecord,
  StatusDef,
} from '../types';
import { getT } from '../i18n/translations';
import {
  formatCurrency,
  getMachineTitle,
  getStatusBadgeClasses,
  getStatusLabel,
} from '../utils/formatters';
import { exportMachinesToExcel } from '../utils/excelExport';

interface MachinesViewProps {
  machines: MachineRecord[];
  columns: ColumnDef[];
  statuses: StatusDef[];
  lang: Language;
  currency: CurrencyCode;
  defaultViewMode?: 'card' | 'table';
  cardSize?: CardSize;
  listDisplayMode?: ListDisplayMode;
  pageSize?: number;
  loading?: boolean;
  onSelectMachine: (machine: MachineRecord) => void;
  onAddMachine: () => void;
  onOpenImport: () => void;
  onShareMachine: (machine: MachineRecord) => void;
  onInlineStatusChange: (machineId: string, newStatus: string) => void;
  onBulkStatusChange: (ids: string[], newStatus: string) => void;
  onDeleteMachines: (ids: string[]) => void;
  onChangeCardSize?: (size: CardSize) => void;
  onChangeListDisplayMode?: (mode: ListDisplayMode) => void;
  onChangePageSize?: (size: number) => void;
}

const PAGE_SIZE_OPTIONS = [6, 9, 18, 36];

export const MachinesView: React.FC<MachinesViewProps> = ({
  machines,
  columns,
  statuses,
  lang,
  currency,
  defaultViewMode = 'card',
  cardSize: cardSizeProp = 'md',
  listDisplayMode: listDisplayModeProp = 'paginated',
  pageSize: pageSizeProp = 9,
  loading = false,
  onSelectMachine,
  onAddMachine,
  onOpenImport,
  onShareMachine,
  onInlineStatusChange,
  onBulkStatusChange,
  onDeleteMachines,
  onChangeCardSize,
  onChangeListDisplayMode,
  onChangePageSize,
}) => {
  const t = getT(lang);
  const rtl = lang === 'fa';

  const [viewMode, setViewMode] = useState<'card' | 'table'>(defaultViewMode);
  const [localCardSize, setLocalCardSize] = useState<CardSize>(cardSizeProp);
  const [localDisplayMode, setLocalDisplayMode] = useState<ListDisplayMode>(listDisplayModeProp);
  const [localPageSize, setLocalPageSize] = useState<number>(pageSizeProp);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [brandFilter, setBrandFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'priceDesc' | 'priceAsc' | 'yearDesc' | 'brandAsc'>('newest');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [cardSlideIdx, setCardSlideIdx] = useState<Record<string, number>>({});

  const currentCardSize = onChangeCardSize ? cardSizeProp : localCardSize;
  const currentDisplayMode = onChangeListDisplayMode ? listDisplayModeProp : localDisplayMode;
  const currentPageSize = onChangePageSize ? pageSizeProp : localPageSize;

  const handleSetCardSize = (size: CardSize) => {
    setLocalCardSize(size);
    onChangeCardSize?.(size);
  };

  const handleSetDisplayMode = (mode: ListDisplayMode) => {
    setLocalDisplayMode(mode);
    setPage(1);
    onChangeListDisplayMode?.(mode);
  };

  const handleSetPageSize = (size: number) => {
    setLocalPageSize(size);
    setPage(1);
    onChangePageSize?.(size);
  };

  const uniqueTypes = useMemo(() => {
    const set = new Set<string>();
    machines.forEach((m) => {
      if (m.values.machineType) set.add(String(m.values.machineType));
    });
    return Array.from(set).sort();
  }, [machines]);

  const uniqueBrands = useMemo(() => {
    const set = new Set<string>();
    machines.forEach((m) => {
      if (m.values.brand) set.add(String(m.values.brand));
    });
    return Array.from(set).sort();
  }, [machines]);

  const filteredMachines = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = machines.filter((m) => {
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && String(m.values.machineType || '') !== typeFilter) return false;
      if (brandFilter !== 'ALL' && String(m.values.brand || '') !== brandFilter) return false;

      if (q) {
        const haystack = [
          m.id,
          ...Object.values(m.values).map((v) => String(v ?? '')),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'priceDesc') {
        return Number(b.values.salePrice || 0) - Number(a.values.salePrice || 0);
      }
      if (sortBy === 'priceAsc') {
        return Number(a.values.salePrice || 0) - Number(b.values.salePrice || 0);
      }
      if (sortBy === 'yearDesc') {
        return Number(b.values.year || 0) - Number(a.values.year || 0);
      }
      if (sortBy === 'brandAsc') {
        return String(a.values.brand || '').localeCompare(String(b.values.brand || ''));
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [machines, search, statusFilter, typeFilter, brandFilter, sortBy]);

  const effectivePageSize = currentPageSize > 0 ? currentPageSize : 9;
  const totalPages =
    currentDisplayMode === 'all'
      ? 1
      : Math.max(1, Math.ceil(filteredMachines.length / effectivePageSize));
  const safePage = Math.min(page, totalPages);
  const displayedMachines =
    currentDisplayMode === 'all'
      ? filteredMachines
      : filteredMachines.slice((safePage - 1) * effectivePageSize, safePage * effectivePageSize);

  const visibleTableCols = useMemo(
    () =>
      [...columns]
        .filter((c) => c.visible && c.key !== 'driveFolderId')
        .sort((a, b) => a.order - b.order)
        .slice(0, 7),
    [columns]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = (checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      displayedMachines.forEach((m) => {
        if (checked) next.add(m.id);
        else next.delete(m.id);
      });
      return next;
    });
  };

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setTypeFilter('ALL');
    setBrandFilter('ALL');
    setPage(1);
  };

  const selectedMachinesList = useMemo(
    () => machines.filter((m) => selectedIds.has(m.id)),
    [machines, selectedIds]
  );

  return (
    <div className="space-y-5">
      {/* Page Title & Top Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {t.machines.title}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {filteredMachines.length} / {machines.length} {t.dashboard.units}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>{t.nav.importExcel}</span>
          </button>

          <button
            type="button"
            onClick={() => exportMachinesToExcel(filteredMachines, columns, statuses, lang, 'xlsx')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-slate-500" />
            <span>{t.machines.exportExcel}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
          >
            <Printer className="w-4 h-4 text-slate-500" />
            <span>{t.machines.printList}</span>
          </button>

          <button
            type="button"
            onClick={onAddMachine}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t.nav.addMachine}</span>
          </button>
        </div>
      </div>

      {/* Filters & View Toggle Bar */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 no-print">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t.machines.searchPlaceholder}
              className="w-full ps-10 pe-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent-500/40"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="ALL">{t.machines.allStatuses}</option>
              {statuses.map((s) => (
                <option key={s.key} value={s.key}>
                  {lang === 'fa' ? s.labelFa : s.labelEn}
                </option>
              ))}
            </select>

            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[170px]"
            >
              <option value="ALL">{t.machines.allTypes}</option>
              {uniqueTypes.map((tp) => (
                <option key={tp} value={tp}>
                  {tp}
                </option>
              ))}
            </select>

            <select
              value={brandFilter}
              onChange={(e) => {
                setBrandFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="ALL">{t.machines.allBrands}</option>
              {uniqueBrands.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="newest">{t.machines.sortNewest}</option>
              <option value="priceDesc">{t.machines.sortPriceDesc}</option>
              <option value="priceAsc">{t.machines.sortPriceAsc}</option>
              <option value="yearDesc">{t.machines.sortYearDesc}</option>
              <option value="brandAsc">{t.machines.sortBrandAsc}</option>
            </select>

            <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setViewMode('card')}
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'card'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
                title={t.machines.cardView}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`p-1.5 rounded-md transition-colors ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
                title={t.machines.tableView}
              >
                <TableIcon className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Display Mode (Paginated / Show All) & Card Size Bar */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => handleSetDisplayMode('paginated')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  currentDisplayMode === 'paginated'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.machines.displayPaginated}
              </button>
              <button
                type="button"
                onClick={() => handleSetDisplayMode('all')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  currentDisplayMode === 'all'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.machines.displayAll}
              </button>
            </div>

            {currentDisplayMode === 'paginated' && (
              <select
                value={effectivePageSize}
                onChange={(e) => handleSetPageSize(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 tabular-nums"
              >
                {PAGE_SIZE_OPTIONS.map((count) => (
                  <option key={count} value={count}>
                    {t.machines.perPage.replace('{count}', String(count))}
                  </option>
                ))}
              </select>
            )}
          </div>

          {viewMode === 'card' && (
            <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              {(
                [
                  { id: 'sm', label: t.machines.cardSizeSm },
                  { id: 'md', label: t.machines.cardSizeMd },
                  { id: 'lg', label: t.machines.cardSizeLg },
                ] as const
              ).map((sz) => (
                <button
                  key={sz.id}
                  type="button"
                  onClick={() => handleSetCardSize(sz.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    currentCardSize === sz.id
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sz.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Bulk Action Bar */}
        {selectedIds.size > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold text-accent-600 dark:text-accent-200 tabular-nums">
              {t.machines.selectedCount.replace('{count}', String(selectedIds.size))}
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    onBulkStatusChange(Array.from(selectedIds), e.target.value);
                    setSelectedIds(new Set());
                    e.target.value = '';
                  }
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                <option value="">{t.machines.bulkStatus}...</option>
                {statuses.map((s) => (
                  <option key={s.key} value={s.key}>
                    {lang === 'fa' ? s.labelFa : s.labelEn}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() =>
                  exportMachinesToExcel(selectedMachinesList, columns, statuses, lang, 'xlsx')
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t.machines.bulkExport}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onDeleteMachines(Array.from(selectedIds));
                  setSelectedIds(new Set());
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t.machines.bulkDelete}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-80 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : displayedMachines.length === 0 ? (
        /* Empty State */
        <div className="p-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center mx-auto text-slate-400">
            <Wrench className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-slate-900 dark:text-white">{t.machines.noResults}</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
            {t.machines.noResultsHint}
          </p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t.machines.resetFilters}
            </button>
            <button
              type="button"
              onClick={onAddMachine}
              className="px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold"
            >
              {t.nav.addMachine}
            </button>
          </div>
        </div>
      ) : viewMode === 'card' ? (
        /* Card Grid */
        <div
          className={
            currentCardSize === 'sm'
              ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5'
              : currentCardSize === 'lg'
                ? 'grid grid-cols-1 lg:grid-cols-2 gap-6'
                : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5'
          }
        >
          {displayedMachines.map((machine) => {
            const statusObj = statuses.find((s) => s.key === machine.status);
            const statusBadgeClass = getStatusBadgeClasses(statusObj?.color);
            const checked = selectedIds.has(machine.id);
            const isSmall = currentCardSize === 'sm';
            const isLarge = currentCardSize === 'lg';
            const cardPhotos =
              machine.previewImages && machine.previewImages.length > 0
                ? machine.previewImages
                : machine.coverImageUrl
                  ? [machine.coverImageUrl]
                  : [];
            const activeIdx =
              cardPhotos.length > 0 ? (cardSlideIdx[machine.id] || 0) % cardPhotos.length : 0;
            const activePhoto = cardPhotos[activeIdx];

            return (
              <div
                key={machine.id}
                className={`rounded-xl bg-white dark:bg-slate-900 border transition-colors overflow-hidden flex flex-col ${
                  checked
                    ? 'border-accent-500 ring-1 ring-accent-500/40'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {/* Cover & Multi-Preview Photos */}
                <div
                  onClick={() => onSelectMachine(machine)}
                  className={`relative bg-slate-100 dark:bg-slate-800 cursor-pointer overflow-hidden group ${
                    isSmall || isLarge ? 'aspect-[16/10]' : 'aspect-[4/3]'
                  }`}
                >
                  {activePhoto ? (
                    <img
                      src={activePhoto}
                      alt={getMachineTitle(machine)}
                      referrerPolicy="no-referrer"
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                      <Wrench className={isSmall ? 'w-6 h-6' : 'w-8 h-8'} />
                      <span className="text-xs">{t.machines.noPhoto}</span>
                    </div>
                  )}

                  <label
                    onClick={(e) => e.stopPropagation()}
                    className={`absolute rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700 cursor-pointer no-print ${
                      isSmall ? 'top-2 start-2 p-1' : 'top-3 start-3 p-1.5'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(machine.id)}
                      className={`${isSmall ? 'w-3.5 h-3.5' : 'w-4 h-4'} rounded accent-accent-600 block`}
                    />
                  </label>

                  {cardPhotos.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCardSlideIdx((prev) => ({
                            ...prev,
                            [machine.id]: (activeIdx - 1 + cardPhotos.length) % cardPhotos.length,
                          }));
                        }}
                        className="absolute start-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/55 hover:bg-black/80 text-white opacity-0 group-hover:opacity-100 transition-opacity no-print"
                        aria-label="Previous photo"
                      >
                        {rtl ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronLeft className="w-4 h-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCardSlideIdx((prev) => ({
                            ...prev,
                            [machine.id]: (activeIdx + 1) % cardPhotos.length,
                          }));
                        }}
                        className="absolute end-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/55 hover:bg-black/80 text-white opacity-0 group-hover:opacity-100 transition-opacity no-print"
                        aria-label="Next photo"
                      >
                        {rtl ? (
                          <ChevronLeft className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </button>
                      <span className="absolute bottom-2 end-2 px-2 py-0.5 rounded-md bg-black/70 text-[11px] font-medium text-white tabular-nums">
                        {activeIdx + 1} / {cardPhotos.length}
                      </span>
                    </>
                  )}
                </div>

                {cardPhotos.length > 1 && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className={`bg-slate-50 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 flex items-center overflow-x-auto no-print ${
                      isSmall ? 'px-2 py-1.5 gap-1' : isLarge ? 'px-4 py-2.5 gap-2' : 'px-3 py-2 gap-1.5'
                    }`}
                  >
                    {cardPhotos.map((thumb, idx) => (
                      <button
                        key={`${machine.id}-thumb-${idx}`}
                        type="button"
                        onClick={() =>
                          setCardSlideIdx((prev) => ({ ...prev, [machine.id]: idx }))
                        }
                        className={`rounded overflow-hidden border shrink-0 transition-all ${
                          isSmall ? 'w-8 h-6' : isLarge ? 'w-14 h-10' : 'w-11 h-8'
                        } ${
                          idx === activeIdx
                            ? 'border-accent-500 ring-1 ring-accent-500/50'
                            : 'border-slate-200 dark:border-slate-700 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <img
                          src={thumb}
                          alt={`${getMachineTitle(machine)} ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                )}

                {/* Card Body */}
                <div
                  className={`flex-1 flex flex-col justify-between ${
                    isSmall ? 'p-3 gap-2.5' : isLarge ? 'p-5 gap-4' : 'p-4 gap-4'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectMachine(machine)}
                        className={`font-bold text-slate-900 dark:text-white hover:text-accent-600 dark:hover:text-accent-200 text-start transition-colors ${
                          isSmall ? 'text-sm line-clamp-1' : isLarge ? 'text-lg' : 'text-base'
                        }`}
                      >
                        {getMachineTitle(machine)}
                      </button>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                        {machine.id}
                      </span>
                    </div>

                    {/* Unboxed Metadata Line */}
                    <p
                      className={`text-slate-500 dark:text-slate-400 truncate tabular-nums ${
                        isSmall ? 'text-[11px]' : 'text-xs'
                      }`}
                    >
                      {[
                        machine.values.machineType
                          ? String(machine.values.machineType).split('|')[lang === 'fa' ? 1 : 0]?.trim() ||
                            String(machine.values.machineType)
                          : '',
                        machine.values.year ? String(machine.values.year) : '',
                        machine.values.powerKw ? `${machine.values.powerKw} kW` : '',
                        !isSmall && machine.values.location ? String(machine.values.location) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>

                    {!isSmall && machine.values.workingDimensions && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 tabular-nums pt-1">
                        {String(machine.values.workingDimensions)}
                      </p>
                    )}

                    {isLarge && machine.values.conditionNotes && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed pt-0.5">
                        {String(machine.values.conditionNotes)}
                      </p>
                    )}

                    {!isSmall && machine.photoDirectoryPath && (
                      <p
                        dir="ltr"
                        className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400 truncate max-w-full pt-0.5"
                        title={machine.photoDirectoryPath}
                      >
                        <FolderOpen className="w-3 h-3 shrink-0" />
                        <span className="truncate">{machine.photoDirectoryPath}</span>
                      </p>
                    )}
                  </div>

                  {/* Price & Inline Status */}
                  <div
                    className={`border-t border-slate-100 dark:border-slate-800 ${
                      isSmall ? 'pt-2.5 space-y-2' : 'pt-3 space-y-3'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`font-bold text-slate-900 dark:text-white tabular-nums ${
                          isSmall ? 'text-xs' : isLarge ? 'text-base' : 'text-sm'
                        }`}
                      >
                        {formatCurrency(machine.values.salePrice, currency, lang, t.machines.noPrice)}
                      </span>

                      <select
                        value={machine.status}
                        onChange={(e) => onInlineStatusChange(machine.id, e.target.value)}
                        className={`rounded-md font-semibold border cursor-pointer focus:outline-none ${
                          isSmall ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
                        } ${statusBadgeClass}`}
                      >
                        {statuses.map((s) => (
                          <option key={s.key} value={s.key} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                            {lang === 'fa' ? s.labelFa : s.labelEn}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between gap-2 no-print">
                      <button
                        type="button"
                        onClick={() => onSelectMachine(machine)}
                        className={`flex-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap ${
                          isSmall ? 'py-1 px-2 text-[11px]' : isLarge ? 'py-2 px-4 text-xs' : 'py-1.5 px-3 text-xs'
                        }`}
                      >
                        {t.machines.viewProfile}
                      </button>
                      <button
                        type="button"
                        onClick={() => onShareMachine(machine)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent-600 hover:bg-accent-700 text-white font-semibold transition-colors whitespace-nowrap ${
                          isSmall ? 'py-1 px-2 text-[11px]' : isLarge ? 'py-2 px-4 text-xs' : 'py-1.5 px-3 text-xs'
                        }`}
                        title={t.machines.share}
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        {!isSmall && <span>{t.machines.share}</span>}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Table View */
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-start border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-3 w-10 no-print">
                    <input
                      type="checkbox"
                      checked={
                        displayedMachines.length > 0 &&
                        displayedMachines.every((m) => selectedIds.has(m.id))
                      }
                      onChange={(e) => toggleSelectPage(e.target.checked)}
                      className="w-4 h-4 rounded"
                    />
                  </th>
                  {visibleTableCols.map((col) => (
                    <th key={col.id} className="py-3 px-3 font-semibold whitespace-nowrap text-start">
                      {lang === 'fa' ? col.labelFa : col.labelEn}
                    </th>
                  ))}
                  <th className="py-3 px-3 font-semibold text-end whitespace-nowrap no-print">
                    {t.common.actions}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {displayedMachines.map((machine) => {
                  const statusObj = statuses.find((s) => s.key === machine.status);
                  const statusBadgeClass = getStatusBadgeClasses(statusObj?.color);

                  return (
                    <tr
                      key={machine.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-2.5 px-3 no-print">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(machine.id)}
                          onChange={() => toggleSelect(machine.id)}
                          className="w-4 h-4 rounded"
                        />
                      </td>
                      {visibleTableCols.map((col) => {
                        if (col.key === 'status') {
                          return (
                            <td key={col.id} className="py-2.5 px-3 whitespace-nowrap">
                              <select
                                value={machine.status}
                                onChange={(e) => onInlineStatusChange(machine.id, e.target.value)}
                                className={`px-2 py-1 rounded-md text-xs font-semibold border cursor-pointer ${statusBadgeClass}`}
                              >
                                {statuses.map((s) => (
                                  <option key={s.key} value={s.key} className="bg-white dark:bg-slate-900 text-slate-900 dark:text-white">
                                    {lang === 'fa' ? s.labelFa : s.labelEn}
                                  </option>
                                ))}
                              </select>
                            </td>
                          );
                        }
                        if (col.key === 'salePrice' || col.key === 'purchasePrice') {
                          return (
                            <td
                              key={col.id}
                              onClick={() => onSelectMachine(machine)}
                              className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-800 dark:text-slate-200 tabular-nums cursor-pointer"
                            >
                              {formatCurrency(machine.values[col.key], currency, lang, '—')}
                            </td>
                          );
                        }
                        const rawVal = col.key === 'id' ? machine.id : machine.values[col.key];
                        return (
                          <td
                            key={col.id}
                            onClick={() => onSelectMachine(machine)}
                            className="py-2.5 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300 tabular-nums cursor-pointer max-w-[200px] truncate"
                          >
                            {typeof rawVal === 'boolean'
                              ? rawVal
                                ? t.form.yes
                                : t.form.no
                              : String(rawVal ?? '—')}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-3 whitespace-nowrap text-end no-print">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onShareMachine(machine)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-accent-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                            title={t.machines.share}
                          >
                            <Share2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteMachines([machine.id])}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                            title={t.machines.delete}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination or Show-All Summary */}
      {currentDisplayMode === 'paginated' && totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-slate-500 dark:text-slate-400 no-print">
          <span className="tabular-nums">
            {t.machines.page} {safePage} {t.machines.of} {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSetDisplayMode('all')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium whitespace-nowrap"
            >
              {t.machines.displayAll}
            </button>
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              {rtl ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
              <span>{t.machines.prev}</span>
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
            >
              <span>{t.machines.next}</span>
              {rtl ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      {currentDisplayMode === 'all' && filteredMachines.length > effectivePageSize && (
        <div className="flex items-center justify-between gap-3 pt-2 text-xs text-slate-500 dark:text-slate-400 no-print">
          <span className="tabular-nums">
            {t.machines.showingAll.replace('{count}', String(filteredMachines.length))}
          </span>
          <button
            type="button"
            onClick={() => handleSetDisplayMode('paginated')}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium whitespace-nowrap"
          >
            {t.machines.displayPaginated}
          </button>
        </div>
      )}
    </div>
  );
};
