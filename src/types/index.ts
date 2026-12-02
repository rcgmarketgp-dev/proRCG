export type Language = 'fa' | 'en';
export type ThemeMode = 'light' | 'dark' | 'system';
export type ColorTheme = 'blue' | 'emerald' | 'amber' | 'violet' | 'wood';
export type LayoutMode = 'sidebar' | 'topnav' | 'compact';
export type CurrencyCode = 'TOMAN' | 'RIAL' | 'USD' | 'EUR';
export type CardSize = 'sm' | 'md' | 'lg';
export type ListDisplayMode = 'paginated' | 'all';

export type ColumnType = 'text' | 'number' | 'date' | 'dropdown' | 'checkbox' | 'link';

export interface ColumnDef {
  id: string;
  key: string;
  labelFa: string;
  labelEn: string;
  type: ColumnType;
  visible: boolean;
  required?: boolean;
  order: number;
  options?: string[];
  isSystem?: boolean;
  isKeySpec?: boolean;
}

export type StatusColor = 'amber' | 'emerald' | 'slate' | 'blue' | 'rose' | 'violet';

export interface StatusDef {
  id: string;
  key: string;
  labelFa: string;
  labelEn: string;
  color: StatusColor;
  isDefault?: boolean;
}

export interface MachineNote {
  id: string;
  text: string;
  createdAt: string;
  author?: string;
}

export interface HistoryEntry {
  id: string;
  action: string;
  timestamp: string;
  details?: string;
}

export interface DriveImage {
  id: string;
  name: string;
  category: 'before' | 'after';
  thumbnailLink?: string;
  webViewLink?: string;
  webContentLink?: string;
  localDataUrl?: string;
  createdTime?: string;
}

export interface DirectoryFileItem {
  id: string;
  name: string;
  path: string;
  mimeType: string;
  isImage: boolean;
  size?: number;
  previewUrl?: string;
  file?: File;
  driveId?: string;
}

export interface DirectoryFolderNode {
  id: string;
  name: string;
  path: string;
  subfolders: DirectoryFolderNode[];
  files: DirectoryFileItem[];
  loaded?: boolean;
}

export interface MachineRecord {
  id: string;
  values: Record<string, string | number | boolean>;
  status: string;
  coverImageId?: string;
  coverImageUrl?: string;
  previewImages?: string[];
  photoDirectoryPath?: string;
  driveFolderId?: string;
  beforeFolderId?: string;
  afterFolderId?: string;
  createdAt: string;
  updatedAt: string;
  notes: MachineNote[];
  history: HistoryEntry[];
  localImages?: DriveImage[];
}

export interface AppSettings {
  language: Language;
  themeMode: ThemeMode;
  colorTheme: ColorTheme;
  layoutMode: LayoutMode;
  spreadsheetId: string;
  spreadsheetName: string;
  rootFolderId: string;
  clientIdOverride: string;
  companyName: string;
  companyPhone: string;
  companyAddress: string;
  companyWebsite: string;
  companyLogoUrl: string;
  currency: CurrencyCode;
  cardSize?: CardSize;
  listDisplayMode?: ListDisplayMode;
  pageSize?: number;
  lastBackupAt?: string;
  shareTemplates: {
    fa: string;
    en: string;
  };
}

export type SyncState = 'idle' | 'syncing' | 'synced' | 'offline' | 'pending' | 'error';

export type ActivePage = 'dashboard' | 'machines' | 'settings';

export interface GoogleUserInfo {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
}

export interface BackupPayload {
  app: 'RCG_MACHINE_MANAGER';
  version: string;
  exportedAt: string;
  machines: MachineRecord[];
  columns: ColumnDef[];
  statuses: StatusDef[];
  settings: Partial<AppSettings>;
}
