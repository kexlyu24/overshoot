import { describe, expect, it } from 'vitest';
import {
  RamPreviewCache,
  RamPreviewStore,
  buildRamPreview,
  frameRanges,
  loadRamPreviewSettings,
  ramPreviewFrameAt,
  ramPreviewFrameCount,
  type RamPreviewDiskTarget,
  type RamPreviewImage,
} from './ramPreview.js';

class FakeImage implements RamPreviewImage {
  closed = false;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  close(): void {
    this.closed = true;
  }
}

const FPHS_60 = 6000;
const FRAME_BYTES = 10 * 10 * 4;

describe('RamPreviewCache', () => {
  it('enforces the memory budget', () => {
    const cache = new RamPreviewCache<FakeImage>(FRAME_BYTES * 3);
    expect(cache.put(0, new FakeImage(10, 10))).toBe(true);
    expect(cache.put(1, new FakeImage(10, 10))).toBe(true);
    expect(cache.put(5, new FakeImage(10, 10))).toBe(true);
    const rejected = new FakeImage(10, 10);
    expect(cache.put(6, rejected)).toBe(false);
    expect(rejected.closed).toBe(true);
    expect(cache.usedBytes).toBe(FRAME_BYTES * 3);
  });

  it('evicts the frames needed furthest ahead when looping playback needs room', () => {
    const cache = new RamPreviewCache<FakeImage>(FRAME_BYTES * 4);
    const images = [0, 1, 2, 3].map(() => new FakeImage(10, 10));
    images.forEach((image, frame) => cache.put(frame, image));
    // Playhead at frame 2 of 10: frame 1 is needed last (after wrapping), then frame 0
    expect(cache.evictForPlayback(FRAME_BYTES * 2, 2, 10, 2)).toBe(true);
    expect([...cache.frameNumbers()].sort()).toEqual([2, 3]);
    expect(images[0]!.closed && images[1]!.closed).toBe(true);
    // Never evicts the protected frames right after the playhead
    expect(cache.evictForPlayback(FRAME_BYTES * 3, 2, 10, 2)).toBe(false);
    expect(cache.has(2) && cache.has(3)).toBe(true);
  });
});

describe('RamPreviewStore', () => {
  it('keeps one cache per composition and frees the least recently used one for room', () => {
    const store = new RamPreviewStore<object, FakeImage>(FRAME_BYTES * 4);
    const root = {};
    const precomp = {};
    const rootCache = store.acquire(root);
    rootCache.put(0, new FakeImage(10, 10));
    rootCache.put(1, new FakeImage(10, 10));
    rootCache.put(2, new FakeImage(10, 10));

    // Drilling into a pre-comp keeps the root's frames while they fit…
    const pre = store.acquire(precomp);
    expect(pre.budgetBytes).toBe(FRAME_BYTES);
    expect(store.get(root)?.frameCount).toBe(3);

    // …and frees them once the pre-comp needs the memory
    store.acquire(precomp, FRAME_BYTES * 3);
    expect(store.get(root)).toBeUndefined();
    expect(store.get(precomp)?.budgetBytes).toBe(FRAME_BYTES * 4);
  });

  it('prunes compositions that no longer exist and clears everything when the render key changes', () => {
    const store = new RamPreviewStore<object, FakeImage>(1e6);
    const kept = {};
    const edited = {};
    store.sync('env1:half');
    store.acquire(kept).put(0, new FakeImage(10, 10));
    const stale = new FakeImage(10, 10);
    store.acquire(edited).put(0, stale);

    store.prune((comp) => comp === kept);
    expect(stale.closed).toBe(true);
    expect(store.get(edited)).toBeUndefined();
    expect(store.get(kept)?.frameCount).toBe(1);

    expect(store.sync('env1:half')).toBe(false);
    expect(store.sync('env2:half')).toBe(true);
    expect(store.totalBytes).toBe(0);
  });
});

