import { frameNumberFromTime, timeFromFrameNumber } from '@web-motion/am-core';

/**
 * RAM Preview (After Effects style): frames are rendered ahead into memory, then playback
 * shows the stored images instead of re-rendering, so heavy compositions play in real time.
 * An optional disk tier (see diskCache.ts) keeps compressed frames across reloads.
 */

export type RamPreviewResolution = 'full' | 'half' | 'quarter';

export const RAM_PREVIEW_SCALES: Readonly<Record<RamPreviewResolution, number>> = {
  full: 1,
  half: 0.5,
  quarter: 0.25,
};

export const RAM_PREVIEW_BUDGET_OPTIONS_MB = [512, 1024, 2048, 4096] as const;
export const DISK_CACHE_BUDGET_OPTIONS_GB = [1, 2, 5, 10, 20] as const;

export interface RamPreviewSettings {
  /** RAM Preview on/off: when on, Play starts at once and caches each frame into RAM as it plays. */
  cacheOnPlay: boolean;
  resolution: RamPreviewResolution;
  budgetMb: number;
  /** Keep compressed frames on disk (OPFS) so they survive reloads. */
  diskEnabled: boolean;
  diskBudgetGb: number;
  /** Cache frames in the background after the editor has been idle for a moment. */
  idleCache: boolean;
}

export const DEFAULT_RAM_PREVIEW_SETTINGS: RamPreviewSettings = {
  cacheOnPlay: true,
  resolution: 'half',
  budgetMb: 1024,
  diskEnabled: true,
  diskBudgetGb: 5,
  // Rendering the entire composition in the background can keep the GPU busy
  // immediately after a project opens. Keep this opt-in so opening a project
  // only renders the frame the editor needs until the user enables it.
  idleCache: false,
};

const SETTINGS_STORAGE_KEY = 'overshoot:ram-preview:v2';
const LEGACY_SETTINGS_STORAGE_KEY = 'overshoot:ram-preview:v1';

export function loadRamPreviewSettings(): RamPreviewSettings {
  const d = DEFAULT_RAM_PREVIEW_SETTINGS;
  try {
    const currentRaw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    const legacyRaw = currentRaw === null ? window.localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY) : null;
    const parsed = JSON.parse((currentRaw ?? legacyRaw) ?? 'null') as
      | (Partial<RamPreviewSettings> & { cacheBeforePlayback?: boolean })
      | null;
    // v1 enabled idle caching by default. Treat that stored value as a legacy
    // default so existing users get the safer behavior after upgrading.
    const isLegacySettings = currentRaw === null && legacyRaw !== null;
    // `cacheBeforePlayback` is the older name of the same on/off switch.
    const cacheOnPlay = parsed?.cacheOnPlay ?? parsed?.cacheBeforePlayback;
    return {
      cacheOnPlay: typeof cacheOnPlay === 'boolean' ? cacheOnPlay : d.cacheOnPlay,
      resolution:
        parsed?.resolution && parsed.resolution in RAM_PREVIEW_SCALES ? parsed.resolution : d.resolution,
      budgetMb: RAM_PREVIEW_BUDGET_OPTIONS_MB.includes(parsed?.budgetMb as 1024)
        ? (parsed!.budgetMb as number)
        : d.budgetMb,
      diskEnabled: typeof parsed?.diskEnabled === 'boolean' ? parsed.diskEnabled : d.diskEnabled,
      diskBudgetGb: DISK_CACHE_BUDGET_OPTIONS_GB.includes(parsed?.diskBudgetGb as 5)
        ? (parsed!.diskBudgetGb as number)
        : d.diskBudgetGb,
      idleCache: isLegacySettings
        ? false
        : typeof parsed?.idleCache === 'boolean'
          ? parsed.idleCache
          : d.idleCache,
    };
  } catch {
    return d;
  }
}

export function saveRamPreviewSettings(settings: RamPreviewSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // storage unavailable (private mode / quota): settings just won't persist
  }
}

