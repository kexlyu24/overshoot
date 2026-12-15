/**
 * Disk tier of the preview cache (After Effects "Disk Cache"): compressed frames stored in the
 * browser's Origin Private File System, so cached compositions survive reloads. Frames are grouped
 * by a content key (see compositionCacheKey) and the least recently used compositions are evicted
 * when the disk budget is exceeded.
 */

/** Minimal file operations, so tests can run against memory instead of OPFS. */
export interface DiskCacheBackend {
  readIndex(): Promise<string | null>;
  writeIndex(json: string): Promise<void>;
  listFrames(key: string): Promise<number[]>;
  readFrame(key: string, frame: number): Promise<Blob | null>;
  writeFrame(key: string, frame: number, data: Blob): Promise<void>;
  deleteKey(key: string): Promise<void>;
  deleteAll(): Promise<void>;
}

interface IndexEntry {
  bytes: number;
  lastUsed: number;
}

const INDEX_VERSION = 1;
const INDEX_FLUSH_EVERY = 24;

export class DiskFrameCache {
  private readonly entries = new Map<string, IndexEntry>();
  private readonly frames = new Map<string, Set<number>>();
  private readonly ready: Promise<void>;
  private unsavedWrites = 0;

  constructor(
    private readonly backend: DiskCacheBackend,
    private budget: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.ready = this.loadIndex();
  }

  /** Lists the frames stored for a composition key and marks it recently used. */
  async open(key: string): Promise<ReadonlySet<number>> {
    await this.ready;
    let set = this.frames.get(key);
    if (!set) {
      set = new Set(this.entries.has(key) ? await this.backend.listFrames(key) : []);
      this.frames.set(key, set);
    }
    this.touch(key);
    return set;
  }

  /** Frames of a key opened earlier (synchronous, for playback). */
  available(key: string): ReadonlySet<number> | undefined {
    return this.frames.get(key);
  }

  async read(key: string, frame: number): Promise<Blob | null> {
    await this.ready;
    if (!this.frames.get(key)?.has(frame)) return null;
    return this.backend.readFrame(key, frame);
  }

  /** Stores a frame; resolves false when it cannot fit even after evicting other compositions. */
  async write(key: string, frame: number, data: Blob): Promise<boolean> {
    await this.ready;
    const set = this.frames.get(key) ?? new Set<number>();
    this.frames.set(key, set);
    if (set.has(frame)) return true;
    if (data.size > this.budget) return false;

    for (const evicted of this.evictUntil(this.budget - data.size, key)) {
      void this.backend.deleteKey(evicted).catch(() => {});
    }
    if (this.usedBytes + data.size > this.budget) return false;

    await this.backend.writeFrame(key, frame, data);
    set.add(frame);
    const entry = this.entries.get(key) ?? { bytes: 0, lastUsed: this.now() };
    entry.bytes += data.size;
    entry.lastUsed = this.now();
    this.entries.set(key, entry);
    if (++this.unsavedWrites >= INDEX_FLUSH_EVERY) await this.flush();
    return true;
  }

  /** Drops one composition's frames (e.g. rendered before a font finished loading). */
  async deleteKey(key: string): Promise<void> {
    await this.ready;
    this.entries.delete(key);
    this.frames.delete(key);
    await this.backend.deleteKey(key);
  }

  async flush(): Promise<void> {
    await this.ready;
    this.unsavedWrites = 0;
    const json = JSON.stringify({
      version: INDEX_VERSION,
      entries: Object.fromEntries(this.entries),
    });
    await this.backend.writeIndex(json);
  }

  async setBudget(budget: number): Promise<void> {
    await this.ready;
    this.budget = budget;
    const evicted = this.evictUntil(budget);
    if (evicted.length) await Promise.all(evicted.map((key) => this.backend.deleteKey(key)));
    await this.flush();
  }

  async clear(): Promise<void> {
    await this.ready;
    this.entries.clear();
    this.frames.clear();
    await this.backend.deleteAll();
    await this.flush();
  }

  get usedBytes(): number {
    let sum = 0;
    for (const entry of this.entries.values()) sum += entry.bytes;
    return sum;
  }

  get budgetBytes(): number {
    return this.budget;
  }

  private touch(key: string): void {
    const entry = this.entries.get(key);
    if (entry) entry.lastUsed = this.now();
  }

