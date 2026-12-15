import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AmEvaluatedContour, AmLayer, Vec2 } from '@web-motion/am-core';
import {
  AmAudioEngine,
  computeWaveformPeaks,
} from '../audio/audioEngine.js';
import {
  ShapeRasterizer,
  buildBuiltinShapeContours,
  computeContoursBounds,
  trimContoursByProgress,
} from './shapeRasterizer.js';
import { MediaManager } from './mediaManager.js';
import {
  loadGoogleFont,
  parseAmFontUri,
  wrapTextLines,
} from './textRasterizer.js';

function measureContourLength(contours: AmEvaluatedContour[]): number {
  let total = 0;
  for (const contour of contours) {
    const knots = contour.knots;
    const n = knots.length;
    if (n < 2) continue;
    const segCount = contour.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const k0 = knots[i]!;
      const k1 = knots[(i + 1) % n]!;
      if (!k0.curveOut && !k1.curveIn) {
        total += Math.hypot(k1.p.x - k0.p.x, k1.p.y - k0.p.y);
      } else {
        const c1 = k0.curveOut ?? k0.p;
        const c2 = k1.curveIn ?? k1.p;
        const steps = 128;
        let prev: Vec2 = k0.p;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const mt = 1 - t;
          const cur: Vec2 = {
            x:
              mt * mt * mt * k0.p.x +
              3 * mt * mt * t * c1.x +
              3 * mt * t * t * c2.x +
              t * t * t * k1.p.x,
            y:
              mt * mt * mt * k0.p.y +
              3 * mt * mt * t * c1.y +
              3 * mt * t * t * c2.y +
              t * t * t * k1.p.y,
          };
          total += Math.hypot(cur.x - prev.x, cur.y - prev.y);
          prev = cur;
        }
      }
    }
  }
  return total;
}

describe('parseAmFontUri', () => {
  it('parses googlefonts URI with name, weight, and italic', () => {
    const res = parseAmFontUri('googlefonts?name=Montserrat&weight=700&italic=1');
    expect(res).toEqual({
      source: 'googlefonts',
      family: 'Montserrat',
      weight: 700,
      italic: true,
      raw: 'googlefonts?name=Montserrat&weight=700&italic=1',
    });
  });

  it('parses com.google.android.gms.fonts URI with default weight & italic', () => {
    const res = parseAmFontUri('com.google.android.gms.fonts?name=Roboto');
    expect(res).toEqual({
      source: 'googlefonts',
      family: 'Roboto',
      weight: 400,
      italic: false,
      raw: 'com.google.android.gms.fonts?name=Roboto',
    });
  });

  it('parses imported font URI', () => {
    const res = parseAmFontUri('imported?name=Custom.ttf');
    expect(res).toEqual({
      source: 'imported',
      family: 'Custom.ttf',
      weight: 400,
      italic: false,
      raw: 'imported?name=Custom.ttf',
    });
  });

  it('parses systemfonts URI', () => {
    const res = parseAmFontUri('systemfonts?name=sans-serif');
    expect(res).toEqual({
      source: 'systemfonts',
      family: 'sans-serif',
      weight: 400,
      italic: false,
      raw: 'systemfonts?name=sans-serif',
    });
  });

  it('falls back to Roboto 400 on empty string', () => {
    const res = parseAmFontUri('');
    expect(res).toEqual({
      source: 'default',
      family: 'Roboto',
      weight: 400,
      italic: false,
      raw: '',
    });
  });

  it('safe no-ops loadGoogleFont in Node without DOM', async () => {
    await expect(loadGoogleFont('Montserrat', 700, true)).resolves.toBe(false);
  });
});

describe('wrapTextLines', () => {
  const monoCtx = {
    font: '400 20px monospace',
    measureText: (str: string) => ({ width: [...str].length * 10 }),
  };

  it('preserves explicit newlines and wraps words within wrapWidth', () => {
    const lines = wrapTextLines(monoCtx, 'hello world\nfoo bar baz', 70, 0, 20);
    expect(lines).toEqual(['hello', 'world', 'foo bar', 'baz']);
  });

  it('breaks overlong words and accounts for letterSpacingEm', () => {
    // 5 chars * 10px + 4 gaps * (0.5 * 20px = 10px) = 90px > 50px
    const lines = wrapTextLines(monoCtx, 'ABCDE', 50, 0.5, 20);
    expect(lines).toEqual(['ABC', 'DE']);
  });
});