export interface RamPreviewStatus {
  /** 'ram' = explicit RAM Preview, 'idle' = background caching. */
  building: false | 'ram' | 'idle';
  cachedFrames: number;
  diskFrames: number;
  totalFrames: number;
  usedBytes: number;
  budgetBytes: number;
  diskUsedBytes: number;
  /** `[startMs, endMs]` runs of the active composition held in RAM (green) and only on disk (blue). */
  ranges: Array<[number, number]>;
  diskRanges: Array<[number, number]>;
}

/** What the cache stores: an `ImageBitmap` in the browser, anything closable in tests. */
export interface RamPreviewImage {
  readonly width: number;
  readonly height: number;
  close(): void;
}

function imageBytes(image: RamPreviewImage): number {
  return image.width * image.height * 4;
}

/** Frames of one composition held in memory. */
export class RamPreviewCache<T extends RamPreviewImage = ImageBitmap> {
  private readonly frames = new Map<number, T>();
  private bytes = 0;

  constructor(private budget: number) {}

  get(frame: number): T | undefined {
    return this.frames.get(frame);
  }

  has(frame: number): boolean {
    return this.frames.has(frame);
  }

  fits(image: RamPreviewImage): boolean {
    return this.bytes + imageBytes(image) <= this.budget;
  }

  /** Stores a frame. When it would exceed the memory budget the image is closed and `false` is returned. */
  put(frame: number, image: T): boolean {
    this.delete(frame);
    if (!this.fits(image)) {
      image.close();
      return false;
    }
    this.frames.set(frame, image);
    this.bytes += imageBytes(image);
    return true;
  }

  delete(frame: number): void {
    const existing = this.frames.get(frame);
    if (!existing) return;
    this.bytes -= imageBytes(existing);
    existing.close();
    this.frames.delete(frame);
  }

  /**
   * Makes room for `bytes` while looping playback from `head`: evicts the frames needed furthest
   * in the future, never the next `protectFrames`. Returns true when the room was made.
   */
  evictForPlayback(bytes: number, head: number, totalFrames: number, protectFrames: number): boolean {
    if (this.bytes + bytes <= this.budget) return true;
    const total = Math.max(1, totalFrames);
    const byDistance = Array.from(this.frames.keys())
      .map((frame) => ({ frame, ahead: (((frame - head) % total) + total) % total }))
      .filter((entry) => entry.ahead >= protectFrames)
      .sort((a, b) => b.ahead - a.ahead);
    for (const { frame } of byDistance) {
      if (this.bytes + bytes <= this.budget) break;
      this.delete(frame);
    }
    return this.bytes + bytes <= this.budget;
  }

  setBudget(budget: number): void {
    this.budget = budget;
    if (this.bytes > budget) this.clear();
  }

  clear(): void {
    for (const image of this.frames.values()) image.close();
    this.frames.clear();
    this.bytes = 0;
  }

  frameNumbers(): IterableIterator<number> {
    return this.frames.keys();
  }

  get frameCount(): number {
    return this.frames.size;
  }

  get usedBytes(): number {
    return this.bytes;
  }

  get budgetBytes(): number {
    return this.budget;
  }
}

/**
 * One RAM cache per composition (keyed by the immutable composition object), sharing one memory
 * budget. Drilling into a pre-comp and back keeps both caches; the least recently used composition
 * gives up its memory first.
 */
export class RamPreviewStore<K extends object, T extends RamPreviewImage = ImageBitmap> {
  // Map order doubles as LRU order: acquire() moves a composition to the end.
  private readonly caches = new Map<K, RamPreviewCache<T>>();
  private key = '';

  constructor(private budget: number) {}

  /** Drops every composition's frames when the render key (environment revision + resolution) changed. */
  sync(key: string): boolean {
    if (key === this.key) return false;
    const hadFrames = this.totalBytes > 0;
    this.clear();
    this.key = key;
    return hadFrames;
  }

  get(comp: K): RamPreviewCache<T> | undefined {
    return this.caches.get(comp);
  }