  /** Drops least recently used compositions (never `keep`) until usage is at most `target`. */
  private evictUntil(target: number, keep?: string): string[] {
    const evicted: string[] = [];
    const byAge = Array.from(this.entries.entries())
      .filter(([key]) => key !== keep)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key] of byAge) {
      if (this.usedBytes <= target) break;
      this.entries.delete(key);
      this.frames.delete(key);
      evicted.push(key);
    }
    return evicted;
  }

  private async loadIndex(): Promise<void> {
    try {
      const raw = await this.backend.readIndex();
      if (!raw) return;
      const parsed = JSON.parse(raw) as { version?: number; entries?: Record<string, IndexEntry> };
      if (parsed.version !== INDEX_VERSION || !parsed.entries) return;
      for (const [key, entry] of Object.entries(parsed.entries)) {
        if (Number.isFinite(entry.bytes) && Number.isFinite(entry.lastUsed)) this.entries.set(key, entry);
      }
    } catch {
      // A missing or corrupt index just means an empty cache.
    }
  }
}

/**
 * Content key for a composition's cached frames: same composition + same render settings + same
 * linked media => same frames, even after a reload.
 */
export async function compositionCacheKey(parts: {
  compositionXml: string;
  resolution: string;
  checkerboard: boolean;
  hiddenLayers: Record<string, boolean>;
  mediaSignature: string;
}): Promise<string> {
  const payload = JSON.stringify([
    // Bump when the renderer's output changes in a way old cached frames should not survive.
    'overshoot-frame-cache-v1',
    parts.resolution,
    parts.checkerboard,
    Object.entries(parts.hiddenLayers).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    parts.mediaSignature,
    parts.compositionXml,
  ]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

const OPFS_DIR = 'overshoot-preview-cache';
const INDEX_FILE = 'index.json';

/** OPFS backend; null when the browser lacks OPFS or writable file handles (e.g. Safari main thread). */
export async function openOpfsDiskBackend(): Promise<DiskCacheBackend | null> {
  try {
    const storage = navigator.storage as StorageManager & {
      getDirectory?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof storage?.getDirectory !== 'function') return null;
    const root = await storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_DIR, { create: true });
    const probe = await dir.getFileHandle(INDEX_FILE, { create: true });
    if (typeof (probe as FileSystemFileHandle & { createWritable?: unknown }).createWritable !== 'function') {
      return null;
    }

    const writeFile = async (parent: FileSystemDirectoryHandle, name: string, data: Blob | string) => {
      const handle = await parent.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(data);
      await writable.close();
    };
    // Cached handles: every OPFS call is an async round trip, which adds up during playback prefetch.
    const keyDirs = new Map<string, FileSystemDirectoryHandle>();
    const fileHandles = new Map<string, FileSystemFileHandle>();
    const keyDir = async (key: string, create: boolean) => {
      const cached = keyDirs.get(key);
      if (cached) return cached;
      const handle = await dir.getDirectoryHandle(key, { create });
      keyDirs.set(key, handle);
      return handle;
    };
    const forget = (key: string) => {
      keyDirs.delete(key);
      for (const id of fileHandles.keys()) if (id.startsWith(`${key}/`)) fileHandles.delete(id);
    };

    return {
      async readIndex() {
        const file = await (await dir.getFileHandle(INDEX_FILE, { create: true })).getFile();
        return file.size ? file.text() : null;
      },
      writeIndex: (json) => writeFile(dir, INDEX_FILE, json),
      async listFrames(key) {
        try {
          const handle = await keyDir(key, false);
          const out: number[] = [];
          for await (const name of (handle as unknown as { keys(): AsyncIterable<string> }).keys()) {
            const frame = Number(name);
            if (Number.isInteger(frame)) out.push(frame);
          }
          return out;
        } catch {
          return [];
        }
      },
      async readFrame(key, frame) {
        try {
          const id = `${key}/${frame}`;
          let handle = fileHandles.get(id);
          if (!handle) {
            handle = await (await keyDir(key, false)).getFileHandle(String(frame));
            fileHandles.set(id, handle);
          }
          return await handle.getFile();
        } catch {
          return null;
        }
      },
      writeFrame: async (key, frame, data) => writeFile(await keyDir(key, true), String(frame), data),
      async deleteKey(key) {
        forget(key);
        await dir.removeEntry(key, { recursive: true }).catch(() => {});
      },
      async deleteAll() {
        keyDirs.clear();
        fileHandles.clear();
        const names: string[] = [];
        for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(name);
        await Promise.all(names.map((name) => dir.removeEntry(name, { recursive: true }).catch(() => {})));
      },
    };
  } catch {
    return null;
  }
}

/** Compresses a cached frame for disk (WebP where supported; the browser falls back to PNG). */
export async function encodeFrame(image: ImageBitmap): Promise<Blob> {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable for frame encoding.');
  ctx.drawImage(image, 0, 0);
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
}

export function decodeFrame(data: Blob): Promise<ImageBitmap> {
  return createImageBitmap(data, { premultiplyAlpha: 'premultiply' });
}
