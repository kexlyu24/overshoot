import { afterEach, describe, expect, it, vi } from 'vitest';
import { timeFromFrameNumber, type AmProject } from '@web-motion/am-core';
import { patchMp4 } from './mp4QualityBypass';
import {
  computeScaledDimensions,
  exportProjectToMp4,
  isWebCodecsMp4Supported,
  normalizeEvenDimension,
  probeAacCodec,
  probeH264Codec,
  resolveProjectBaseDimensions,
  type Mp4ExportProgress,
  type Mp4ExportRenderer,
} from './mp4Exporter';

// ---------------------------------------------------------------------------
// Helpers & WebCodecs Mocks
// ---------------------------------------------------------------------------

function makeProject(overrides: Partial<AmProject['scene']> = {}): AmProject {
  return {
    scene: {
      title: 'Export Test',
      width: 1080,
      height: 1920,
      fps: 30,
      fphs: 3000,
      totalTime: 500,
      bgcolor: '#ff000000',
      bgcolorRgba: { r: 0, g: 0, b: 0, a: 1 },
      ...overrides,
    },
    media: [],
    bookmarks: [],
    layers: [],
  };
}

function makeFakeCanvas(width: number, height: number): HTMLCanvasElement {
  return { width, height } as unknown as HTMLCanvasElement;
}

function makeFakeAudioBuffer(
  sampleRate: number,
  numberOfChannels: number,
  length: number,
): AudioBuffer {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const data = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      // Distinct deterministic waveform per channel so planar packing can be verified
      data[i] = (ch + 1) * 0.1 + i * 1e-5;
    }
    channels.push(data);
  }
  return {
    sampleRate,
    numberOfChannels,
    length,
    duration: length / sampleRate,
    getChannelData(channel: number): Float32Array {
      const ch = channels[channel];
      if (!ch) throw new RangeError(`Invalid channel index ${channel}`);
      return ch;
    },
  } as unknown as AudioBuffer;
}

/** Minimal valid-shaped AVCDecoderConfigurationRecord for mp4-muxer's `avcC` box. */
const FAKE_AVC_DESCRIPTION = new Uint8Array([
  0x01, 0x64, 0x00, 0x33, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x33, 0x01, 0x00, 0x04, 0x68,
  0xee, 0x3c, 0x80,
]);

/** AAC-LC 48kHz stereo AudioSpecificConfig bytes (for `esds` box). */
const FAKE_AAC_DESCRIPTION = new Uint8Array([0x11, 0x90]);

interface InstalledMockState {
  videoFrames: Array<{
    source: unknown;
    timestamp: number;
    duration: number | null;
    closed: boolean;
  }>;
  encodedVideoCalls: Array<{
    timestamp: number;
    duration: number | null;
    keyFrame: boolean;
  }>;
  audioDatas: Array<{
    format: AudioSampleFormat;
    sampleRate: number;
    numberOfChannels: number;
    numberOfFrames: number;
    timestamp: number;
    data: Float32Array;
    closed: boolean;
  }>;
  videoEncoderConfigs: VideoEncoderConfig[];
  audioEncoderConfigs: AudioEncoderConfig[];
  videoEncoderClosed: number;
  audioEncoderClosed: number;
  videoEncoderFlushed: number;
  audioEncoderFlushed: number;
  probedVideoConfigs: VideoEncoderConfig[];
}

interface MockWebCodecsOptions {
  supportedVideoPredicate?: (config: VideoEncoderConfig) => boolean;
  supportedAudioPredicate?: (config: AudioEncoderConfig) => boolean;
  failOnVideoFrameIndex?: number;
  omitChunkDuration?: boolean;
}

const originalGlobals = new Map<string, PropertyDescriptor | undefined>();

function setGlobal(name: string, value: unknown): void {
  if (!originalGlobals.has(name)) {
    originalGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  }
  Object.defineProperty(globalThis, name, {
    value,
    configurable: true,
    writable: true,
  });
}

function restoreGlobals(): void {
  for (const [name, desc] of originalGlobals.entries()) {
    if (desc === undefined) {
      delete (globalThis as Record<string, unknown>)[name];
    } else {
      Object.defineProperty(globalThis, name, desc);
    }
  }
  originalGlobals.clear();
}

