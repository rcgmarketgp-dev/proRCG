import type { DirectoryFileItem, DirectoryFolderNode } from '../types';
import { compressImageFile } from './imageTools';

const IMAGE_RE = /\.(jpg|jpeg|png|webp|gif|bmp|jfif|svg)$/i;
const DB_NAME = 'RCGMachineDirHandlesDB';
const STORE_NAME = 'handles';

interface StoredHandleRecord {
  handle: FileSystemDirectoryHandle;
  name: string;
}

function openHandlesDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function saveMachineDirHandle(
  machineId: string,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  const db = await openHandlesDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ handle, name: handle.name }, machineId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getMachineDirHandle(
  machineId: string
): Promise<FileSystemDirectoryHandle | null> {
  const db = await openHandlesDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(machineId);
      req.onsuccess = () => {
        const rec = req.result as StoredHandleRecord | undefined;
        resolve(rec?.handle || null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function isImageFileName(name: string, mime = ''): boolean {
  return mime.startsWith('image/') || IMAGE_RE.test(name);
}

export async function buildTreeFromDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  basePath = ''
): Promise<DirectoryFolderNode> {
  const currentPath = basePath ? `${basePath}/${dirHandle.name}` : dirHandle.name;
  const subfolders: DirectoryFolderNode[] = [];
  const files: DirectoryFileItem[] = [];

  for await (const [name, entry] of (
    dirHandle as FileSystemDirectoryHandle & {
      entries: () => AsyncIterable<[string, FileSystemHandle]>;
    }
  ).entries()) {
    if (entry.kind === 'directory') {
      const subNode = await buildTreeFromDirectoryHandle(
        entry as FileSystemDirectoryHandle,
        currentPath
      );
      subfolders.push(subNode);
    } else if (entry.kind === 'file') {
      const file = await (entry as FileSystemFileHandle).getFile();
      const isImage = isImageFileName(file.name, file.type);
      files.push({
        id: `${currentPath}/${file.name}`,
        name: file.name,
        path: `${currentPath}/${file.name}`,
        mimeType: file.type || 'application/octet-stream',
        isImage,
        size: file.size,
        previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        file,
      });
    }
  }

  subfolders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));

  return {
    id: currentPath,
    name: dirHandle.name,
    path: currentPath,
    subfolders,
    files,
    loaded: true,
  };
}

export function buildTreeFromFileList(fileList: FileList): DirectoryFolderNode | null {
  const filesArray = Array.from(fileList);
  if (filesArray.length === 0) return null;

  const firstRel = filesArray[0].webkitRelativePath || filesArray[0].name;
  const rootName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Selected Folder';

  const root: DirectoryFolderNode = {
    id: rootName,
    name: rootName,
    path: rootName,
    subfolders: [],
    files: [],
    loaded: true,
  };

  const folderMap = new Map<string, DirectoryFolderNode>();
  folderMap.set(rootName, root);

  const ensureFolder = (parts: string[]): DirectoryFolderNode => {
    let parent = root;
    let accum = rootName;
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      accum = `${accum}/${part}`;
      let node = folderMap.get(accum);
      if (!node) {
        node = {
          id: accum,
          name: part,
          path: accum,
          subfolders: [],
          files: [],
          loaded: true,
        };
        folderMap.set(accum, node);
        parent.subfolders.push(node);
      }
      parent = node;
    }
    return parent;
  };

  for (const file of filesArray) {
    const relPath = file.webkitRelativePath || `${rootName}/${file.name}`;
    const segments = relPath.split('/').filter(Boolean);
    const dirParts = segments.length > 1 ? segments.slice(0, -1) : [rootName];
    const folderNode = ensureFolder(dirParts);
    const isImage = isImageFileName(file.name, file.type);

    folderNode.files.push({
      id: relPath,
      name: file.name,
      path: relPath,
      mimeType: file.type || 'application/octet-stream',
      isImage,
      size: file.size,
      previewUrl: isImage ? URL.createObjectURL(file) : undefined,
      file,
    });
  }

  const sortNode = (node: DirectoryFolderNode) => {
    node.subfolders.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.name.localeCompare(b.name));
    node.subfolders.forEach(sortNode);
  };
  sortNode(root);

  return root;
}

export function collectAllFilesRecursive(node: DirectoryFolderNode): DirectoryFileItem[] {
  const result = [...node.files];
  for (const sub of node.subfolders) {
    result.push(...collectAllFilesRecursive(sub));
  }
  return result;
}

export async function preparePreviewUrlsFromDirectoryItems(
  items: DirectoryFileItem[]
): Promise<string[]> {
  const urls: string[] = [];
  for (const item of items) {
    if (!item.isImage) continue;
    if (item.file) {
      const { dataUrl } = await compressImageFile(item.file, 1100, 0.78);
      urls.push(dataUrl);
    } else if (item.previewUrl) {
      urls.push(item.previewUrl);
    }
  }
  return urls;
}