describe('loadRamPreviewSettings', () => {
  it('keeps the RAM Preview switch saved under its older name', () => {
    const saved = (json: unknown, legacy = false) => {
      (globalThis as { window?: unknown }).window = {
        localStorage: {
          getItem: (key: string) => (legacy ? (key.endsWith('v1') ? JSON.stringify(json) : null) : JSON.stringify(json)),
        },
      };
      const settings = loadRamPreviewSettings();
      return { cacheOnPlay: settings.cacheOnPlay, idleCache: settings.idleCache };
    };
    try {
      expect(saved({ cacheBeforePlayback: false })).toEqual({ cacheOnPlay: false, idleCache: false });
      expect(saved({ cacheOnPlay: false, cacheBeforePlayback: true })).toEqual({
        cacheOnPlay: false,
        idleCache: false,
      });
      expect(saved({})).toEqual({ cacheOnPlay: true, idleCache: false });
      expect(saved({ idleCache: true })).toEqual({ cacheOnPlay: true, idleCache: true });
      expect(saved({ idleCache: true }, true)).toEqual({ cacheOnPlay: true, idleCache: false });
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });
});

describe('frame helpers', () => {
  it('reports cached runs and maps playhead times back to builder frames', () => {
    const ranges = frameRanges([0, 1, 5], FPHS_60);
    expect(ranges).toHaveLength(2);
    expect(ranges[0]![1]).toBeCloseTo(2000 / 60, 6);
    expect(ranges[1]![0]).toBeCloseTo(5000 / 60, 6);
    expect(ramPreviewFrameCount(5000, FPHS_60)).toBe(300);
    expect(ramPreviewFrameAt(4999, FPHS_60)).toBe(299);
  });
});

describe('buildRamPreview', () => {
  function makeRenderer() {
    const calls: string[] = [];
    return {
      calls,
      renderer: {
        async prepareFrame(timeMs: number) {
          calls.push(`prepare:${timeMs}`);
        },
        renderFrame(timeMs: number, options?: { width?: number; height?: number }) {
          calls.push(`render:${timeMs}@${options?.width}x${options?.height}`);
        },
      },
    };
  }

  const base = {
    canvas: {} as HTMLCanvasElement,
    sceneWidth: 1080,
    sceneHeight: 1920,
    totalTimeMs: 100,
    fphs: FPHS_60,
    scale: 0.5,
    isStale: () => false,
    capture: async () => new FakeImage(540, 960),
  };

  it('renders every frame at the preview scale with exact seeks, then completes', async () => {
    const { calls, renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    let progress = 0;
    const result = await buildRamPreview({ ...base, renderer, cache, onProgress: () => progress++ });
    expect(result).toEqual({ status: 'complete', totalFrames: 6 });
    expect(cache.frameCount).toBe(6);
    expect(calls.slice(0, 2)).toEqual(['prepare:8', 'render:8@540x960']);
    expect(progress).toBe(6);
  });

  it('starts at the given frame and wraps around', async () => {
    const { calls, renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    await buildRamPreview({ ...base, renderer, cache, startFrame: 4 });
    const renders = calls.filter((c) => c.startsWith('render'));
    expect(renders.map((c) => Number(c.split(':')[1]!.split('@')[0]))).toEqual([75, 91, 8, 25, 41, 58]);
  });

  it('skips cached frames and stops when RAM is full and there is no disk', async () => {
    const { calls, renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(540 * 960 * 4 * 3);
    cache.put(0, new FakeImage(540, 960));
    const result = await buildRamPreview({ ...base, renderer, cache });
    expect(result.status).toBe('full');
    expect(cache.frameCount).toBe(3);
    expect(calls).not.toContain('render:8@540x960');
  });

  it('keeps rendering to disk once RAM is full, and reuses disk frames instead of rendering', async () => {
    const { calls, renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(540 * 960 * 4 * 2);
    const onDisk = new Set<number>([1]);
    const saved: FakeImage[] = [];
    const disk: RamPreviewDiskTarget<FakeImage> = {
      has: (frame) => onDisk.has(frame),
      load: async () => new FakeImage(540, 960),
      save: async (frame, image) => {
        onDisk.add(frame);
        saved.push(image);
        return true;
      },
    };
    const result = await buildRamPreview({ ...base, renderer, cache, disk, fillRamFromDisk: true });
    expect(result.status).toBe('complete');
    // Frame 1 came from disk, never rendered
    expect(calls).not.toContain('render:25@540x960');
    expect(onDisk.size).toBe(6);
    expect(cache.frameCount).toBe(2);
    // Images that only went to disk are released after saving; RAM keeps its own
    const ramImages = new Set([...cache.frameNumbers()].map((frame) => cache.get(frame)));
    expect(saved.every((image) => image.closed !== ramImages.has(image))).toBe(true);
  });

  it('skips disk writes when asked, and persists RAM frames to disk without re-rendering', async () => {
    const { calls, renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    const onDisk = new Set<number>();
    const disk: RamPreviewDiskTarget<FakeImage> = {
      has: (frame) => onDisk.has(frame),
      load: async () => null,
      save: async (frame) => {
        onDisk.add(frame);
        return true;
      },
    };
    // Play with RAM Preview on: RAM only, nothing written yet
    await buildRamPreview({ ...base, renderer, cache, disk, saveToDisk: false });
    expect(cache.frameCount).toBe(6);
    expect(onDisk.size).toBe(0);

    // Idle caching later: copies the RAM frames to disk, renders nothing
    calls.length = 0;
    const result = await buildRamPreview({ ...base, renderer, cache, disk, persistRamFrames: true });
    expect(result.status).toBe('complete');
    expect(onDisk.size).toBe(6);
    expect(calls).toEqual([]);
    expect([...cache.frameNumbers()].every((frame) => !cache.get(frame)!.closed)).toBe(true);
  });

  it('stops as stale when the composition changes mid-build', async () => {
    const { renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    let stale = false;
    const result = await buildRamPreview({
      ...base,
      renderer,
      cache,
      totalTimeMs: 1000,
      isStale: () => stale,
      capture: async () => {
        stale = true;
        return new FakeImage(100, 100);
      },
    });
    expect(result.status).toBe('stale');
    expect(cache.frameCount).toBe(0);
  });

  it('stops when aborted and puts the editor frame back after every capture', async () => {
    const { renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    const controller = new AbortController();
    let restored = 0;
    const result = await buildRamPreview({
      ...base,
      renderer,
      cache,
      totalTimeMs: 1000,
      signal: controller.signal,
      afterCapture: () => restored++,
      onProgress: () => {
        if (cache.frameCount === 2) controller.abort();
      },
    });
    expect(result.status).toBe('aborted');
    expect(cache.frameCount).toBe(2);
    expect(restored).toBe(2);
  });
});
