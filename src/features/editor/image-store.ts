/**
 * Local pasted/dropped image pipeline for the Writing Room & in-page post editor.
 * Compresses raster screenshots to lightweight WebP in the browser, persists them in IndexedDB
 * for instant zero-latency preview across reloads, and exports only referenced images on publish.
 */

export interface StagedImageRecord {
  publicPath: string;
  repoPath: string;
  mime: string;
  blob: Blob;
  objectUrl: string;
}

const DB_NAME = 'chifan-editor-images';
const STORE_NAME = 'staged';
const memoryStore = new Map<string, StagedImageRecord>();
let hydrated = false;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'publicPath' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function sanitizeSegment(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'draft';
}

export async function compressImageFile(file: File, maxWidth = 2000, quality = 0.86): Promise<{ blob: Blob; ext: string }> {
  // Preserve animated GIFs and vector SVGs verbatim.
  if (file.type === 'image/gif') return { blob: file, ext: 'gif' };
  if (file.type === 'image/svg+xml') return { blob: file, ext: 'svg' };

  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    const ext = file.type.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'png';
    return { blob: file, ext };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return { blob: file, ext: 'png' };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const webp = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (webp && webp.size > 0) return { blob: webp, ext: 'webp' };
  } catch {
    // Fall back to the original file if decoding or WebP encoding fails.
  }

  const fallbackExt =
    file.name
      .split('.')
      .pop()
      ?.toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'png';
  return { blob: file, ext: fallbackExt };
}

export async function hydrateStagedImages(): Promise<void> {
  if (hydrated) return;
  hydrated = true;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result ?? []) as Array<{ publicPath: string; repoPath: string; mime: string; blob: Blob }>;
        for (const row of rows) {
          if (row.publicPath && row.blob && !memoryStore.has(row.publicPath)) {
            memoryStore.set(row.publicPath, {
              ...row,
              objectUrl: URL.createObjectURL(row.blob),
            });
          }
        }
        resolve();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function stagePastedImage(
  file: File,
  slugHint: string,
): Promise<{ publicPath: string; repoPath: string; objectUrl: string; markdown: string }> {
  await hydrateStagedImages();
  const { blob, ext } = await compressImageFile(file);
  const folder = sanitizeSegment(slugHint);
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  const filename = `${stamp}-${rand}.${ext}`;
  const publicPath = `/img/posts/${folder}/${filename}`;
  const repoPath = `public${publicPath}`;
  const objectUrl = URL.createObjectURL(blob);

  const record: StagedImageRecord = {
    publicPath,
    repoPath,
    mime: blob.type || `image/${ext}`,
    blob,
    objectUrl,
  };
  memoryStore.set(publicPath, record);

  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ publicPath, repoPath, mime: record.mime, blob });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  const alt = file.name && !/^image\./i.test(file.name) ? file.name.replace(/\.[^.]+$/, '') : '图片';
  return { publicPath, repoPath, objectUrl, markdown: `![${alt}](${publicPath})` };
}

export function resolveStagedImageUrl(publicPath: string): string | null {
  return memoryStore.get(publicPath)?.objectUrl ?? null;
}

export function getStagedImageMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [key, value] of memoryStore.entries()) {
    map[key] = value.objectUrl;
  }
  return map;
}

/** Extract `/img/posts/...` paths referenced in markdown or frontmatter cover. */
export function extractReferencedImagePaths(source: string): string[] {
  const found = new Set<string>();
  const regex = /\/img\/posts\/[a-zA-Z0-9._/-]+/g;
  for (const match of source.matchAll(regex)) {
    found.add(match[0]);
  }
  return [...found];
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('图片编码失败'));
    reader.readAsDataURL(blob);
  });
}

export async function collectStagedImageUploads(
  source: string,
): Promise<Array<{ publicPath: string; repoPath: string; base64: string }>> {
  await hydrateStagedImages();
  const referenced = extractReferencedImagePaths(source);
  const uploads: Array<{ publicPath: string; repoPath: string; base64: string }> = [];
  for (const publicPath of referenced) {
    const record = memoryStore.get(publicPath);
    if (!record) continue;
    uploads.push({
      publicPath,
      repoPath: record.repoPath,
      base64: await blobToBase64(record.blob),
    });
  }
  return uploads;
}

export async function clearStagedImages(publicPaths: readonly string[]): Promise<void> {
  if (!publicPaths.length) return;
  for (const publicPath of publicPaths) {
    const record = memoryStore.get(publicPath);
    if (record) {
      URL.revokeObjectURL(record.objectUrl);
      memoryStore.delete(publicPath);
    }
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const path of publicPaths) store.delete(path);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Rewrite staged `/img/posts/...` URLs inside rendered preview HTML or markdown to live blob URLs. */
export function rewriteStagedImageUrls(input: string, urlMap: Record<string, string>): string {
  const entries = Object.entries(urlMap);
  if (!entries.length) return input;
  let output = input;
  for (const [publicPath, blobUrl] of entries) {
    if (output.includes(publicPath)) {
      output = output.replaceAll(publicPath, blobUrl);
    }
  }
  return output;
}
