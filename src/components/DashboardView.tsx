import React, { useMemo } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { Plus, ArrowUpRight, ArrowUpLeft, Wrench } from 'lucide-react';
import type { CurrencyCode, Language, MachineRecord, StatusDef } from '../types';
import { getT } from '../i18n/translations';
import {
  formatCurrency,
  formatDate,
  getMachineTitle,
  getStatusBadgeClasses,
  getStatusLabel,
} from '../utils/formatters';

interface DashboardViewProps {
  machines: MachineRecord[];
  statuses: StatusDef[];
  lang: Language;
  currency: CurrencyCode;
  loading?: boolean;
  onSelectMachine: (machine: MachineRecord) => void;
  onViewAllMachines: () => void;
  onAddMachine: () => void;
}

const CHART_COLORS = ['#059669', '#d97706', '#64748b', '#2563eb', '#7c3aed', '#e11d48'];

export const DashboardView: React.FC<DashboardViewProps> = ({
  machines,
  statuses,
  lang,
  currency,
  loading = false,
  onSelectMachine,
  onViewAllMachines,
  onAddMachine,
}) => {
  const t = getT(lang);
  const rtl = lang === 'fa';

  const stats = useMemo(() => {
    const total = machines.length;
    const ready = machines.filter((m) => m.status === 'ready').length;
    const overhaul = machines.filter((m) => m.status === 'in_overhaul').length;
    const sold = machines.filter((m) => m.status === 'sold').length;
    const readyValue = machines
      .filter((m) => m.status !== 'sold')
      .reduce((acc, m) => {
        const price = Number(String(m.values.salePrice || 0).replace(/,/g, ''));
        return acc + (Number.isNaN(price) ? 0 : price);
      }, 0);

    return { total, ready, overhaul, sold, readyValue };
  }, [machines]);

  const statusChartData = useMemo(() => {
    return statuses
      .map((s) => ({
        name: lang === 'fa' ? s.labelFa : s.labelEn,
        value: machines.filter((m) => m.status === s.key).length,
      }))
      .filter((item) => item.value > 0);
  }, [machines, statuses, lang]);

  const typeChartData = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of machines) {
      const rawType = String(m.values.machineType || (lang === 'fa' ? 'سایر' : 'Other'));
      const cleanLabel = rawType.includes('|')
        ? (lang === 'fa' ? rawType.split('|')[1] : rawType.split('|')[0]).trim()
        : rawType;
      map.set(cleanLabel, (map.get(cleanLabel) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [machines, lang]);

  const recentMachines = useMemo(() => {
    return [...machines]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 5);
  }, [machines]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-24 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
          <div className="h-72 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {t.dashboard.title}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{t.dashboard.subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onAddMachine}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-accent-600 hover:bg-accent-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{t.nav.addMachine}</span>
        </button>
      </div>

      {/* 4 KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.totalMachines}</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-2 tabular-nums">
            {stats.total}
          </p>
        </div>

        <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.readyForSale}</p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-2 tabular-nums">
            {stats.ready}
          </p>
        </div>

        <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.inOverhaul}</p>
          <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 mt-2 tabular-nums">
            {stats.overhaul}
          </p>
        </div>

        <div className="p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.inventoryValue}</p>
          <p className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white mt-2 tabular-nums truncate">
            {formatCurrency(stats.readyValue, currency, lang, '0')}
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t.dashboard.byType}
          </h2>
          {typeChartData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-400">
              {t.dashboard.noData}
            </div>
          ) : (
            <div className="h-64" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={typeChartData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" fill="rgb(var(--accent-500))" radius={[6, 6, 0, 0]} barSize={34} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t.dashboard.byStatus}
          </h2>
          {statusChartData.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-400">
              {t.dashboard.noData}
            </div>
          ) : (
            <div className="h-64 flex flex-col sm:flex-row items-center gap-4" dir="ltr">
              <div className="w-full sm:w-3/5 h-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={statusChartData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={84}
                      paddingAngle={3}
                    >
                      {statusChartData.map((_, idx) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full sm:w-2/5 space-y-2.5 px-2" dir={rtl ? 'rtl' : 'ltr'}>
                {statusChartData.map((entry, idx) => (
                  <div key={entry.name} className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                      />
                      <span className="text-slate-700 dark:text-slate-300 truncate">{entry.name}</span>
                    </div>
                    <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      {entry.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Recent Additions */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t.dashboard.recentAdditions}
          </h2>
          <button
            type="button"
            onClick={onViewAllMachines}
            className="inline-flex items-center gap-1 text-xs font-semibold text-accent-600 hover:text-accent-700 dark:text-accent-200 whitespace-nowrap"
          >
            <span>{t.dashboard.viewAll}</span>
            {rtl ? <ArrowUpLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
          </button>
        </div>

        {recentMachines.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            {t.dashboard.noData}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {recentMachines.map((machine) => {
              const statusObj = statuses.find((s) => s.key === machine.status);
              const badgeClass = getStatusBadgeClasses(statusObj?.color);
              return (
                <button
                  key={machine.id}
                  type="button"
                  onClick={() => onSelectMachine(machine)}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-start"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    {machine.coverImageUrl ? (
                      <img
                        src={machine.coverImageUrl}
                        alt={getMachineTitle(machine)}
                        referrerPolicy="no-referrer"
                        className="w-11 h-11 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                        <Wrench className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {getMachineTitle(machine)}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                        {machine.id} · {String(machine.values.year || '—')} ·{' '}
                        {formatDate(machine.createdAt, lang)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="hidden sm:inline text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
                      {formatCurrency(machine.values.salePrice, currency, lang, t.machines.noPrice)}
                    </span>
                    <span className={`px-2.5 py-1 text-xs font-medium rounded-md border ${badgeClass}`}>
                      {getStatusLabel(machine.status, statuses, lang)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