  /** Returns the composition's cache, freeing other compositions (oldest first) so it can grow by `bytesWanted`. */
  acquire(comp: K, bytesWanted = 0): RamPreviewCache<T> {
    let cache = this.caches.get(comp);
    if (cache) this.caches.delete(comp);
    else cache = new RamPreviewCache<T>(this.budget);
    this.caches.set(comp, cache);

    for (const [other, otherCache] of this.caches) {
      if (other === comp) continue;
      if (this.bytesExcept(comp) + cache.usedBytes + bytesWanted <= this.budget) break;
      otherCache.clear();
      this.caches.delete(other);
    }
    cache.setBudget(Math.max(0, this.budget - this.bytesExcept(comp)));
    return cache;
  }

  /** Frees compositions that no longer exist (edited, closed) so their frames don't leak. */
  prune(isAlive: (comp: K) => boolean): void {
    for (const [comp, cache] of this.caches) {
      if (isAlive(comp)) continue;
      cache.clear();
      this.caches.delete(comp);
    }
  }

  setBudget(budget: number): void {
    if (budget === this.budget) return;
    this.budget = budget;
    if (this.totalBytes > budget) this.clear();
    for (const [comp, cache] of this.caches) {
      cache.setBudget(Math.max(0, budget - this.bytesExcept(comp)));
    }
  }

  clear(): void {
    for (const cache of this.caches.values()) cache.clear();
    this.caches.clear();
  }

  get totalBytes(): number {
    let sum = 0;
    for (const cache of this.caches.values()) sum += cache.usedBytes;
    return sum;
  }

  get budgetBytes(): number {
    return this.budget;
  }

  private bytesExcept(comp: K): number {
    let sum = 0;
    for (const [other, cache] of this.caches) if (other !== comp) sum += cache.usedBytes;
    return sum;
  }
}

/** Consecutive frames as `[startMs, endMs]` runs, for the cache bars above the timeline. */
export function frameRanges(frames: Iterable<number>, fphs: number): Array<[number, number]> {
  const sorted = Array.from(frames).sort((a, b) => a - b);
  const out: Array<[number, number]> = [];
  let runStart = -1;
  let prev = -2;
  for (const frame of sorted) {
    if (frame !== prev + 1) {
      if (runStart >= 0) out.push([frameStartMs(runStart, fphs), frameStartMs(prev + 1, fphs)]);
      runStart = frame;
    }
    prev = frame;
  }
  if (runStart >= 0) out.push([frameStartMs(runStart, fphs), frameStartMs(prev + 1, fphs)]);
  return out;
}

function frameStartMs(frame: number, fphs: number): number {
  return (frame * 100000) / Math.max(1, fphs);
}

export function ramPreviewFrameCount(totalTimeMs: number, fphs: number): number {
  return Math.max(1, Math.ceil((Math.max(0, totalTimeMs) * fphs) / 100000));
}

export function ramPreviewFrameAt(timeMs: number, fphs: number): number {
  return frameNumberFromTime(timeMs, fphs);
}

export interface RamPreviewRenderer {
  prepareFrame?: (timeMs: number) => Promise<void>;
  renderFrame(timeMs: number, options?: { width?: number; height?: number }): unknown;
}

/** The disk tier as seen by the builder: one composition's frames. */
export interface RamPreviewDiskTarget<T extends RamPreviewImage> {
  has(frame: number): boolean;
  /** Decodes a stored frame (explicit previews fill RAM from disk before rendering anything). */
  load(frame: number): Promise<T | null>;
  /** Encodes and stores a frame. Resolves false when the disk cache is full. */
  save(frame: number, image: T): Promise<boolean>;
}

export interface BuildRamPreviewOptions<T extends RamPreviewImage> {
  renderer: RamPreviewRenderer;
  canvas: HTMLCanvasElement;
  cache: RamPreviewCache<T>;
  sceneWidth: number;
  sceneHeight: number;
  totalTimeMs: number;
  fphs: number;
  scale: number;
  /** True once the composition or render state changed under the build (an edit, font load, relink…). */
  isStale: () => boolean;
  signal?: AbortSignal;
  capture?: (canvas: HTMLCanvasElement) => Promise<T>;
  onProgress?: () => void;
  /** Frame to start from; the build wraps around to cover the whole composition. */
  startFrame?: number;
  disk?: RamPreviewDiskTarget<T>;
  /** Load frames that are only on disk into RAM (explicit RAM Preview). Idle caching leaves them on disk. */
  fillRamFromDisk?: boolean;
  /** Write newly rendered frames to disk (default true). Off when the user is waiting to play. */
  saveToDisk?: boolean;
  /** Also copy frames already in RAM to disk without re-rendering (idle caching). */
  persistRamFrames?: boolean;
  /** Called right after each frame is captured, in the same task, e.g. to put the editor's frame back. */
  afterCapture?: () => void;
  maxPendingWrites?: number;
}

