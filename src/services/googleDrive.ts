import type { DriveImage } from '../types';
import { googleApiFetch } from './googleAuth';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

function sanitizeFolderName(name: string): string {
  return (name || 'Machine')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/'/g, '')
    .trim()
    .slice(0, 80);
}

async function findFolderByName(
  token: string,
  name: string,
  parentId?: string
): Promise<string | null> {
  const safeName = name.replace(/'/g, "\\'");
  const parentFilter = parentId ? ` and '${parentId}' in parents` : '';
  const q = encodeURIComponent(
    `name='${safeName}' and mimeType='application/vnd.google-apps.folder' and trashed=false${parentFilter}`
  );
  const res = await googleApiFetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id,name)&pageSize=5`, token);
  const data = await res.json();
  return data.files?.[0]?.id || null;
}

async function createFolder(token: string, name: string, parentId?: string): Promise<string> {
  const body: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    body.parents = [parentId];
  }
  const res = await googleApiFetch(DRIVE_FILES_API, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return data.id;
}

export async function ensureRootFolder(
  token: string,
  preferredRootId?: string
): Promise<{ rootFolderId: string; backupsFolderId: string }> {
  let rootFolderId = preferredRootId || '';

  if (rootFolderId) {
    try {
      await googleApiFetch(`${DRIVE_FILES_API}/${rootFolderId}?fields=id,name,trashed`, token);
    } catch {
      rootFolderId = '';
    }
  }

  if (!rootFolderId) {
    rootFolderId = (await findFolderByName(token, 'RCGapp')) || (await createFolder(token, 'RCGapp'));
  }

  const backupsFolderId =
    (await findFolderByName(token, 'Backups', rootFolderId)) ||
    (await createFolder(token, 'Backups', rootFolderId));

  return { rootFolderId, backupsFolderId };
}

export async function ensureMachineFolders(
  token: string,
  rootFolderId: string,
  machineModel: string,
  existingFolderId?: string
): Promise<{ folderId: string; beforeFolderId: string; afterFolderId: string }> {
  let folderId = existingFolderId || '';
  const folderName = sanitizeFolderName(machineModel || 'Machine');

  if (folderId) {
    try {
      await googleApiFetch(`${DRIVE_FILES_API}/${folderId}?fields=id,trashed`, token);
    } catch {
      folderId = '';
    }
  }

  if (!folderId) {
    folderId =
      (await findFolderByName(token, folderName, rootFolderId)) ||
      (await createFolder(token, folderName, rootFolderId));
  }

  const beforeFolderId =
    (await findFolderByName(token, 'Before Overhaul', folderId)) ||
    (await createFolder(token, 'Before Overhaul', folderId));

  const afterFolderId =
    (await findFolderByName(token, 'After Overhaul', folderId)) ||
    (await createFolder(token, 'After Overhaul', folderId));

  return { folderId, beforeFolderId, afterFolderId };
}

async function listImagesInFolder(
  token: string,
  folderId: string,
  category: 'before' | 'after'
): Promise<DriveImage[]> {
  if (!folderId) return [];
  const q = encodeURIComponent(
    `'${folderId}' in parents and trashed=false and mimeType contains 'image/'`
  );
  const res = await googleApiFetch(
    `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,thumbnailLink,webViewLink,webContentLink,createdTime)&orderBy=createdTime desc&pageSize=100`,
    token
  );
  const data = await res.json();
  return (data.files || []).map((f: Record<string, string>) => ({
    id: f.id,
    name: f.name,
    category,
    thumbnailLink: f.thumbnailLink ? f.thumbnailLink.replace('=s220', '=s800') : undefined,
    webViewLink: f.webViewLink,
    webContentLink: f.webContentLink,
    createdTime: f.createdTime,
  }));
}

export async function listMachineImages(
  token: string,
  beforeFolderId?: string,
  afterFolderId?: string
): Promise<DriveImage[]> {
  const [before, after] = await Promise.all([
    beforeFolderId ? listImagesInFolder(token, beforeFolderId, 'before') : Promise.resolve([]),
    afterFolderId ? listImagesInFolder(token, afterFolderId, 'after') : Promise.resolve([]),
  ]);
  return [...after, ...before];
}

export async function uploadImageToDrive(
  token: string,
  folderId: string,
  fileName: string,
  blob: Blob,
  category: 'before' | 'after'
): Promise<DriveImage> {
  const metadata = {
    name: fileName,
    parents: [folderId],
    mimeType: blob.type || 'image/jpeg',
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob);

  const res = await googleApiFetch(
    `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,thumbnailLink,webViewLink,webContentLink,createdTime`,
    token,
    {
      method: 'POST',
      body: form,
    }
  );
  const f = await res.json();
  return {
    id: f.id,
    name: f.name,
    category,
    thumbnailLink: f.thumbnailLink ? f.thumbnailLink.replace('=s220', '=s800') : undefined,
    webViewLink: f.webViewLink,
    webContentLink: f.webContentLink,
    createdTime: f.createdTime,
  };
}

export async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await googleApiFetch(`${DRIVE_FILES_API}/${fileId}`, token, {
    method: 'DELETE',
  });
}

export async function setFilesPublicReadable(
  token: string,
  fileIds: string[]
): Promise<Array<{ id: string; webViewLink: string }>> {
  const results: Array<{ id: string; webViewLink: string }> = [];
  for (const id of fileIds) {
    await googleApiFetch(`${DRIVE_FILES_API}/${id}/permissions`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'anyone' }),
    });
    const fileRes = await googleApiFetch(`${DRIVE_FILES_API}/${id}?fields=id,webViewLink`, token);
    const fileData = await fileRes.json();
    results.push({ id, webViewLink: fileData.webViewLink || `https://drive.google.com/file/d/${id}/view` });
  }
  return results;
}