describe('buildBuiltinShapeContours & computeContoursBounds', () => {
  it('builds .rect from size half-extents with exact bounds', () => {
    const contours = buildBuiltinShapeContours('.rect', {
      size: { x: 120, y: 80 },
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.closed).toBe(true);
    expect(contours![0]!.knots).toHaveLength(4);
    expect(computeContoursBounds(contours!)).toEqual({
      left: -120,
      top: -80,
      right: 120,
      bottom: 80,
    });
  });

  it('builds .circle from radius and from size with tight cubic bounds', () => {
    const byRadius = buildBuiltinShapeContours('.circle', { radius: 50 });
    expect(byRadius).not.toBeNull();
    const rBounds = computeContoursBounds(byRadius!);
    expect(rBounds.left).toBeCloseTo(-50, 3);
    expect(rBounds.right).toBeCloseTo(50, 3);
    expect(rBounds.top).toBeCloseTo(-50, 3);
    expect(rBounds.bottom).toBeCloseTo(50, 3);

    const bySize = buildBuiltinShapeContours('com.alightcreative.shapes.circle', {
      size: { x: 100, y: 60 },
    });
    expect(bySize).not.toBeNull();
    const sBounds = computeContoursBounds(bySize!);
    expect(sBounds.left).toBeCloseTo(-100, 3);
    expect(sBounds.right).toBeCloseTo(100, 3);
    expect(sBounds.top).toBeCloseTo(-60, 3);
    expect(sBounds.bottom).toBeCloseTo(60, 3);
  });

  it('builds .roundrect with 8 corner knots and exact outer bounds', () => {
    const contours = buildBuiltinShapeContours('.roundrect', {
      size: { x: 100, y: 50 },
      cornerRadius: 20,
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.closed).toBe(true);
    expect(contours![0]!.knots).toHaveLength(8);
    const b = computeContoursBounds(contours!);
    expect(b.left).toBeCloseTo(-100, 3);
    expect(b.right).toBeCloseTo(100, 3);
    expect(b.top).toBeCloseTo(-50, 3);
    expect(b.bottom).toBeCloseTo(50, 3);
  });

  it('builds .star with 2 * pointCount alternating knots', () => {
    const contours = buildBuiltinShapeContours('.star', {
      pointCount: 5,
      outerRadius: 100,
      innerRadius: 40,
      offsetAngle: 0,
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.closed).toBe(true);
    expect(contours![0]!.knots).toHaveLength(10);
    const b = computeContoursBounds(contours!);
    expect(b.top).toBeCloseTo(-100, 3);
    expect(b.left).toBeGreaterThanOrEqual(-100.01);
    expect(b.right).toBeLessThanOrEqual(100.01);
  });

  it('builds .triangle with exact vertex bounds', () => {
    const contours = buildBuiltinShapeContours('.triangle', {
      p1: { x: -80, y: 60 },
      p2: { x: 0, y: -90 },
      p3: { x: 70, y: 60 },
      closed: true,
    });
    expect(contours).not.toBeNull();
    expect(contours![0]!.knots).toHaveLength(3);
    expect(computeContoursBounds(contours!)).toEqual({
      left: -80,
      top: -90,
      right: 70,
      bottom: 60,
    });
  });

  it('returns null for unknown shape types', () => {
    expect(buildBuiltinShapeContours('.nonexistent_shape', {})).toBeNull();
  });
});

describe('ShapeRasterizer texture cache', () => {
  it('evicts by total bytes, not only by entry count', () => {
    const deleted: unknown[] = [];
    const fakeGl = { deleteTexture: (t: unknown) => deleted.push(t) } as unknown as WebGL2RenderingContext;
    const rasterizer = new ShapeRasterizer({ maxCacheEntries: 64 });
    // 4096x4096 RGBA = 64 MB per entry (a full-screen shape at 4x resolution scale)
    vi.spyOn(rasterizer, 'rasterizeToCanvas').mockReturnValue({
      canvas: { width: 4096, height: 4096 } as HTMLCanvasElement,
      bounds: { left: 0, top: 0, right: 1080, bottom: 1920 },
    });
    let texId = 0;
    vi.spyOn(rasterizer, 'uploadCanvasToTexture').mockImplementation(() => ({ id: ++texId }) as WebGLTexture);

    // Animated scale: every resolution step is a new cache key
    for (let step = 10; step < 20; step++) {
      rasterizer.rasterizeToTexture({ contours: [], cacheKey: `shp:1:color:${step}` }, fakeGl);
    }
    // 10 x 64 MB inserted, 256 MB budget -> only 4 stay cached
    expect(texId).toBe(10);
    expect(deleted).toHaveLength(6);
  });
});

describe('trimContoursByProgress', () => {
  it('trims rectangular perimeter accurately for 0..1, 0..0.5, and 0.25..0.75', () => {
    const rect = buildBuiltinShapeContours('.rect', {
      size: { x: 100, y: 100 },
    })!;
    // Perimeter = 4 * 200 = 800
    const full = trimContoursByProgress(rect, 0, 1);
    expect(full).toHaveLength(1);
    expect(full[0]!.closed).toBe(true);
    expect(measureContourLength(full)).toBeCloseTo(800, 2);

    const half = trimContoursByProgress(rect, 0, 0.5);
    expect(half).toHaveLength(1);
    expect(half[0]!.closed).toBe(false);
    expect(measureContourLength(half)).toBeCloseTo(400, 2);
    expect(half[0]!.knots[0]!.p).toEqual({ x: -100, y: -100 });
    expect(half[0]!.knots[half[0]!.knots.length - 1]!.p).toEqual({ x: 100, y: 100 });

    const mid = trimContoursByProgress(rect, 0.25, 0.75);
    expect(mid).toHaveLength(1);
    expect(mid[0]!.closed).toBe(false);
    expect(measureContourLength(mid)).toBeCloseTo(400, 2);
    expect(mid[0]!.knots[0]!.p.x).toBeCloseTo(100, 3);
    expect(mid[0]!.knots[0]!.p.y).toBeCloseTo(-100, 3);
    expect(mid[0]!.knots[mid[0]!.knots.length - 1]!.p.x).toBeCloseTo(-100, 3);
    expect(mid[0]!.knots[mid[0]!.knots.length - 1]!.p.y).toBeCloseTo(100, 3);
  });

  it('trims cubic Bezier circle accurately via de Casteljau subdivision', () => {
    const circle = buildBuiltinShapeContours('.circle', { radius: 100 })!;
    const fullLen = measureContourLength(circle);
    expect(fullLen).toBeCloseTo(2 * Math.PI * 100, 0);

    const half = trimContoursByProgress(circle, 0, 0.5);
    expect(half).toHaveLength(1);
    expect(half[0]!.closed).toBe(false);
    expect(measureContourLength(half)).toBeCloseTo(fullLen * 0.5, 0);

    const mid = trimContoursByProgress(circle, 0.25, 0.75);
    expect(mid).toHaveLength(1);
    expect(mid[0]!.closed).toBe(false);
    expect(measureContourLength(mid)).toBeCloseTo(fullLen * 0.5, 0);
    // Circle starts at (0, -100), so 0.25 is (100, 0) and 0.75 is (-100, 0)
    expect(mid[0]!.knots[0]!.p.x).toBeCloseTo(100, 1);
    expect(mid[0]!.knots[0]!.p.y).toBeCloseTo(0, 1);
    const lastKnot = mid[0]!.knots[mid[0]!.knots.length - 1]!;
    expect(lastKnot.p.x).toBeCloseTo(-100, 1);
    expect(lastKnot.p.y).toBeCloseTo(0, 1);
  });

  it('returns empty array when start >= end', () => {
    const rect = buildBuiltinShapeContours('.rect', { size: { x: 50, y: 50 } })!;
    expect(trimContoursByProgress(rect, 0.5, 0.5)).toEqual([]);
    expect(trimContoursByProgress(rect, 0.8, 0.2)).toEqual([]);
  });
});

describe('computeWaveformPeaks', () => {
  it('computes max absolute amplitude per bucket for mono channels', () => {
    const mono = new Float32Array([0.1, -0.5, 0.2, 0.8, -0.3, 0.4]);
    const peaks = computeWaveformPeaks([mono], 3);
    expect(peaks).toBeInstanceOf(Float32Array);
    expect(peaks).toHaveLength(3);
    expect(peaks[0]).toBeCloseTo(0.5, 5);
    expect(peaks[1]).toBeCloseTo(0.8, 5);
    expect(peaks[2]).toBeCloseTo(0.4, 5);
  });

  it('computes max absolute amplitude across stereo and mismatched-length channels', () => {
    const left = new Float32Array([0.2, 0.1, 0.3, 0.4]);
    const right = new Float32Array([-0.9, 0.25]);
    const peaks = computeWaveformPeaks([left, right], 2);
    expect(peaks).toHaveLength(2);
    expect(peaks[0]).toBeCloseTo(0.9, 5);
    expect(peaks[1]).toBeCloseTo(0.4, 5);
  });

  it('clamps clipped samples to [0..1] and ignores non-finite samples', () => {
    const clipped = new Float32Array([1.75, -2.5, Number.NaN, Number.POSITIVE_INFINITY, 0.35, -0.6]);
    const peaks = computeWaveformPeaks([clipped], 3);
    expect(peaks).toHaveLength(3);
    expect(peaks[0]).toBe(1);
    expect(peaks[1]).toBe(0);
    expect(peaks[2]).toBeCloseTo(0.6, 5);
  });

  it('handles edge cases: zero/negative buckets, empty channels, and short buffers', () => {
    const sample = new Float32Array([0.25, -0.75]);

    expect(computeWaveformPeaks([sample], 0)).toHaveLength(0);
    expect(computeWaveformPeaks([sample], -4)).toHaveLength(0);
    expect(computeWaveformPeaks([sample], Number.NaN)).toHaveLength(0);

    const emptyChannels = computeWaveformPeaks([], 4);
    expect(Array.from(emptyChannels)).toEqual([0, 0, 0, 0]);

    const zeroLenChannel = computeWaveformPeaks([new Float32Array(0)], 3);
    expect(Array.from(zeroLenChannel)).toEqual([0, 0, 0]);

    // Short buffer (2 samples stretched across 6 buckets): no zero gaps
    const shortPeaks = computeWaveformPeaks([sample], 6);
    expect(shortPeaks).toHaveLength(6);
    expect(shortPeaks[0]).toBeCloseTo(0.25, 5);
    expect(shortPeaks[1]).toBeCloseTo(0.25, 5);
    expect(shortPeaks[2]).toBeCloseTo(0.25, 5);
    expect(shortPeaks[3]).toBeCloseTo(0.75, 5);
    expect(shortPeaks[4]).toBeCloseTo(0.75, 5);
    expect(shortPeaks[5]).toBeCloseTo(0.75, 5);
  });
});

interface MockAudioBufferLike {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly duration: number;
  readonly sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

function createMockAudioBuffer(
  channels: Float32Array[],
  sampleRate = 48000,
  durationSec?: number,
): AudioBuffer {
  const length = channels[0]?.length ?? 0;
  const mock: MockAudioBufferLike = {
    numberOfChannels: channels.length,
    length,
    sampleRate,
    duration: durationSec ?? length / sampleRate,
    getChannelData: (ch: number) => channels[ch]!,
  };
  return mock as unknown as AudioBuffer;
}

function makeAudioLayer(overrides: Partial<AmLayer> = {}): AmLayer {
  return {
    tag: 'audio',
    id: 'aud-1',
    startTime: 0,
    endTime: 1000,
    src: 'media:song.mp3',
    transform: {
      location: { value: { x: 0, y: 0, z: 0 }, keyframes: [], keyed: false },
      pivot: { value: { x: 0, y: 0 }, keyframes: [], keyed: false },
      rotation: { value: 0, keyframes: [], keyed: false },
      scale: { value: { x: 1, y: 1 }, keyframes: [], keyed: false },
      skew: { value: { x: 0, y: 0 }, keyframes: [], keyed: false },
      opacity: { value: 1, keyframes: [], keyed: false },
      size: { value: 1, keyframes: [], keyed: false },
      orientation: { value: 0, keyframes: [], keyed: false },
    },
    effects: [],
    effectIds: [],
    edgeDecorations: [],
    shapeProperties: {},
    ...overrides,
  };
}

describe('AmAudioEngine waveforms, eager decoding & offline mix', () => {
  const originalOfflineCtor = (globalThis as Record<string, unknown>).OfflineAudioContext;

  afterEach(() => {
    if (originalOfflineCtor === undefined) {
      delete (globalThis as Record<string, unknown>).OfflineAudioContext;
    } else {
      (globalThis as Record<string, unknown>).OfflineAudioContext = originalOfflineCtor;
    }
  });

  it('eagerly decodes via OfflineAudioContext, caches waveforms by uri+buckets, and invalidates on reload', async () => {
    const buf1 = createMockAudioBuffer(
      [new Float32Array([0.2, -0.6, 0.4, 0.9])],
      44100,
      2.0,
    );
    const buf2 = createMockAudioBuffer(
      [new Float32Array([0.1, 0.1, 0.5, -0.5])],
      48000,
      1.5,
    );
    let decodeCall = 0;

    class FakeOfflineAudioContext {
      constructor(
        public numberOfChannels: number,
        public length: number,
        public sampleRate: number,
      ) {}
      async decodeAudioData(_data: ArrayBuffer): Promise<AudioBuffer> {
        decodeCall++;
        return decodeCall === 1 ? buf1 : buf2;
      }
    }

    (globalThis as Record<string, unknown>).OfflineAudioContext = FakeOfflineAudioContext;

    const engine = new AmAudioEngine();
    const onDecoded = vi.fn();
    engine.setOnAudioDecoded(onDecoded);

    expect(engine.hasDecodedAudio('media:song.mp3')).toBe(false);
    expect(engine.getAudioBuffer('media:song.mp3')).toBeNull();
    expect(engine.getWaveform('media:song.mp3', 2)).toBeNull();

    await engine.loadAudioFile('media:song.mp3', new ArrayBuffer(16));

    expect(onDecoded).toHaveBeenCalledTimes(1);
    expect(onDecoded).toHaveBeenCalledWith('media:song.mp3');
    expect(engine.hasDecodedAudio('media:song.mp3')).toBe(true);
    expect(engine.getAudioBuffer('media:song.mp3')).toBe(buf1);

    const wf2a = engine.getWaveform('media:song.mp3', 2);
    const wf2b = engine.getWaveform('media:song.mp3', 2);
    const wf4 = engine.getWaveform('media:song.mp3', 4);

    expect(wf2a).not.toBeNull();
    expect(wf2b).toBe(wf2a); // Cached instance hit
    expect(wf4).not.toBe(wf2a); // Separate cache entry for different bucketCount
    expect(wf2a!.durationSec).toBe(2.0);
    expect(wf2a!.sampleRate).toBe(44100);
    expect(wf2a!.peaks[0]).toBeCloseTo(0.6, 5);
    expect(wf2a!.peaks[1]).toBeCloseTo(0.9, 5);
    expect(wf4!.peaks).toHaveLength(4);

    // Reloading the same URI invalidates cached waveform and updates decoded buffer
    await engine.loadAudioFile('media:song.mp3', new ArrayBuffer(32));
    expect(onDecoded).toHaveBeenCalledTimes(2);
    const wf2After = engine.getWaveform('media:song.mp3', 2);
    expect(wf2After).not.toBe(wf2a);
    expect(wf2After!.durationSec).toBe(1.5);
    expect(wf2After!.sampleRate).toBe(48000);
    expect(wf2After!.peaks[0]).toBeCloseTo(0.1, 5);
    expect(wf2After!.peaks[1]).toBeCloseTo(0.5, 5);

    engine.dispose();
  });

  it('renders offline stereo mix respecting timing, speed, loop, and animated gain ramps', async () => {
    const decodedBuf = createMockAudioBuffer(
      [new Float32Array([0.5, 0.5]), new Float32Array([0.5, 0.5])],
      48000,
      10.0,
    );
    const renderedMix = createMockAudioBuffer(
      [new Float32Array(48000), new Float32Array(48000)],
      48000,
      1.0,
    );

    interface ScheduledSource {
      buffer: AudioBuffer | null;
      playbackRate: { value: number };
      loop: boolean;
      loopStart: number;
      loopEnd: number;
      starts: Array<[number, number]>;
      stops: number[];
      gainEvents: Array<{ kind: 'set' | 'ramp'; value: number; time: number }>;
    }
    const scheduledSources: ScheduledSource[] = [];
    let lastOfflineCtorArgs: [number, number, number] | null = null;

    class FakeOfflineAudioContext {
      public destination = {};
      constructor(
        public numberOfChannels: number,
        public length: number,
        public sampleRate: number,
      ) {
        lastOfflineCtorArgs = [numberOfChannels, length, sampleRate];
      }
      async decodeAudioData(_data: ArrayBuffer): Promise<AudioBuffer> {
        return decodedBuf;
      }
      createBufferSource() {
        const rec: ScheduledSource = {
          buffer: null,
          playbackRate: { value: 1 },
          loop: false,
          loopStart: 0,
          loopEnd: 0,
          starts: [],
          stops: [],
          gainEvents: [],
        };
        scheduledSources.push(rec);
        return {
          get buffer() {
            return rec.buffer;
          },
          set buffer(b: AudioBuffer | null) {
            rec.buffer = b;
          },
          playbackRate: rec.playbackRate,
          get loop() {
            return rec.loop;
          },
          set loop(v: boolean) {
            rec.loop = v;
          },
          get loopStart() {
            return rec.loopStart;
          },
          set loopStart(v: number) {
            rec.loopStart = v;
          },
          get loopEnd() {
            return rec.loopEnd;
          },
          set loopEnd(v: number) {
            rec.loopEnd = v;
          },
          connect(node: { __rec?: ScheduledSource }) {
            node.__rec = rec;
          },
          start(when = 0, offset = 0) {
            rec.starts.push([when, offset]);
          },
          stop(when = 0) {
            rec.stops.push(when);
          },
        };
      }
      createGain() {
        const node: {
          __rec?: ScheduledSource;
          gain: {
            value: number;
            setValueAtTime: (value: number, time: number) => void;
            linearRampToValueAtTime: (value: number, time: number) => void;
          };
          connect: (_dest: unknown) => void;
        } = {
          gain: {
            value: 1,
            setValueAtTime: (value: number, time: number) => {
              const target = node.__rec ?? scheduledSources[scheduledSources.length - 1];
              target?.gainEvents.push({ kind: 'set', value, time });
            },
            linearRampToValueAtTime: (value: number, time: number) => {
              const target = node.__rec ?? scheduledSources[scheduledSources.length - 1];
              target?.gainEvents.push({ kind: 'ramp', value, time });
            },
          },
          connect() {},
        };
        return node;
      }
      async startRendering(): Promise<AudioBuffer> {
        return renderedMix;
      }
    }

    (globalThis as Record<string, unknown>).OfflineAudioContext = FakeOfflineAudioContext;

    const engine = new AmAudioEngine();
    await engine.loadAudioFile('media:song.mp3', new ArrayBuffer(8));

    // Returns null for zero/negative duration or hidden layers
    expect(await engine.renderOfflineMix([makeAudioLayer()], 0)).toBeNull();
    expect(
      await engine.renderOfflineMix([makeAudioLayer({ hidden: true })], 1000),
    ).toBeNull();

    const animatedLayer = makeAudioLayer({
      id: 'aud-anim',
      startTime: 200,
      endTime: 600,
      inTime: 1000,
      outTime: 5000,
      speed: 2,
      loop: true,
      gain: {
        value: 1,
        keyed: true,
        keyframes: [
          { t: 0, value: 0 },
          { t: 1, value: 1 },
        ],
      },
    });

    const out = await engine.renderOfflineMix(
      [animatedLayer],
      1000,
      48000,
      (layer, timeMs) => {
        const t = (timeMs - layer.startTime) / (layer.endTime - layer.startTime);
        return Math.max(0, Math.min(1, t));
      },
    );

    expect(out).toBe(renderedMix);
    expect(lastOfflineCtorArgs).toEqual([2, 48000, 48000]);
    expect(scheduledSources).toHaveLength(1);

    const src = scheduledSources[0]!;
    expect(src.buffer).toBe(decodedBuf);
    expect(src.playbackRate.value).toBe(2);
    expect(src.loop).toBe(true);
    expect(src.loopStart).toBeCloseTo(1.0, 5);
    expect(src.loopEnd).toBeCloseTo(5.0, 5);
    expect(src.starts).toEqual([[0.2, 1.0]]);
    expect(src.stops).toEqual([0.6]);

    // Animated gain sampled every 50ms from 200ms to 600ms (1 setValueAtTime + 8 linearRampToValueAtTime)
    expect(src.gainEvents[0]).toEqual({ kind: 'set', value: 0, time: 0.2 });
    const lastEvt = src.gainEvents[src.gainEvents.length - 1]!;
    expect(lastEvt.kind).toBe('ramp');
    expect(lastEvt.time).toBeCloseTo(0.6, 5);
    expect(lastEvt.value).toBeCloseTo(1, 5);
    expect(src.gainEvents.length).toBeGreaterThanOrEqual(8);

    engine.dispose();
  });
});

describe('MediaManager offline video seek and mipmaps', () => {
  const originalHtmlVideoElement = (globalThis as Record<string, unknown>).HTMLVideoElement;
  const originalHtmlImageElement = (globalThis as Record<string, unknown>).HTMLImageElement;

  afterEach(() => {
    if (originalHtmlVideoElement === undefined) {
      delete (globalThis as Record<string, unknown>).HTMLVideoElement;
    } else {
      (globalThis as Record<string, unknown>).HTMLVideoElement = originalHtmlVideoElement;
    }
    if (originalHtmlImageElement === undefined) {
      delete (globalThis as Record<string, unknown>).HTMLImageElement;
    } else {
      (globalThis as Record<string, unknown>).HTMLImageElement = originalHtmlImageElement;
    }
  });

  it('awaits video seeked event during seekVideoAndWait and suppresses redundant async rerenders', async () => {
    class FakeVideoElement {
      public readyState = 4;
      public duration = 5.0;
      public videoWidth = 1080;
      public videoHeight = 1920;
      public width = 1080;
      public height = 1920;
      public seeking = false;
      private _currentTime = 0;
      private listeners = new Map<string, Set<() => void>>();

      get currentTime(): number {
        return this._currentTime;
      }
      set currentTime(val: number) {
        this._currentTime = val;
        this.seeking = true;
        setTimeout(() => {
          this.seeking = false;
          this.emit('seeked');
        }, 5);
      }

      addEventListener(type: string, fn: () => void): void {
        let set = this.listeners.get(type);
        if (!set) {
          set = new Set();
          this.listeners.set(type, set);
        }
        set.add(fn);
      }
      removeEventListener(type: string, fn: () => void): void {
        this.listeners.get(type)?.delete(fn);
      }
      emit(type: string): void {
        for (const fn of Array.from(this.listeners.get(type) ?? [])) {
          fn();
        }
      }
      pause(): void {}
      removeAttribute(): void {}
      load(): void {}
    }

    (globalThis as Record<string, unknown>).HTMLVideoElement = FakeVideoElement;
    const onFrameReady = vi.fn();
    const mgr = new MediaManager({ onMediaFrameReady: onFrameReady });
    const fakeVideo = new FakeVideoElement();
    mgr.linkElement('video:clip.mp4', fakeVideo as unknown as HTMLVideoElement, 'clip.mp4');

    mgr.setSuppressFrameReadyCallback(true);
    await mgr.seekVideoAndWait('video:clip.mp4', 1250);
    mgr.setSuppressFrameReadyCallback(false);

    expect(fakeVideo.currentTime).toBeCloseTo(1.25, 4);
    expect(fakeVideo.seeking).toBe(false);
    expect(onFrameReady).not.toHaveBeenCalled();

    // Already at target time -> resolves immediately without triggering another seek
    const beforeSeek = fakeVideo.currentTime;
    await mgr.seekVideoAndWait('video:clip.mp4', 1250);
    expect(fakeVideo.currentTime).toBe(beforeSeek);
  });

  it('plays videos during playback instead of seeking every frame, and pauses them on stop', () => {
    class FakeVideoElement {
      public readyState = 4;
      public duration = 8;
      public videoWidth = 540;
      public videoHeight = 960;
      public seeking = false;
      public paused = true;
      public playbackRate = 1;
      public seeks = 0;
      private _currentTime = 0;
      get currentTime(): number {
        return this._currentTime;
      }
      set currentTime(val: number) {
        this._currentTime = val;
        this.seeks += 1;
      }
      advance(sec: number): void {
        this._currentTime += sec;
      }
      play(): Promise<void> {
        this.paused = false;
        return Promise.resolve();
      }
      pause(): void {
        this.paused = true;
      }
      addEventListener(): void {}
      removeEventListener(): void {}
      removeAttribute(): void {}
      load(): void {}
    }
    (globalThis as Record<string, unknown>).HTMLVideoElement = FakeVideoElement;
    const fakeGl = {
      createTexture: () => ({}),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      pixelStorei: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D: vi.fn(),
      generateMipmap: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const mgr = new MediaManager();
    const video = new FakeVideoElement();
    mgr.linkElement('vid:clip.mp4', video as unknown as HTMLVideoElement, 'clip.mp4');

    mgr.setPlayback(true, 2);
    for (let frame = 1; frame <= 60; frame++) {
      video.advance(1 / 60);
      mgr.beginFrame();
      mgr.getTextureForUri(fakeGl, 'vid:clip.mp4', (frame * 1000) / 60);
      mgr.endFrame();
    }
    expect(video.paused).toBe(false);
    expect(video.playbackRate).toBe(2);
    expect(video.seeks).toBe(0);

    // A jump (loop wrap / scrub while playing) resyncs with one seek
    mgr.beginFrame();
    mgr.getTextureForUri(fakeGl, 'vid:clip.mp4', 4000);
    mgr.endFrame();
    expect(video.seeks).toBe(1);

    // Layer no longer active this frame -> its video pauses
    mgr.beginFrame();
    mgr.endFrame();
    expect(video.paused).toBe(true);

    // Stopping playback returns to exact per-frame seeking
    mgr.setPlayback(false);
    mgr.getTextureForUri(fakeGl, 'vid:clip.mp4', 1234);
    expect(video.paused).toBe(true);
    expect(video.currentTime).toBeCloseTo(1.234, 3);
  });

  it('generates mipmaps with LINEAR_MIPMAP_LINEAR for static images but keeps LINEAR for videos', () => {
    class FakeImageElement {
      public naturalWidth = 1080;
      public naturalHeight = 1920;
      public width = 1080;
      public height = 1920;
    }
    class FakeVideoElement {
      public readyState = 4;
      public duration = 5;
      public videoWidth = 1080;
      public videoHeight = 1920;
      public width = 1080;
      public height = 1920;
      public seeking = false;
      public currentTime = 0;
      addEventListener(): void {}
      removeEventListener(): void {}
      pause(): void {}
      removeAttribute(): void {}
      load(): void {}
    }

    (globalThis as Record<string, unknown>).HTMLImageElement = FakeImageElement;
    (globalThis as Record<string, unknown>).HTMLVideoElement = FakeVideoElement;

    const texParams: Array<[number, number]> = [];
    const generateMipmap = vi.fn();
    const fakeGl = {
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      LINEAR_MIPMAP_LINEAR: 0x2703,
      CLAMP_TO_EDGE: 0x812f,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      createTexture: () => ({}),
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      pixelStorei: vi.fn(),
      texParameteri: (_target: number, pname: number, param: number) => {
        texParams.push([pname, param]);
      },
      texImage2D: vi.fn(),
      generateMipmap,
    } as unknown as WebGL2RenderingContext;

    const mgr = new MediaManager();
    mgr.linkElement('img:hero.png', new FakeImageElement() as unknown as HTMLImageElement, 'hero.png');
    mgr.getTextureForUri(fakeGl, 'img:hero.png');

    expect(generateMipmap).toHaveBeenCalledTimes(1);
    expect(texParams).toContainEqual([fakeGl.TEXTURE_MIN_FILTER, fakeGl.LINEAR_MIPMAP_LINEAR]);

    texParams.length = 0;
    generateMipmap.mockClear();

    mgr.linkElement('vid:clip.mp4', new FakeVideoElement() as unknown as HTMLVideoElement, 'clip.mp4');
    mgr.getTextureForUri(fakeGl, 'vid:clip.mp4', 0);

    expect(generateMipmap).not.toHaveBeenCalled();
    expect(texParams).toContainEqual([fakeGl.TEXTURE_MIN_FILTER, fakeGl.LINEAR]);
  });

  it('clears all previous project media records and WebGL textures cleanly on clear()', () => {
    const deleteTexture = vi.fn();
    const fakeGl = {
      TEXTURE0: 0x84c0,
      TEXTURE_2D: 0x0de1,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      LINEAR_MIPMAP_LINEAR: 0x2703,
      CLAMP_TO_EDGE: 0x812f,
      UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
      UNPACK_FLIP_Y_WEBGL: 0x9240,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      createTexture: () => ({ id: Math.random() }),
      deleteTexture,
      activeTexture: vi.fn(),
      bindTexture: vi.fn(),
      pixelStorei: vi.fn(),
      texParameteri: vi.fn(),
      texImage2D: vi.fn(),
      generateMipmap: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const mgr = new MediaManager();
    mgr.registerProjectMedia([
      { uri: 'amproj:projectA_1.png', filename: 'a1.png', type: 'image/png', width: 64, height: 64 },
      { uri: 'amproj:projectA_2.mp4', filename: 'a2.mp4', type: 'video/mp4', width: 128, height: 128 },
    ]);
    mgr.linkElement('amproj:projectA_1.png', {} as HTMLImageElement, 'a1.png');
    mgr.getTextureForUri(fakeGl, 'amproj:projectA_1.png');
    expect(mgr.getEntries()).toHaveLength(2);

    // Switching projects clears all previous records and frees GPU textures
    mgr.clear(fakeGl);
    expect(mgr.getEntries()).toEqual([]);
    expect(deleteTexture).toHaveBeenCalledTimes(1);

    // Registering Project B contains only Project B media (no leakage from Project A)
    mgr.registerProjectMedia([
      { uri: 'amproj:projectB_1.jpg', filename: 'b1.jpg', type: 'image/jpeg', width: 32, height: 32 },
    ]);
    expect(mgr.getEntries().map((e) => e.uri)).toEqual(['amproj:projectB_1.jpg']);
  });

  it('clears decoded audio buffers and waveform caches on AmAudioEngine.clear()', async () => {
    const engine = new AmAudioEngine();
    const buf = createMockAudioBuffer([new Float32Array([0.5, -0.5, 0.25, -0.25])], 48000, 1);
    const originalOffline = (globalThis as Record<string, unknown>).OfflineAudioContext;
    (globalThis as Record<string, unknown>).OfflineAudioContext = class {
      decodeAudioData() {
        return Promise.resolve(buf);
      }
    };
    try {
      await engine.loadAudioFile('amproj:projA.mp3', new ArrayBuffer(16));
      expect(engine.getAudioBuffer('amproj:projA.mp3')).toBe(buf);
      expect(engine.getWaveform('amproj:projA.mp3', 4)).not.toBeNull();

      engine.clear();
      expect(engine.getAudioBuffer('amproj:projA.mp3')).toBeNull();
      expect(engine.getWaveform('amproj:projA.mp3', 4)).toBeNull();
    } finally {
      if (originalOffline === undefined) {
        delete (globalThis as Record<string, unknown>).OfflineAudioContext;
      } else {
        (globalThis as Record<string, unknown>).OfflineAudioContext = originalOffline;
      }
    }
  });
});
