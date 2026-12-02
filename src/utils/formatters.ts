import type { CurrencyCode, Language, MachineRecord, StatusColor, StatusDef } from '../types';

export function formatCurrency(
  amount: unknown,
  currency: CurrencyCode,
  lang: Language,
  fallback = ''
): string {
  if (amount === undefined || amount === null || amount === '') return fallback;
  const num = Number(String(amount).replace(/,/g, ''));
  if (Number.isNaN(num) || num <= 0) return fallback || String(amount);

  const locale = lang === 'fa' ? 'fa-IR' : 'en-US';
  const formatted = new Intl.NumberFormat(locale).format(num);

  switch (currency) {
    case 'TOMAN':
      return lang === 'fa' ? `${formatted} تومان` : `${formatted} Toman`;
    case 'RIAL':
      return lang === 'fa' ? `${formatted} ریال` : `${formatted} IRR`;
    case 'USD':
      return `$${new Intl.NumberFormat('en-US').format(num)}`;
    case 'EUR':
      return `€${new Intl.NumberFormat('en-US').format(num)}`;
  }
}

export function formatDate(isoOrDate: string, lang: Language): string {
  if (!isoOrDate) return '—';
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return isoOrDate;
  return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatDateTime(iso: string, lang: Language): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getMachineTitle(machine: MachineRecord): string {
  const brand = String(machine.values.brand || '').trim();
  const model = String(machine.values.model || '').trim();
  if (brand && model) return `${brand} ${model}`;
  return brand || model || machine.id;
}

export function getStatusLabel(statusKey: string, statuses: StatusDef[], lang: Language): string {
  const found = statuses.find((s) => s.key === statusKey);
  if (!found) return statusKey;
  return lang === 'fa' ? found.labelFa : found.labelEn;
}

export function getStatusBadgeClasses(color: StatusColor | undefined): string {
  switch (color) {
    case 'emerald':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60';
    case 'amber':
      return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60';
    case 'blue':
      return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60';
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60';
    case 'violet':
      return 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60';
    case 'slate':
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
  }
}
