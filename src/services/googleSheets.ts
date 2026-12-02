import type { ColumnDef, MachineRecord, StatusDef } from '../types';
import { googleApiFetch } from './googleAuth';

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const DRIVE_API = 'https://www.googleapis.com/drive/v3/files';

export interface SpreadsheetSummary {
  id: string;
  name: string;
  modifiedTime?: string;
}

export async function listUserSpreadsheets(token: string): Promise<SpreadsheetSummary[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
  );
  const res = await googleApiFetch(
    `${DRIVE_API}?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=25`,
    token
  );
  const data = await res.json();
  return data.files || [];
}

async function ensureRequiredTabs(token: string, spreadsheetId: string): Promise<string[]> {
  const metaRes = await googleApiFetch(
    `${SHEETS_API}/${spreadsheetId}?fields=sheets.properties.title`,
    token
  );
  const meta = await metaRes.json();
  const titles: string[] = (meta.sheets || []).map(
    (s: { properties?: { title?: string } }) => s.properties?.title || ''
  );

  const requests: Array<{ addSheet: { properties: { title: string } } }> = [];
  if (!titles.includes('Machines')) {
    requests.push({ addSheet: { properties: { title: 'Machines' } } });
  }
  if (!titles.includes('Config')) {
    requests.push({ addSheet: { properties: { title: 'Config' } } });
  }

  if (requests.length > 0) {
    await googleApiFetch(`${SHEETS_API}/${spreadsheetId}:batchUpdate`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    });
  }

  return titles;
}

export async function findOrCreateSpreadsheet(
  token: string,
  preferredId?: string
): Promise<{ spreadsheetId: string; spreadsheetName: string; isNew: boolean }> {
  if (preferredId) {
    try {
      const checkRes = await googleApiFetch(
        `${SHEETS_API}/${preferredId}?fields=spreadsheetId,properties.title`,
        token
      );
      const existing = await checkRes.json();
      await ensureRequiredTabs(token, existing.spreadsheetId);
      return {
        spreadsheetId: existing.spreadsheetId,
        spreadsheetName: existing.properties?.title || 'RCG Machines DB',
        isNew: false,
      };
    } catch {
      // Fall through to search/create if preferredId is unavailable
    }
  }

  const q = encodeURIComponent(
    "name='RCG Machines DB' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
  );
  const searchRes = await googleApiFetch(
    `${DRIVE_API}?q=${q}&fields=files(id,name)&pageSize=5`,
    token
  );
  const searchData = await searchRes.json();
  if (searchData.files && searchData.files.length > 0) {
    const found = searchData.files[0];
    await ensureRequiredTabs(token, found.id);
    return {
      spreadsheetId: found.id,
      spreadsheetName: found.name,
      isNew: false,
    };
  }

  // Create fresh RCG Machines DB spreadsheet
  const createRes = await googleApiFetch(SHEETS_API, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { title: 'RCG Machines DB' },
      sheets: [
        { properties: { title: 'Machines', gridProperties: { frozenRowCount: 1 } } },
        { properties: { title: 'Config' } },
      ],
    }),
  });
  const created = await createRes.json();
  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetName: created.properties?.title || 'RCG Machines DB',
    isNew: true,
  };
}

