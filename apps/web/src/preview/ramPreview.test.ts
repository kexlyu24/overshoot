import { describe, expect, it } from 'vitest';
import {
  RamPreviewCache,
  buildRamPreview,
  ramPreviewFrameAt,
  ramPreviewFrameCount,
  type RamPreviewImage,
} from './ramPreview.js';

class FakeImage implements RamPreviewImage {
  closed = false;
  constructor(
    readonly width: number,
    readonly height: number,
    readonly label = '',
  ) {}
  close(): void {
    this.closed = true;
  }
}

const FPHS_60 = 6000;

describe('RamPreviewCache', () => {
  it('enforces the memory budget and reports cached runs for the timeline', () => {
    // 10x10 RGBA = 400 bytes per frame, budget fits 3
    const cache = new RamPreviewCache<FakeImage>(1200);
    cache.sync('rev1:half');
    expect(cache.put(0, new FakeImage(10, 10))).toBe(true);
    expect(cache.put(1, new FakeImage(10, 10))).toBe(true);
    expect(cache.put(5, new FakeImage(10, 10))).toBe(true);
    const rejected = new FakeImage(10, 10);
    expect(cache.put(6, rejected)).toBe(false);
    expect(rejected.closed).toBe(true);
    expect(cache.usedBytes).toBe(1200);

    const ranges = cache.ranges(FPHS_60);
    expect(ranges).toHaveLength(2);
    expect(ranges[0]![0]).toBe(0);
    expect(ranges[0]![1]).toBeCloseTo(2000 / 60, 6);
    expect(ranges[1]![0]).toBeCloseTo((5 * 1000) / 60, 6);
  });

  it('drops and closes every frame when the render key changes', () => {
    const cache = new RamPreviewCache<FakeImage>(1e6);
    cache.sync('rev1:half');
    const a = new FakeImage(10, 10);
    cache.put(0, a);
    expect(cache.sync('rev1:half')).toBe(false);
    expect(cache.sync('rev2:half')).toBe(true);
    expect(a.closed).toBe(true);
    expect(cache.frameCount).toBe(0);
    expect(cache.usedBytes).toBe(0);
  });

  it('maps playhead times back to the frames the builder rendered', () => {
    expect(ramPreviewFrameCount(5000, FPHS_60)).toBe(300);
    expect(ramPreviewFrameAt(0, FPHS_60)).toBe(0);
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

  it('renders every frame at the preview scale with exact seeks, then completes', async () => {
    const { calls, renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    const progress: number[] = [];
    const result = await buildRamPreview({
      renderer,
      canvas: {} as HTMLCanvasElement,
      cache,
      sceneWidth: 1080,
      sceneHeight: 1920,
      totalTimeMs: 100,
      fphs: FPHS_60,
      scale: 0.5,
      getRevision: () => 1,
      capture: async () => new FakeImage(540, 960),
      onProgress: (done) => progress.push(done),
    });
    expect(result).toEqual({ status: 'complete', totalFrames: 6 });
    expect(cache.frameCount).toBe(6);
    expect(calls.slice(0, 2)).toEqual(['prepare:8', 'render:8@540x960']);
    expect(progress).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('skips frames already cached and stops when the budget is full', async () => {
    const { calls, renderer } = makeRenderer();
    // 540x960 RGBA ~= 2 MB per frame, budget fits 3
    const cache = new RamPreviewCache<FakeImage>(540 * 960 * 4 * 3);
    cache.put(0, new FakeImage(540, 960));
    const result = await buildRamPreview({
      renderer,
      canvas: {} as HTMLCanvasElement,
      cache,
      sceneWidth: 1080,
      sceneHeight: 1920,
      totalTimeMs: 100,
      fphs: FPHS_60,
      scale: 0.5,
      getRevision: () => 1,
      capture: async () => new FakeImage(540, 960),
    });
    expect(result.status).toBe('full');
    expect(cache.frameCount).toBe(3);
    expect(calls).not.toContain('render:8@540x960');
  });

  it('stops as stale when the render revision changes mid-build', async () => {
    const { renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    let revision = 1;
    const result = await buildRamPreview({
      renderer,
      canvas: {} as HTMLCanvasElement,
      cache,
      sceneWidth: 100,
      sceneHeight: 100,
      totalTimeMs: 1000,
      fphs: FPHS_60,
      scale: 1,
      getRevision: () => revision,
      capture: async () => {
        revision = 2;
        return new FakeImage(100, 100);
      },
    });
    expect(result.status).toBe('stale');
    expect(cache.frameCount).toBe(0);
  });

  it('stops when aborted', async () => {
    const { renderer } = makeRenderer();
    const cache = new RamPreviewCache<FakeImage>(1e9);
    const controller = new AbortController();
    const result = await buildRamPreview({
      renderer,
      canvas: {} as HTMLCanvasElement,
      cache,
      sceneWidth: 100,
      sceneHeight: 100,
      totalTimeMs: 1000,
      fphs: FPHS_60,
      scale: 1,
      getRevision: () => 1,
      signal: controller.signal,
      capture: async () => new FakeImage(100, 100),
      onProgress: (done) => {
        if (done === 2) controller.abort();
      },
    });
    expect(result.status).toBe('aborted');
    expect(cache.frameCount).toBe(2);
  });
});
