import { describe, expect, it } from 'vitest';
import { DiskFrameCache, compositionCacheKey, type DiskCacheBackend } from './diskCache.js';

function memoryBackend() {
  const files = new Map<string, Map<number, Blob>>();
  let index: string | null = null;
  const backend: DiskCacheBackend = {
    readIndex: async () => index,
    writeIndex: async (json) => {
      index = json;
    },
    listFrames: async (key) => Array.from(files.get(key)?.keys() ?? []),
    readFrame: async (key, frame) => files.get(key)?.get(frame) ?? null,
    writeFrame: async (key, frame, data) => {
      if (!files.has(key)) files.set(key, new Map());
      files.get(key)!.set(frame, data);
    },
    deleteKey: async (key) => {
      files.delete(key);
    },
    deleteAll: async () => {
      files.clear();
    },
  };
  return { backend, files };
}

const blob = (bytes: number) => new Blob([new Uint8Array(bytes)]);

describe('DiskFrameCache', () => {
  it('stores frames and finds them again after a reload', async () => {
    const { backend } = memoryBackend();
    const cache = new DiskFrameCache(backend, 1000);
    await cache.open('comp-a');
    expect(await cache.write('comp-a', 0, blob(100))).toBe(true);
    expect(await cache.write('comp-a', 1, blob(100))).toBe(true);
    await cache.flush();

    const reloaded = new DiskFrameCache(backend, 1000);
    const frames = await reloaded.open('comp-a');
    expect([...frames].sort()).toEqual([0, 1]);
    expect(reloaded.usedBytes).toBe(200);
    expect((await reloaded.read('comp-a', 1))?.size).toBe(100);
    expect(await reloaded.read('comp-a', 7)).toBeNull();
  });

  it('evicts the least recently used composition when the budget is exceeded', async () => {
    const { backend, files } = memoryBackend();
    let clock = 0;
    const cache = new DiskFrameCache(backend, 300, () => ++clock);
    await cache.open('old');
    await cache.write('old', 0, blob(150));
    await cache.open('recent');
    await cache.write('recent', 0, blob(100));
    await cache.open('current');
    // Needs 150 bytes: dropping "old" (least recently used) is enough
    expect(await cache.write('current', 0, blob(150))).toBe(true);
    expect(files.has('old')).toBe(false);
    expect(files.has('recent')).toBe(true);
    expect(cache.usedBytes).toBe(250);
    // A frame bigger than the whole budget is refused
    expect(await cache.write('current', 1, blob(400))).toBe(false);
  });

  it('clears everything', async () => {
    const { backend, files } = memoryBackend();
    const cache = new DiskFrameCache(backend, 1000);
    await cache.open('a');
    await cache.write('a', 0, blob(10));
    await cache.clear();
    expect(files.size).toBe(0);
    expect(cache.usedBytes).toBe(0);
    expect((await cache.open('a')).size).toBe(0);
  });
});

describe('compositionCacheKey', () => {
  const parts = {
    compositionXml: '<scene/>',
    resolution: 'half',
    checkerboard: false,
    hiddenLayers: { b: true, a: false },
    mediaSignature: 'clip.mp4|1080x1920',
  };

  it('is stable for the same content and changes with anything that changes the frames', async () => {
    const key = await compositionCacheKey(parts);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(await compositionCacheKey({ ...parts, hiddenLayers: { a: false, b: true } })).toBe(key);
    expect(await compositionCacheKey({ ...parts, resolution: 'full' })).not.toBe(key);
    expect(await compositionCacheKey({ ...parts, compositionXml: '<scene title="x"/>' })).not.toBe(key);
    expect(await compositionCacheKey({ ...parts, mediaSignature: 'other.mp4|1080x1920' })).not.toBe(key);
  });
});