export async function uploadBackupToDrive(
  token: string,
  backupsFolderId: string,
  fileName: string,
  jsonContent: string
): Promise<{ id: string; webViewLink?: string }> {
  const metadata = {
    name: fileName,
    parents: [backupsFolderId],
    mimeType: 'application/json',
  };

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', new Blob([jsonContent], { type: 'application/json' }));

  const res = await googleApiFetch(
    `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,webViewLink`,
    token,
    {
      method: 'POST',
      body: form,
    }
  );
  return await res.json();
}

export function extractDriveFolderId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  const folderUrlMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderUrlMatch) return folderUrlMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (idParamMatch) return idParamMatch[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
  return null;
}

export async function browseDriveDirectoryFolder(
  token: string,
  folderId: string,
  parentPath = ''
): Promise<{
  id: string;
  name: string;
  path: string;
  subfolders: Array<{ id: string; name: string; path: string }>;
  files: Array<{
    id: string;
    name: string;
    path: string;
    mimeType: string;
    isImage: boolean;
    size?: number;
    previewUrl?: string;
    driveId: string;
  }>;
}> {
  const metaRes = await googleApiFetch(`${DRIVE_FILES_API}/${folderId}?fields=id,name`, token);
  const meta = await metaRes.json();
  const folderName = meta.name || folderId;
  const currentPath = parentPath ? `${parentPath}/${folderName}` : folderName;

  const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
  const listRes = await googleApiFetch(
    `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,mimeType,size,thumbnailLink,webViewLink,webContentLink)&orderBy=folder,name&pageSize=200`,
    token
  );
  const data = await listRes.json();
  const entries: Array<Record<string, string>> = data.files || [];

  const subfolders: Array<{ id: string; name: string; path: string }> = [];
  const files: Array<{
    id: string;
    name: string;
    path: string;
    mimeType: string;
    isImage: boolean;
    size?: number;
    previewUrl?: string;
    driveId: string;
  }> = [];

  for (const item of entries) {
    if (item.mimeType === 'application/vnd.google-apps.folder') {
      subfolders.push({
        id: item.id,
        name: item.name,
        path: `${currentPath}/${item.name}`,
      });
    } else {
      const isImage =
        (item.mimeType || '').startsWith('image/') ||
        /\.(jpg|jpeg|png|webp|gif|bmp|svg|jfif)$/i.test(item.name || '');
      files.push({
        id: item.id,
        name: item.name,
        path: `${currentPath}/${item.name}`,
        mimeType: item.mimeType || 'application/octet-stream',
        isImage,
        size: item.size ? Number(item.size) : undefined,
        previewUrl: item.thumbnailLink
          ? item.thumbnailLink.replace('=s220', '=s1000')
          : item.webContentLink || item.webViewLink,
        driveId: item.id,
      });
    }
  }

  return {
    id: folderId,
    name: folderName,
    path: currentPath,
    subfolders,
    files,
  };
}

