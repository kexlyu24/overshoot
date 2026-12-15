import { frameNumberFromTime, timeFromFrameNumber } from '@web-motion/am-core';

/**
 * RAM Preview (After Effects style): frames are rendered ahead into memory, then playback
 * shows the stored images instead of re-rendering, so heavy compositions play in real time.
 */

export type RamPreviewResolution = 'full' | 'half' | 'quarter';

export const RAM_PREVIEW_SCALES: Readonly<Record<RamPreviewResolution, number>> = {
  full: 1,
  half: 0.5,
  quarter: 0.25,
};

export const RAM_PREVIEW_BUDGET_OPTIONS_MB = [512, 1024, 2048, 4096] as const;

export interface RamPreviewSettings {
  resolution: RamPreviewResolution;
  budgetMb: number;
}

export const DEFAULT_RAM_PREVIEW_SETTINGS: RamPreviewSettings = { resolution: 'half', budgetMb: 1024 };

const SETTINGS_STORAGE_KEY = 'overshoot:ram-preview:v1';

export function loadRamPreviewSettings(): RamPreviewSettings {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) ?? 'null') as
      | Partial<RamPreviewSettings>
      | null;
    return {
      resolution:
        parsed?.resolution && parsed.resolution in RAM_PREVIEW_SCALES
          ? parsed.resolution
          : DEFAULT_RAM_PREVIEW_SETTINGS.resolution,
      budgetMb: RAM_PREVIEW_BUDGET_OPTIONS_MB.includes(parsed?.budgetMb as 1024)
        ? (parsed!.budgetMb as number)
        : DEFAULT_RAM_PREVIEW_SETTINGS.budgetMb,
    };
  } catch {
    return DEFAULT_RAM_PREVIEW_SETTINGS;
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
  building: boolean;
  cachedFrames: number;
  totalFrames: number;
  usedBytes: number;
  budgetBytes: number;
  /** Cached `[startMs, endMs]` runs of the active composition. */
  ranges: Array<[number, number]>;
}

/** What the cache stores: an `ImageBitmap` in the browser, anything closable in tests. */
export interface RamPreviewImage {
  readonly width: number;
  readonly height: number;
  close(): void;
}

export class RamPreviewCache<T extends RamPreviewImage = ImageBitmap> {
  private readonly frames = new Map<number, T>();
  private bytes = 0;
  private key = '';

  constructor(private budget: number) {}

  /** Drops every frame when the render key (content revision + resolution) changed. Returns true when frames were dropped. */
  sync(key: string): boolean {
    if (key === this.key) return false;
    const hadFrames = this.frames.size > 0;
    this.clear();
    this.key = key;
    return hadFrames;
  }

  get(frame: number): T | undefined {
    return this.frames.get(frame);
  }

  has(frame: number): boolean {
    return this.frames.has(frame);
  }

  /** Stores a frame. When it would exceed the memory budget the image is closed and `false` is returned. */
  put(frame: number, image: T): boolean {
    const size = image.width * image.height * 4;
    const existing = this.frames.get(frame);
    if (existing) {
      this.bytes -= existing.width * existing.height * 4;
      existing.close();
      this.frames.delete(frame);
    }
    if (this.bytes + size > this.budget) {
      image.close();
      return false;
    }
    this.frames.set(frame, image);
    this.bytes += size;
    return true;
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

  get frameCount(): number {
    return this.frames.size;
  }

  get usedBytes(): number {
    return this.bytes;
  }

  get budgetBytes(): number {
    return this.budget;
  }

  /** Cached runs as `[startMs, endMs]` pairs, for the green bar above the timeline. */
  ranges(fphs: number): Array<[number, number]> {
    const sorted = Array.from(this.frames.keys()).sort((a, b) => a - b);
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

export interface BuildRamPreviewOptions<T extends RamPreviewImage> {
  renderer: RamPreviewRenderer;
  canvas: HTMLCanvasElement;
  cache: RamPreviewCache<T>;
  sceneWidth: number;
  sceneHeight: number;
  totalTimeMs: number;
  fphs: number;
  scale: number;
  /** Render revision when the build started; the build stops if it changes (an edit, font load, relink…). */
  getRevision: () => number;
  signal?: AbortSignal;
  capture?: (canvas: HTMLCanvasElement) => Promise<T>;
  onProgress?: (cachedFrames: number, totalFrames: number) => void;
}

export type RamPreviewBuildStatus = 'complete' | 'full' | 'aborted' | 'stale';

export async function buildRamPreview<T extends RamPreviewImage>(
  options: BuildRamPreviewOptions<T>,
): Promise<{ status: RamPreviewBuildStatus; totalFrames: number }> {
  const { renderer, canvas, cache, fphs, signal, onProgress } = options;
  const capture =
    options.capture ??
    // Premultiplied like the WebGL canvas, so presentImage() can blend it without fringes.
    ((source: HTMLCanvasElement) =>
      createImageBitmap(source, { premultiplyAlpha: 'premultiply' }) as unknown as Promise<T>);
  const totalFrames = ramPreviewFrameCount(options.totalTimeMs, fphs);
  const width = Math.max(1, Math.round(options.sceneWidth * options.scale));
  const height = Math.max(1, Math.round(options.sceneHeight * options.scale));
  const revision = options.getRevision();

  for (let frame = 0; frame < totalFrames; frame++) {
    if (signal?.aborted) return { status: 'aborted', totalFrames };
    if (cache.has(frame)) continue;

    const timeMs = Math.min(options.totalTimeMs, timeFromFrameNumber(frame, fphs));
    // Exact per-frame video seeks, like offline export
    await renderer.prepareFrame?.(timeMs);
    if (signal?.aborted) return { status: 'aborted', totalFrames };
    if (options.getRevision() !== revision) return { status: 'stale', totalFrames };

    renderer.renderFrame(timeMs, { width, height });
    // createImageBitmap snapshots the canvas synchronously, before any other render can run
    const image = await capture(canvas);
    if (signal?.aborted || options.getRevision() !== revision) {
      image.close();
      return { status: signal?.aborted ? 'aborted' : 'stale', totalFrames };
    }
    if (!cache.put(frame, image)) return { status: 'full', totalFrames };

    onProgress?.(cache.frameCount, totalFrames);
    // Keep the editor responsive between frames
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return { status: 'complete', totalFrames };
}