export async function loadSheetData(
  token: string,
  spreadsheetId: string,
  fallbackColumns: ColumnDef[],
  fallbackStatuses: StatusDef[]
): Promise<{
  columns: ColumnDef[];
  statuses: StatusDef[];
  machines: MachineRecord[] | null;
}> {
  await ensureRequiredTabs(token, spreadsheetId);

  const res = await googleApiFetch(
    `${SHEETS_API}/${spreadsheetId}/values:batchGet?ranges=${encodeURIComponent('Config!A1:D10')}&ranges=${encodeURIComponent('Machines!A1:ZZ2000')}`,
    token
  );
  const data = await res.json();
  const valueRanges = data.valueRanges || [];
  const configValues: string[][] = valueRanges[0]?.values || [];
  const machineValues: string[][] = valueRanges[1]?.values || [];

  let columns = fallbackColumns;
  let statuses = fallbackStatuses;

  for (const row of configValues) {
    if (row[0] === 'COLUMNS_JSON' && row[1]) {
      try {
        const parsed = JSON.parse(row[1]);
        if (Array.isArray(parsed) && parsed.length > 0) columns = parsed;
      } catch {
        // ignore parse error
      }
    }
    if (row[0] === 'STATUSES_JSON' && row[1]) {
      try {
        const parsed = JSON.parse(row[1]);
        if (Array.isArray(parsed) && parsed.length > 0) statuses = parsed;
      } catch {
        // ignore parse error
      }
    }
  }

  if (machineValues.length <= 1) {
    return { columns, statuses, machines: null };
  }

  const headers = machineValues[0];
  const rows = machineValues.slice(1);
  const sortedCols = [...columns].sort((a, b) => a.order - b.order);

  const machines: MachineRecord[] = rows
    .filter((r) => r.some((cell) => String(cell || '').trim() !== ''))
    .map((row, rowIndex) => {
      const values: Record<string, string | number | boolean> = {};
      let status = 'ready';
      let coverImageId = '';
      let coverImageUrl = '';
      let photoDirectoryPath = '';
      let previewImages: string[] = [];
      let driveFolderId = '';
      let beforeFolderId = '';
      let afterFolderId = '';
      let createdAt = new Date().toISOString();
      let updatedAt = createdAt;
      let notes: MachineRecord['notes'] = [];
      let history: MachineRecord['history'] = [];

      headers.forEach((header, idx) => {
        const cell = row[idx] ?? '';
        if (header === '__coverImageId') coverImageId = cell;
        else if (header === '__coverImageUrl') coverImageUrl = cell;
        else if (header === '__photoDirectoryPath') photoDirectoryPath = cell;
        else if (header === '__previewImagesJson' && cell) {
          try {
            const parsed = JSON.parse(cell);
            if (Array.isArray(parsed)) previewImages = parsed;
          } catch {
            previewImages = [];
          }
        }
        else if (header === '__beforeFolderId') beforeFolderId = cell;
        else if (header === '__afterFolderId') afterFolderId = cell;
        else if (header === '__createdAt' && cell) createdAt = cell;
        else if (header === '__updatedAt' && cell) updatedAt = cell;
        else if (header === '__notesJson' && cell) {
          try {
            notes = JSON.parse(cell);
          } catch {
            notes = [];
          }
        } else if (header === '__historyJson' && cell) {
          try {
            history = JSON.parse(cell);
          } catch {
            history = [];
          }
        } else {
          const matchedCol = sortedCols.find(
            (c) => c.key === header || c.labelEn === header || c.labelFa === header
          );
          if (matchedCol) {
            if (matchedCol.type === 'number') {
              const num = Number(String(cell).replace(/,/g, ''));
              values[matchedCol.key] = cell === '' || Number.isNaN(num) ? '' : num;
            } else if (matchedCol.type === 'checkbox') {
              values[matchedCol.key] = cell === 'TRUE' || cell === 'true' || cell === '1';
            } else {
              values[matchedCol.key] = cell;
            }
            if (matchedCol.key === 'status' && cell) status = cell;
            if (matchedCol.key === 'driveFolderId' && cell) driveFolderId = cell;
          } else {
            values[header] = cell;
          }
        }
      });

      const id = String(values.id || `RCG-${100 + rowIndex}`);
      values.id = id;
      values.status = status;
      values.driveFolderId = driveFolderId || String(values.driveFolderId || '');

      return {
        id,
        values,
        status,
        coverImageId: coverImageId || undefined,
        coverImageUrl: coverImageUrl || undefined,
        photoDirectoryPath: photoDirectoryPath || undefined,
        previewImages: previewImages.length > 0 ? previewImages : undefined,
        driveFolderId: driveFolderId || undefined,
        beforeFolderId: beforeFolderId || undefined,
        afterFolderId: afterFolderId || undefined,
        createdAt,
        updatedAt,
        notes,
        history,
      };
    });

  return { columns, statuses, machines };
}

export async function syncAllToSheet(
  token: string,
  spreadsheetId: string,
  columns: ColumnDef[],
  statuses: StatusDef[],
  machines: MachineRecord[]
): Promise<void> {
  await ensureRequiredTabs(token, spreadsheetId);

  const sortedCols = [...columns].sort((a, b) => a.order - b.order);
  const headers = [
    ...sortedCols.map((c) => c.key),
    '__coverImageId',
    '__coverImageUrl',
    '__photoDirectoryPath',
    '__previewImagesJson',
    '__beforeFolderId',
    '__afterFolderId',
    '__createdAt',
    '__updatedAt',
    '__notesJson',
    '__historyJson',
  ];

  const machineRows = machines.map((m) => [
    ...sortedCols.map((c) => {
      if (c.key === 'id') return m.id;
      if (c.key === 'status') return m.status;
      if (c.key === 'driveFolderId') return m.driveFolderId || '';
      const val = m.values[c.key];
      if (typeof val === 'boolean') return val ? 'TRUE' : 'FALSE';
      return val ?? '';
    }),
    m.coverImageId || '',
    m.coverImageUrl && !m.coverImageUrl.startsWith('data:') ? m.coverImageUrl : '',
    m.photoDirectoryPath || '',
    JSON.stringify((m.previewImages || []).filter((u) => !u.startsWith('data:'))),
    m.beforeFolderId || '',
    m.afterFolderId || '',
    m.createdAt,
    m.updatedAt,
    JSON.stringify(m.notes || []),
    JSON.stringify(m.history || []),
  ]);

  const configRows = [
    ['KEY', 'VALUE', 'UPDATED_AT'],
    ['COLUMNS_JSON', JSON.stringify(sortedCols), new Date().toISOString()],
    ['STATUSES_JSON', JSON.stringify(statuses), new Date().toISOString()],
  ];

  // Clear existing ranges cleanly before writing to prevent stale trailing rows
  await googleApiFetch(`${SHEETS_API}/${spreadsheetId}/values:batchClear`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ranges: ['Machines!A:ZZ', 'Config!A:D'] }),
  });

  await googleApiFetch(`${SHEETS_API}/${spreadsheetId}/values:batchUpdate`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: [
        { range: 'Config!A1', values: configRows },
        { range: 'Machines!A1', values: [headers, ...machineRows] },
      ],
    }),
  });
}