export type RamPreviewBuildStatus = 'complete' | 'full' | 'aborted' | 'stale';

export async function buildRamPreview<T extends RamPreviewImage>(
  options: BuildRamPreviewOptions<T>,
): Promise<{ status: RamPreviewBuildStatus; totalFrames: number }> {
  const { renderer, canvas, cache, fphs, signal, onProgress, disk } = options;
  const capture =
    options.capture ??
    // Premultiplied like the WebGL canvas, so presentImage() can blend it without fringes.
    ((source: HTMLCanvasElement) =>
      createImageBitmap(source, { premultiplyAlpha: 'premultiply' }) as unknown as Promise<T>);
  const totalFrames = ramPreviewFrameCount(options.totalTimeMs, fphs);
  const width = Math.max(1, Math.round(options.sceneWidth * options.scale));
  const height = Math.max(1, Math.round(options.sceneHeight * options.scale));
  const start = Math.min(totalFrames - 1, Math.max(0, Math.floor(options.startFrame ?? 0)));
  const maxPending = Math.max(1, options.maxPendingWrites ?? 3);

  let ramFull = false;
  let diskFull = !disk || options.saveToDisk === false;
  const pending = new Set<Promise<void>>();
  const result = (status: RamPreviewBuildStatus) => ({ status, totalFrames });
  const queueSave = async (frame: number, image: T, releaseAfter: boolean) => {
    const write: Promise<void> = disk!
      .save(frame, image)
      .then((ok) => {
        if (!ok) diskFull = true;
      })
      // An encode/write error skips the frame; only a refused write means the disk is full.
      .catch(() => {})
      .finally(() => {
        if (releaseAfter) image.close();
        pending.delete(write);
      });
    pending.add(write);
    while (pending.size >= maxPending) await Promise.race(pending);
  };
  const stopReason = (): RamPreviewBuildStatus | null =>
    signal?.aborted ? 'aborted' : options.isStale() ? 'stale' : null;

  try {
    for (let i = 0; i < totalFrames; i++) {
      const frame = (start + i) % totalFrames;
      const early = stopReason();
      if (early) return result(early);
      if (cache.has(frame)) {
        if (options.persistRamFrames && disk && !diskFull && !disk.has(frame)) {
          await queueSave(frame, cache.get(frame)!, false);
        }
        continue;
      }

      if (disk?.has(frame)) {
        if (options.fillRamFromDisk && !ramFull) {
          const image = await disk.load(frame);
          if (image) {
            if (cache.fits(image)) cache.put(frame, image);
            else {
              image.close();
              ramFull = true;
            }
          }
          onProgress?.();
        }
        continue;
      }
      if (ramFull && diskFull) return result('full');

      const timeMs = Math.min(options.totalTimeMs, timeFromFrameNumber(frame, fphs));
      // Exact per-frame video seeks, like offline export
      await renderer.prepareFrame?.(timeMs);
      const beforeRender = stopReason();
      if (beforeRender) return result(beforeRender);

      renderer.renderFrame(timeMs, { width, height });
      // createImageBitmap snapshots the canvas synchronously, before any other render can run
      const pendingImage = capture(canvas);
      options.afterCapture?.();
      const image = await pendingImage;
      const afterCapture = stopReason();
      if (afterCapture) {
        image.close();
        return result(afterCapture);
      }

      const keep = !ramFull && cache.fits(image);
      if (keep) cache.put(frame, image);
      else ramFull = true;

      if (disk && !diskFull) {
        await queueSave(frame, image, !keep);
      } else if (!keep) {
        image.close();
        return result('full');
      }

      onProgress?.();
      // Keep the editor responsive between frames
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    return result(ramFull && diskFull ? 'full' : 'complete');
  } finally {
    await Promise.all(pending);
  }
}