function installMockWebCodecs(opts: MockWebCodecsOptions = {}): InstalledMockState {
  const state: InstalledMockState = {
    videoFrames: [],
    encodedVideoCalls: [],
    audioDatas: [],
    videoEncoderConfigs: [],
    audioEncoderConfigs: [],
    videoEncoderClosed: 0,
    audioEncoderClosed: 0,
    videoEncoderFlushed: 0,
    audioEncoderFlushed: 0,
    probedVideoConfigs: [],
  };

  class MockEncodedVideoChunk {
    readonly type: EncodedVideoChunkType;
    readonly timestamp: number;
    readonly duration: number | null;
    readonly byteLength: number;
    private readonly payload: Uint8Array;

    constructor(init: {
      type: EncodedVideoChunkType;
      timestamp: number;
      duration: number | null;
      data: Uint8Array;
    }) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this.payload = init.data;
      this.byteLength = init.data.byteLength;
    }

    copyTo(dest: AllowSharedBufferSource): void {
      if (dest instanceof Uint8Array) {
        dest.set(this.payload);
      } else if (ArrayBuffer.isView(dest)) {
        new Uint8Array(dest.buffer, dest.byteOffset, dest.byteLength).set(this.payload);
      } else {
        new Uint8Array(dest).set(this.payload);
      }
    }
  }

  class MockEncodedAudioChunk {
    readonly type: EncodedAudioChunkType;
    readonly timestamp: number;
    readonly duration: number | null;
    readonly byteLength: number;
    private readonly payload: Uint8Array;

    constructor(init: {
      type: EncodedAudioChunkType;
      timestamp: number;
      duration: number | null;
      data: Uint8Array;
    }) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this.payload = init.data;
      this.byteLength = init.data.byteLength;
    }

    copyTo(dest: AllowSharedBufferSource): void {
      if (dest instanceof Uint8Array) {
        dest.set(this.payload);
      } else if (ArrayBuffer.isView(dest)) {
        new Uint8Array(dest.buffer, dest.byteOffset, dest.byteLength).set(this.payload);
      } else {
        new Uint8Array(dest).set(this.payload);
      }
    }
  }

  class MockVideoFrame {
    readonly source: unknown;
    readonly timestamp: number;
    readonly duration: number | null;
    closed = false;

    constructor(source: CanvasImageSource, init?: VideoFrameInit) {
      this.source = source;
      this.timestamp = init?.timestamp ?? 0;
      this.duration = init?.duration ?? null;
      state.videoFrames.push(this);
    }

    close(): void {
      this.closed = true;
    }
  }

  class MockAudioData {
    readonly format: AudioSampleFormat;
    readonly sampleRate: number;
    readonly numberOfChannels: number;
    readonly numberOfFrames: number;
    readonly timestamp: number;
    readonly data: Float32Array;
    closed = false;

    constructor(init: AudioDataInit) {
      this.format = init.format;
      this.sampleRate = init.sampleRate;
      this.numberOfChannels = init.numberOfChannels;
      this.numberOfFrames = init.numberOfFrames;
      this.timestamp = init.timestamp;
      const view =
        init.data instanceof Float32Array
          ? new Float32Array(init.data)
          : new Float32Array(
              ArrayBuffer.isView(init.data)
                ? init.data.buffer.slice(init.data.byteOffset, init.data.byteOffset + init.data.byteLength)
                : init.data.slice(0),
            );
      this.data = view;
      state.audioDatas.push(this);
    }

    close(): void {
      this.closed = true;
    }
  }

  class MockVideoEncoder {
    state: CodecState = 'unconfigured';
    encodeQueueSize = 0;
    private readonly outputCb: EncodedVideoChunkOutputCallback;
    private readonly errorCb: WebCodecsErrorCallback;
    private configuredCodec = 'avc1.640033';
    private sentDecoderConfig = false;
    private encodeCount = 0;

    static async isConfigSupported(config: VideoEncoderConfig): Promise<VideoEncoderSupport> {
      state.probedVideoConfigs.push({ ...config });
      const supported = opts.supportedVideoPredicate ? opts.supportedVideoPredicate(config) : true;
      return { supported, config: supported ? { ...config } : undefined };
    }

    constructor(init: VideoEncoderInit) {
      this.outputCb = init.output;
      this.errorCb = init.error;
    }

    configure(config: VideoEncoderConfig): void {
      this.state = 'configured';
      this.configuredCodec = config.codec;
      state.videoEncoderConfigs.push({ ...config });
    }

    encode(frame: MockVideoFrame, encodeOpts?: VideoEncoderEncodeOptions): void {
      if (this.state !== 'configured') {
        throw new Error('VideoEncoder is not configured');
      }
      const idx = this.encodeCount++;
      const isKey = Boolean(encodeOpts?.keyFrame);
      state.encodedVideoCalls.push({
        timestamp: frame.timestamp,
        duration: frame.duration,
        keyFrame: isKey,
      });

      if (opts.failOnVideoFrameIndex !== undefined && idx === opts.failOnVideoFrameIndex) {
        this.state = 'closed';
        queueMicrotask(() => {
          this.errorCb(new DOMException('Simulated hardware encode failure', 'EncodingError'));
        });
        return;
      }

      const payload = new Uint8Array([0x00, 0x00, 0x00, 0x04, isKey ? 0x65 : 0x41, idx & 0xff, 0xaa, 0xbb]);
      const chunk = new MockEncodedVideoChunk({
        type: isKey ? 'key' : 'delta',
        timestamp: frame.timestamp,
        duration: opts.omitChunkDuration ? null : (frame.duration ?? 33_333),
        data: payload,
      });

      const meta: EncodedVideoChunkMetadata = !this.sentDecoderConfig
        ? {
            decoderConfig: {
              codec: this.configuredCodec,
              description: FAKE_AVC_DESCRIPTION,
            },
          }
        : {};
      this.sentDecoderConfig = true;

      this.outputCb(chunk as unknown as EncodedVideoChunk, meta);
    }

    async flush(): Promise<void> {
      state.videoEncoderFlushed++;
    }

    close(): void {
      if (this.state !== 'closed') {
        this.state = 'closed';
        state.videoEncoderClosed++;
      }
    }
  }

  class MockAudioEncoder {
    state: CodecState = 'unconfigured';
    encodeQueueSize = 0;
    private readonly outputCb: EncodedAudioChunkOutputCallback;
    private configuredConfig: AudioEncoderConfig | null = null;
    private sentDecoderConfig = false;

    static async isConfigSupported(config: AudioEncoderConfig): Promise<AudioEncoderSupport> {
      const supported = opts.supportedAudioPredicate ? opts.supportedAudioPredicate(config) : true;
      return { supported, config: supported ? { ...config } : undefined };
    }

    constructor(init: AudioEncoderInit) {
      this.outputCb = init.output;
    }

    configure(config: AudioEncoderConfig): void {
      this.state = 'configured';
      this.configuredConfig = { ...config };
      state.audioEncoderConfigs.push({ ...config });
    }

    encode(audioData: MockAudioData): void {
      if (this.state !== 'configured' || !this.configuredConfig) {
        throw new Error('AudioEncoder is not configured');
      }
      const durationUs = Math.round((audioData.numberOfFrames * 1_000_000) / audioData.sampleRate);
      const chunk = new MockEncodedAudioChunk({
        type: 'key',
        timestamp: audioData.timestamp,
        duration: durationUs,
        data: new Uint8Array([0x21, 0x10, 0x04, 0x60, 0x8c, 0x1c]),
      });

      const meta: EncodedAudioChunkMetadata = !this.sentDecoderConfig
        ? {
            decoderConfig: {
              codec: this.configuredConfig.codec,
              sampleRate: this.configuredConfig.sampleRate,
              numberOfChannels: this.configuredConfig.numberOfChannels,
              description: FAKE_AAC_DESCRIPTION,
            },
          }
        : {};
      this.sentDecoderConfig = true;

      this.outputCb(chunk as unknown as EncodedAudioChunk, meta);
    }

    async flush(): Promise<void> {
      state.audioEncoderFlushed++;
    }

    close(): void {
      if (this.state !== 'closed') {
        this.state = 'closed';
        state.audioEncoderClosed++;
      }
    }
  }

  setGlobal('EncodedVideoChunk', MockEncodedVideoChunk);
  setGlobal('EncodedAudioChunk', MockEncodedAudioChunk);
  setGlobal('VideoFrame', MockVideoFrame);
  setGlobal('AudioData', MockAudioData);
  setGlobal('VideoEncoder', MockVideoEncoder);
  setGlobal('AudioEncoder', MockAudioEncoder);

  return state;
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  let out = '';
  for (let i = start; i < start + length; i++) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function listTopLevelMp4Boxes(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: string[] = [];
  let offset = 0;
  while (offset + 8 <= bytes.byteLength) {
    const size = view.getUint32(offset, false);
    const type = readAscii(bytes, offset + 4, 4);
    boxes.push(type);
    if (size < 8) {
      break;
    }
    offset += size;
  }
  return boxes;
}

afterEach(() => {
  restoreGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Dimension & Support Helpers
// ---------------------------------------------------------------------------

describe('normalizeEvenDimension', () => {
  it('keeps even integers >= 2 unchanged and rounds odd / invalid values to positive even integers', () => {
    expect(normalizeEvenDimension(1080)).toBe(1080);
    expect(normalizeEvenDimension(1920)).toBe(1920);
    expect(normalizeEvenDimension(720)).toBe(720);
    expect(normalizeEvenDimension(2)).toBe(2);

    expect(normalizeEvenDimension(1081)).toBe(1082);
    expect(normalizeEvenDimension(1079)).toBe(1080);
    expect(normalizeEvenDimension(3)).toBe(4);
    expect(normalizeEvenDimension(1)).toBe(2);
    expect(normalizeEvenDimension(0)).toBe(2);
    expect(normalizeEvenDimension(-50)).toBe(2);
    expect(normalizeEvenDimension(Number.NaN)).toBe(2);
    expect(normalizeEvenDimension(Number.POSITIVE_INFINITY)).toBe(2);
  });
});

describe('computeScaledDimensions', () => {
  it('scales 1080x1920 portrait video to 720p, 540p, and keeps native on null', () => {
    expect(computeScaledDimensions(1080, 1920, 720)).toEqual({ width: 720, height: 1280 });
    expect(computeScaledDimensions(1080, 1920, 540)).toEqual({ width: 540, height: 960 });
    expect(computeScaledDimensions(1080, 1920, null)).toEqual({ width: 1080, height: 1920 });
  });

  it('scales landscape and square video while preserving aspect ratio and even dimensions', () => {
    expect(computeScaledDimensions(1920, 1080, 720)).toEqual({ width: 1280, height: 720 });
    expect(computeScaledDimensions(1920, 1080, 540)).toEqual({ width: 960, height: 540 });
    expect(computeScaledDimensions(1080, 1080, 720)).toEqual({ width: 720, height: 720 });
  });

  it('normalizes odd input dimensions and avoids upscaling smaller sources', () => {
    expect(computeScaledDimensions(1081, 1921, null)).toEqual({ width: 1082, height: 1922 });

    const scaledOdd = computeScaledDimensions(1001, 1779, 720);
    expect(scaledOdd.width % 2).toBe(0);
    expect(scaledOdd.height % 2).toBe(0);
    expect(scaledOdd.width).toBe(720);
    expect(scaledOdd.height).toBe(1280);

    // Do not upscale 540x960 when maxShortSide is 720 by default
    expect(computeScaledDimensions(540, 960, 720)).toEqual({ width: 540, height: 960 });

    // Allow native high-res upscaling when allowUpscale is true (e.g. 540x960 -> 1080p / 1440p / 4K)
    expect(computeScaledDimensions(540, 960, 1080, true)).toEqual({ width: 1080, height: 1920 });
    expect(computeScaledDimensions(540, 960, 1440, true)).toEqual({ width: 1440, height: 2560 });
    expect(computeScaledDimensions(540, 960, 2160, true)).toEqual({ width: 2160, height: 3840 });
    expect(computeScaledDimensions(1080, 1920, 720, true)).toEqual({ width: 720, height: 1280 });
  });

  it('resolveProjectBaseDimensions prefers XML exportWidth/exportHeight only when aspect ratio matches scene', () => {
    // Matching aspect ratio (9:16 540x960 -> 1080x1920) honors higher export resolution
    expect(
      resolveProjectBaseDimensions({
        width: 540,
        height: 960,
        exportWidth: 1080,
        exportHeight: 1920,
      }),
    ).toEqual({ width: 1080, height: 1920 });

    // Matching 1:1 aspect ratio (1080x1080 -> 2160x2160) honors 4K square export resolution
    expect(
      resolveProjectBaseDimensions({
        width: 1080,
        height: 1080,
        exportWidth: 2160,
        exportHeight: 2160,
      }),
    ).toEqual({ width: 2160, height: 2160 });

    // Mismatched stale XML exportWidth/exportHeight (1:1 project with leftover 9:16 export dims) falls back to 1:1
    expect(
      resolveProjectBaseDimensions({
        width: 1080,
        height: 1080,
        exportWidth: 1080,
        exportHeight: 1920,
      }),
    ).toEqual({ width: 1080, height: 1080 });

    // Landscape 16:9 project with stale portrait 9:16 export dims falls back to 16:9
    expect(
      resolveProjectBaseDimensions({
        width: 1920,
        height: 1080,
        exportWidth: 1080,
        exportHeight: 1920,
      }),
    ).toEqual({ width: 1920, height: 1080 });

    // Partial exportWidth without exportHeight never mixes axes
    expect(
      resolveProjectBaseDimensions({
        width: 1080,
        height: 1080,
        exportWidth: 2160,
      }),
    ).toEqual({ width: 1080, height: 1080 });

    expect(resolveProjectBaseDimensions({ width: 540, height: 960 })).toEqual({
      width: 540,
      height: 960,
    });
  });
});

describe('isWebCodecsMp4Supported & codec probing', () => {
  it('returns false in Node when WebCodecs globals are absent', () => {
    setGlobal('VideoEncoder', undefined);
    setGlobal('VideoFrame', undefined);
    expect(isWebCodecsMp4Supported()).toBe(false);
  });

  it('returns true when VideoEncoder and VideoFrame are available', () => {
    installMockWebCodecs();
    expect(isWebCodecsMp4Supported()).toBe(true);
  });

  it('probes H.264 candidates in priority order (prefer-hardware then no-preference)', async () => {
    const mock = installMockWebCodecs({
      supportedVideoPredicate: (cfg) =>
        cfg.codec === 'avc1.64002a' && cfg.hardwareAcceleration === 'no-preference',
    });

    const chosen = await probeH264Codec(1080, 1920, 60, 8_000_000);
    expect(chosen).not.toBeNull();
    expect(chosen?.codec).toBe('avc1.64002a');
    expect(chosen?.hardwareAcceleration).toBe('no-preference');

    expect(
      mock.probedVideoConfigs.map((c) => `${c.codec}:${c.hardwareAcceleration}`),
    ).toEqual([
      'avc1.640033:prefer-hardware',
      'avc1.640033:no-preference',
      'avc1.64002a:prefer-hardware',
      'avc1.64002a:no-preference',
    ]);
  });

  it('probes AAC-LC mp4a.40.2 and returns null when AudioEncoder is unavailable', async () => {
    setGlobal('AudioEncoder', undefined);
    setGlobal('AudioData', undefined);
    expect(await probeAacCodec(48_000, 2, 192_000)).toBeNull();

    installMockWebCodecs();
    const aac = await probeAacCodec(48_000, 2, 192_000);
    expect(aac).toMatchObject({
      codec: 'mp4a.40.2',
      sampleRate: 48_000,
      numberOfChannels: 2,
      bitrate: 192_000,
    });
  });

  it('probes H.264 L5.2 for >1080p, sets quality latencyMode/VBR, and honors prefer-software', async () => {
    const mock = installMockWebCodecs({
      supportedVideoPredicate: (cfg) => cfg.codec === 'avc1.640034',
    });

    const chosen4k = await probeH264Codec(2160, 3840, 60, 50_000_000, 'prefer-software');
    expect(chosen4k).toMatchObject({
      codec: 'avc1.640034',
      hardwareAcceleration: 'prefer-software',
      latencyMode: 'quality',
      bitrateMode: 'variable',
    });
    expect(mock.probedVideoConfigs[0]?.codec).toBe('avc1.640034');
    expect(mock.probedVideoConfigs[0]?.hardwareAcceleration).toBe('prefer-software');

    installMockWebCodecs();
    const chosenCbr = await probeH264Codec(
      1080,
      1920,
      60,
      20_000_000,
      'prefer-hardware',
      'constant',
    );
    expect(chosenCbr).toMatchObject({
      codec: 'avc1.640033',
      bitrateMode: 'constant',
      hardwareAcceleration: 'prefer-hardware',
      latencyMode: 'quality',
    });
  });
});

// ---------------------------------------------------------------------------
// 2. exportProjectToMp4 End-to-End with Mocked WebCodecs + Real mp4-muxer
// ---------------------------------------------------------------------------

describe('exportProjectToMp4', () => {
  it('exports exact frames, timestamps, keyframes, progress, and a valid MP4 ftyp/moov/mdat Blob', async () => {
    const mock = installMockWebCodecs();
    const project = makeProject({ width: 1080, height: 1920, fps: 30, fphs: 3000, totalTime: 500 });
    const canvas = makeFakeCanvas(1080, 1920);
    const renderedTimes: number[] = [];
    const renderer: Mp4ExportRenderer = {
      renderFrame(timeMs: number) {
        renderedTimes.push(timeMs);
      },
    };
    const progressEvents: Mp4ExportProgress[] = [];

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      onProgress: (p) => progressEvents.push(p),
    });

    // 500ms @ 30fps => 15 exact frames
    expect(result.totalFrames).toBe(15);
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(result.fps).toBe(30);
    expect(result.hasAudio).toBe(false);
    expect(result.videoCodec).toBe('avc1.640033');
    expect(result.durationMs).toBe(500);
    expect(result.blob.type).toBe('video/mp4');

    // Exact frame timestamps fed to renderer match AM timeFromFrameNumber
    const expectedTimes = Array.from({ length: 15 }, (_, idx) =>
      Math.min(500, timeFromFrameNumber(idx, 3000)),
    );
    expect(renderedTimes).toEqual(expectedTimes);

    // Exact microsecond timestamps & keyframe cadence on VideoEncoder
    expect(mock.encodedVideoCalls).toHaveLength(15);
    expect(mock.encodedVideoCalls.map((c) => c.timestamp)).toEqual(
      Array.from({ length: 15 }, (_, idx) => Math.round((idx * 1_000_000) / 30)),
    );
    expect(mock.encodedVideoCalls[0]?.keyFrame).toBe(true);
    expect(mock.encodedVideoCalls[1]?.keyFrame).toBe(false);

    // Every VideoFrame must be closed immediately to avoid GPU/RAM leaks
    expect(mock.videoFrames).toHaveLength(15);
    expect(mock.videoFrames.every((f) => f.closed)).toBe(true);
    expect(mock.videoEncoderFlushed).toBe(1);
    expect(mock.videoEncoderClosed).toBe(1);

    // Progress lifecycle
    expect(progressEvents[0]?.phase).toBe('preparing');
    expect(progressEvents.some((p) => p.phase === 'video' && p.frame === 15)).toBe(true);
    expect(progressEvents.some((p) => p.phase === 'muxing')).toBe(true);
    expect(progressEvents[progressEvents.length - 1]).toMatchObject({
      phase: 'done',
      frame: 15,
      totalFrames: 15,
      percent: 100,
    });

    // Verify real MP4 container header produced by mp4-muxer
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(bytes.byteLength).toBeGreaterThan(64);
    expect(readAscii(bytes, 4, 4)).toBe('ftyp');
    expect(readAscii(bytes, 8, 4)).toBe('isom');
    // fastStart: 'in-memory' places moov before mdat
    expect(listTopLevelMp4Boxes(bytes)).toEqual(['ftyp', 'moov', 'mdat']);
  });

  it('encodes offline-mixed AAC audio in 1024-sample f32-planar chunks and muxes into MP4', async () => {
    const mock = installMockWebCodecs();
    const project = makeProject({ width: 720, height: 1280, fps: 30, fphs: 3000, totalTime: 200 });
    const canvas = makeFakeCanvas(720, 1280);
    // 2500 samples @ 48kHz stereo => 3 chunks: 1024, 1024, 452
    const audioBuffer = makeFakeAudioBuffer(48_000, 2, 2500);
    const renderOfflineAudioMix = vi.fn(async () => audioBuffer);
    const renderer: Mp4ExportRenderer = {
      renderFrame: vi.fn(),
      renderOfflineAudioMix,
    };
    const phases = new Set<Mp4ExportProgress['phase']>();

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: true,
      audioBitrate: 192_000,
      onProgress: (p) => phases.add(p.phase),
    });

    expect(renderOfflineAudioMix).toHaveBeenCalledWith(200, 48_000);
    expect(result.hasAudio).toBe(true);
    expect(phases.has('audio')).toBe(true);

    // 3 planar chunks of 1024, 1024, 452 frames
    expect(mock.audioDatas).toHaveLength(3);
    expect(mock.audioDatas.map((a) => a.numberOfFrames)).toEqual([1024, 1024, 452]);
    expect(mock.audioDatas.every((a) => a.format === 'f32-planar' && a.closed)).toBe(true);
    expect(mock.audioDatas.map((a) => a.timestamp)).toEqual([
      0,
      Math.round((1024 * 1_000_000) / 48_000),
      Math.round((2048 * 1_000_000) / 48_000),
    ]);

    // Verify f32-planar layout on the final 452-frame stereo chunk: ch0[0..451], ch1[0..451]
    const lastChunk = mock.audioDatas[2]!;
    expect(lastChunk.data.length).toBe(452 * 2);
    expect(lastChunk.data[0]).toBeCloseTo(audioBuffer.getChannelData(0)[2048]!, 6);
    expect(lastChunk.data[452]).toBeCloseTo(audioBuffer.getChannelData(1)[2048]!, 6);

    expect(mock.audioEncoderFlushed).toBe(1);
    expect(mock.audioEncoderClosed).toBe(1);

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(readAscii(bytes, 4, 4)).toBe('ftyp');
    expect(listTopLevelMp4Boxes(bytes)).toEqual(['ftyp', 'moov', 'mdat']);

    // includeAudio: false skips renderOfflineAudioMix even when provided
    renderOfflineAudioMix.mockClear();
    const mutedResult = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: false,
    });
    expect(renderOfflineAudioMix).not.toHaveBeenCalled();
    expect(mutedResult.hasAudio).toBe(false);
  });

  it('handles scaled dimensions via 2D canvas and fractional frame rates (29.97fps)', async () => {
    const mock = installMockWebCodecs({ omitChunkDuration: true });
    const drawImage = vi.fn();
    const clearRect = vi.fn();
    const fakeScaleCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        clearRect,
        drawImage,
        imageSmoothingEnabled: false,
        imageSmoothingQuality: 'low',
      })),
    };
    setGlobal('document', {
      createElement: vi.fn(() => fakeScaleCanvas),
    });

    const project = makeProject({ width: 1080, height: 1920, fps: 29.97, fphs: 2997, totalTime: 200 });
    const canvas = makeFakeCanvas(1080, 1920);
    const renderer: Mp4ExportRenderer = {
      renderFrame: vi.fn(),
    };

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      width: 541, // odd -> rounds to 542
      height: 961, // odd -> rounds to 962
      includeAudio: false,
    });

    expect(result.width).toBe(542);
    expect(result.height).toBe(962);
    expect(fakeScaleCanvas.width).toBe(542);
    expect(fakeScaleCanvas.height).toBe(962);
    expect(drawImage).toHaveBeenCalledTimes(result.totalFrames);
    expect(mock.videoFrames.every((f) => f.source === fakeScaleCanvas)).toBe(true);

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(readAscii(bytes, 4, 4)).toBe('ftyp');
  });

  it('supports cancellation via AbortController and closes encoders cleanly', async () => {
    const mock = installMockWebCodecs();
    const controller = new AbortController();
    const project = makeProject({ width: 720, height: 1280, fps: 30, fphs: 3000, totalTime: 500 });
    const canvas = makeFakeCanvas(720, 1280);
    let renderedCount = 0;

    const renderer: Mp4ExportRenderer = {
      renderFrame() {
        renderedCount++;
        if (renderedCount === 3) {
          controller.abort();
        }
      },
    };

    await expect(
      exportProjectToMp4({
        project,
        canvas,
        renderer,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    // Stopped right after frame 3 triggered abort (before encoding remaining 12 frames)
    expect(renderedCount).toBe(3);
    expect(mock.videoEncoderClosed).toBe(1);
    expect(mock.videoFrames.every((f) => f.closed)).toBe(true);

    // Pre-aborted signal rejects before rendering any frame
    const preAborted = new AbortController();
    preAborted.abort();
    const neverRender = vi.fn();
    await expect(
      exportProjectToMp4({
        project,
        canvas,
        renderer: { renderFrame: neverRender },
        signal: preAborted.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(neverRender).not.toHaveBeenCalled();
  });

  it('rejects cleanly when VideoEncoder reports an async error or inputs are invalid', async () => {
    installMockWebCodecs({ failOnVideoFrameIndex: 1 });
    const project = makeProject({ totalTime: 200, fps: 30 });
    const canvas = makeFakeCanvas(1080, 1920);
    const renderer: Mp4ExportRenderer = { renderFrame: vi.fn() };

    await expect(
      exportProjectToMp4({ project, canvas, renderer }),
    ).rejects.toThrow(/VideoEncoder error/i);

    // Zero duration should fail validation
    await expect(
      exportProjectToMp4({
        project: makeProject({ totalTime: 0 }),
        canvas,
        renderer,
      }),
    ).rejects.toThrow(/duration/i);

    // Missing WebCodecs should fail cleanly
    setGlobal('VideoEncoder', undefined);
    setGlobal('VideoFrame', undefined);
    await expect(
      exportProjectToMp4({ project, canvas, renderer }),
    ).rejects.toThrow(/not supported/i);
  });

  it('applies TikTok Quality Compress Bypass with project audio, emits patching phase, and preserves credit metadata', async () => {
    installMockWebCodecs();
    const project = makeProject({ width: 720, height: 1280, fps: 30, fphs: 3000, totalTime: 300 });
    const canvas = makeFakeCanvas(720, 1280);
    // 14,400 samples @ 48kHz stereo => 15 chunks (> 4 audio samples)
    const audioBuffer = makeFakeAudioBuffer(48_000, 2, 14_400);
    const renderer: Mp4ExportRenderer = {
      renderFrame: vi.fn(),
      renderOfflineAudioMix: vi.fn(async () => audioBuffer),
    };
    const phases: Mp4ExportProgress['phase'][] = [];

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: true,
      tiktokQualityBypass: true,
      onProgress: (p) => phases.push(p.phase),
    });

    expect(result.hasAudio).toBe(true);
    expect(result.tiktokQualityBypassApplied).toBe(true);
    expect(phases).toContain('patching');
    expect(phases[phases.length - 1]).toBe('done');

    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    const boxes = listTopLevelMp4Boxes(bytes);
    expect(boxes[0]).toBe('ftyp');
    expect(boxes[boxes.length - 1]).toBe('moov');
    expect(boxes).not.toContain('free');

    // Re-running patchMp4 confirms tail AAC frames are already patched
    const verify = await patchMp4(result.blob);
    expect(verify.info.status).toBe('already-patched');
    expect(verify.info.sampleRate).toBe(48_000);
    expect(verify.info.channels).toBe(2);

    // Locked credit comment metadata must remain intact
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain('@7levia on tiktok');
  });

  it('auto-generates silent stereo AAC audio when TikTok Quality Compress Bypass is enabled on a video-only project', async () => {
    const mock = installMockWebCodecs();
    // Ultra-short 50ms project with no audio renderer method & includeAudio: false
    const project = makeProject({ width: 720, height: 1280, fps: 30, fphs: 3000, totalTime: 50 });
    const canvas = makeFakeCanvas(720, 1280);
    const renderer: Mp4ExportRenderer = {
      renderFrame: vi.fn(),
    };

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: false,
      tiktokQualityBypass: true,
    });

    expect(result.hasAudio).toBe(true);
    expect(result.tiktokQualityBypassApplied).toBe(true);
    // Must encode at least 5 AAC chunks so patchMp4 (> 4 samples requirement) always succeeds
    expect(mock.audioDatas.length).toBeGreaterThan(4);
    expect(mock.audioDatas.every((a) => a.sampleRate === 48_000 && a.numberOfChannels === 2)).toBe(
      true,
    );
    expect(mock.audioDatas.every((a) => a.data.every((sample) => sample === 0))).toBe(true);

    const verify = await patchMp4(result.blob);
    expect(verify.info.status).toBe('already-patched');
  });

  it('pads ultra-short project audio with trailing silence so TikTok Quality Compress Bypass succeeds', async () => {
    const mock = installMockWebCodecs();
    const project = makeProject({ width: 720, height: 1280, fps: 30, fphs: 3000, totalTime: 50 });
    const canvas = makeFakeCanvas(720, 1280);
    // Only 2000 samples (~41ms, 2 chunks) — would fail patchMp4 without trailing silence padding
    const shortAudio = makeFakeAudioBuffer(48_000, 2, 2000);
    const renderer: Mp4ExportRenderer = {
      renderFrame: vi.fn(),
      renderOfflineAudioMix: vi.fn(async () => shortAudio),
    };

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: true,
      tiktokQualityBypass: true,
    });

    expect(result.hasAudio).toBe(true);
    expect(result.tiktokQualityBypassApplied).toBe(true);
    expect(mock.audioDatas.length).toBeGreaterThan(4);
    // Original audio samples at start must be preserved intact
    expect(mock.audioDatas[0]!.data[0]).toBeCloseTo(shortAudio.getChannelData(0)[0]!, 6);

    const verify = await patchMp4(result.blob);
    expect(verify.info.status).toBe('already-patched');
  });

  it('rejects cleanly when TikTok Quality Compress Bypass is enabled but browser lacks AAC AudioEncoder support', async () => {
    installMockWebCodecs({
      supportedAudioPredicate: () => false,
    });
    const project = makeProject({ width: 720, height: 1280, fps: 30, fphs: 3000, totalTime: 200 });
    const canvas = makeFakeCanvas(720, 1280);
    const renderer: Mp4ExportRenderer = {
      renderFrame: vi.fn(),
    };

    await expect(
      exportProjectToMp4({
        project,
        canvas,
        renderer,
        tiktokQualityBypass: true,
      }),
    ).rejects.toThrow(/AAC/i);
  });

  it('awaits prepareFrame, renders natively at high-res with suppressCheckerboard, and skips 2D scaling when canvas matches', async () => {
    const mock = installMockWebCodecs();
    const project = makeProject({
      width: 540,
      height: 960,
      exportWidth: 1080,
      exportHeight: 1920,
      fps: 30,
      fphs: 3000,
      totalTime: 100,
    });
    const canvas = makeFakeCanvas(540, 960);
    const callOrder: string[] = [];
    const renderOptsSeen: Array<{ width?: number; height?: number; suppressCheckerboard?: boolean } | undefined> = [];

    const renderer: Mp4ExportRenderer = {
      async prepareFrame(timeMs: number) {
        callOrder.push(`prepare:${timeMs}`);
      },
      renderFrame(timeMs: number, opts) {
        callOrder.push(`render:${timeMs}`);
        renderOptsSeen.push(opts);
        // Simulate real WebGL2SceneRenderer resizing backing store natively
        if (opts?.width && opts?.height) {
          canvas.width = opts.width;
          canvas.height = opts.height;
        }
      },
    };

    const result = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: false,
    });

    // Respects exportWidth/exportHeight when explicit width/height omitted
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(renderOptsSeen).toHaveLength(result.totalFrames);
    expect(
      renderOptsSeen.every(
        (o) => o?.width === 1080 && o?.height === 1920 && o?.suppressCheckerboard === true,
      ),
    ).toBe(true);
    // prepareFrame always executes right before renderFrame
    expect(callOrder[0]?.startsWith('prepare:')).toBe(true);
    expect(callOrder[1]?.startsWith('render:')).toBe(true);
    // Because canvas was resized natively to 1080x1920, VideoFrame reads directly from canvas (no 2D scaleCanvas)
    expect(mock.videoFrames.every((f) => f.source === canvas)).toBe(true);
    // Default video bitrate upgraded to 20 Mbps for sharp motion graphics
    expect(mock.videoEncoderConfigs[0]?.bitrate).toBe(20_000_000);
    expect(mock.videoEncoderConfigs[0]?.bitrateMode).toBe('variable');
    expect(result.bitrateMode).toBe('variable');

    // Explicit CBR (constant) bitrateMode forwards through to VideoEncoder & result
    const cbrResult = await exportProjectToMp4({
      project,
      canvas,
      renderer,
      includeAudio: false,
      bitrateMode: 'constant',
    });
    expect(mock.videoEncoderConfigs[1]?.bitrateMode).toBe('constant');
    expect(cbrResult.bitrateMode).toBe('constant');
  });
});
