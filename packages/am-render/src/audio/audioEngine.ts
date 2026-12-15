import type { AmLayer } from '@web-motion/am-core';

interface ActiveAudioInstance {
  layerId: string;
  uri: string;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
  ctxStartTime: number;
  startOffsetSec: number;
  effectiveRate: number;
  inSec: number;
  outSec: number;
  loop: boolean;
}

export interface AudioWaveformData {
  peaks: Float32Array;
  durationSec: number;
  sampleRate: number;
}

/**
 * Computes max absolute amplitude per bucket across all channels, clamped into
 * `[0..1]`. Safely handles empty channel lists, zero-length buffers, non-finite
 * samples, clipping (> 1.0), and short buffers where sample count < `bucketCount`.
 */
export function computeWaveformPeaks(
  channelData: readonly Float32Array[],
  bucketCount: number,
): Float32Array {
  const count = Number.isFinite(bucketCount) ? Math.floor(bucketCount) : 0;
  if (count <= 0) {
    return new Float32Array(0);
  }

  const peaks = new Float32Array(count);
  if (channelData.length === 0) {
    return peaks;
  }

  let maxLen = 0;
  for (let c = 0; c < channelData.length; c++) {
    const ch = channelData[c];
    if (ch && ch.length > maxLen) {
      maxLen = ch.length;
    }
  }
  if (maxLen === 0) {
    return peaks;
  }

  for (let b = 0; b < count; b++) {
    const start = Math.floor((b * maxLen) / count);
    const rawEnd = Math.floor(((b + 1) * maxLen) / count);
    const end = rawEnd > start ? rawEnd : Math.min(maxLen, start + 1);

    let peak = 0;
    for (let c = 0; c < channelData.length; c++) {
      const ch = channelData[c];
      if (!ch || ch.length === 0) continue;
      const chEnd = Math.min(end, ch.length);
      for (let i = start; i < chEnd; i++) {
        const sample = ch[i]!;
        if (!Number.isFinite(sample)) continue;
        const abs = Math.abs(sample);
        if (abs > peak) {
          peak = abs;
        }
      }
    }

    peaks[b] = peak > 1 ? 1 : peak;
  }

  return peaks;
}

type AudioContextConstructor = new () => AudioContext;
type OfflineAudioContextConstructor = new (
  numberOfChannels: number,
  length: number,
  sampleRate: number,
) => OfflineAudioContext;

function getAudioContextCtor(): AudioContextConstructor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function getOfflineAudioContextCtor(): OfflineAudioContextConstructor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    OfflineAudioContext?: OfflineAudioContextConstructor;
    webkitOfflineAudioContext?: OfflineAudioContextConstructor;
  };
  return g.OfflineAudioContext ?? g.webkitOfflineAudioContext ?? null;
}

export class AmAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private muted = false;
  private buffers = new Map<string, AudioBuffer>();
  private pendingRaw = new Map<string, ArrayBuffer>();
  private decodingUris = new Set<string>();
  private decodingPromises = new Map<string, Promise<AudioBuffer | null>>();
  private uriVersions = new Map<string, number>();
  private waveformCache = new Map<string, AudioWaveformData>();
  private active = new Map<string, ActiveAudioInstance>();
  private onAudioDecoded?: (uri: string) => void;

  setOnAudioDecoded(cb?: (uri: string) => void): void {
    this.onAudioDecoded = cb;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 1;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
      return ctx;
    } catch {
      return null;
    }
  }

  private getDecodeContext(): BaseAudioContext | null {
    if (this.ctx) return this.ctx;
    const OfflineCtor = getOfflineAudioContextCtor();
    if (OfflineCtor) {
      try {
        return new OfflineCtor(1, 1, 44100);
      } catch {
        // Fall through to AudioContext fallback
      }
    }
    return this.ensureContext();
  }

  private clearWaveformCacheForUri(uri: string): void {
    const prefix = `${uri}::`;
    for (const key of Array.from(this.waveformCache.keys())) {
      if (key.startsWith(prefix)) {
        this.waveformCache.delete(key);
      }
    }
  }

  /**
   * Registers an audio file's raw bytes for a media URI and eagerly decodes in
   * the background without requiring a user-gesture audio unlock.
   */
  async loadAudioFile(uri: string, data: ArrayBuffer): Promise<void> {
    if (!uri) return;
    for (const [layerId, instance] of this.active) {
      if (instance.uri === uri) this.stopInstance(layerId);
    }
    // Clone so decodeAudioData detachment never invalidates our stored copy
    const copy = data.slice(0);
    const nextVersion = (this.uriVersions.get(uri) ?? 0) + 1;
    this.uriVersions.set(uri, nextVersion);
    this.pendingRaw.set(uri, copy);
    this.buffers.delete(uri);
    this.decodingPromises.delete(uri);
    this.clearWaveformCacheForUri(uri);

    const decodeCtx = this.getDecodeContext();
    if (decodeCtx) {
      await this.decodeUri(uri, decodeCtx);
    }
  }

  private async decodeUri(
    uri: string,
    ctx: BaseAudioContext,
  ): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(uri);
    if (existing) return existing;

    const inFlight = this.decodingPromises.get(uri);
    if (inFlight) return inFlight;

    const raw = this.pendingRaw.get(uri);
    if (!raw) return null;

    const version = this.uriVersions.get(uri) ?? 0;
    this.decodingUris.add(uri);

    let promise: Promise<AudioBuffer | null> | null = null;
    promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        if ((this.uriVersions.get(uri) ?? 0) !== version || !this.pendingRaw.has(uri)) {
          return null;
        }
        this.buffers.set(uri, decoded);
        this.clearWaveformCacheForUri(uri);
        this.onAudioDecoded?.(uri);
        return decoded;
      } catch {
        // Ignore malformed/unsupported audio gracefully
        return null;
      } finally {
        if (promise && this.decodingPromises.get(uri) === promise) {
          this.decodingPromises.delete(uri);
          this.decodingUris.delete(uri);
        }
      }
    })();

    this.decodingPromises.set(uri, promise);
    return promise;
  }

  private stopInstance(layerId: string): void {
    const inst = this.active.get(layerId);
    if (!inst) return;
    this.active.delete(layerId);
    try {
      inst.source.onended = null;
      inst.source.stop();
    } catch {
      // Already stopped
    }
    try {
      inst.source.disconnect();
      inst.gainNode.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  private stopAllSources(): void {
    for (const layerId of Array.from(this.active.keys())) {
      this.stopInstance(layerId);
    }
  }

  /**
   * Synchronizes Web Audio playback with the composition timeline for all `<audio>` layers,
   * respecting `startTime`, `endTime`, `inTime`, `outTime`, `loop`, `speed`, and animated `gain`.
   */
  sync(
    layers: AmLayer[],
    timeMs: number,
    playing: boolean,
    playbackRate = 1,
    evaluateGain?: (layer: AmLayer, timeMs: number) => number,
  ): void {
    if (!playing) {
      this.stopAllSources();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const clampedPlaybackRate = Math.max(0.01, Number.isFinite(playbackRate) ? playbackRate : 1);
    const activeLayerIds = new Set<string>();

    for (const layer of layers) {
      if (layer.tag !== 'audio' || layer.hidden) continue;
      if (timeMs < layer.startTime || timeMs >= layer.endTime) continue;

      const uri = layer.src ?? '';
      if (!uri) continue;
      activeLayerIds.add(layer.id);

      const buffer = this.buffers.get(uri);
      if (!buffer) {
        if (this.pendingRaw.has(uri)) {
          void this.decodeUri(uri, ctx);
        }
        continue;
      }

      const layerSpeed = Math.max(0.01, Number.isFinite(layer.speed) ? (layer.speed as number) : 1);
      const effectiveRate = Math.max(0.01, layerSpeed * clampedPlaybackRate);

      const maxDur = Math.max(0.001, buffer.duration);
      const rawInSec = Math.max(0, (layer.inTime ?? 0) / 1000);
      const inSec = Math.min(rawInSec, Math.max(0, maxDur - 0.001));
      const rawOutSec =
        layer.outTime !== undefined && layer.outTime > (layer.inTime ?? 0)
          ? layer.outTime / 1000
          : maxDur;
      const outSec = Math.max(inSec + 0.001, Math.min(maxDur, rawOutSec));
      const clipDur = Math.max(0.001, outSec - inSec);

      const elapsedMediaSec = Math.max(0, (timeMs - layer.startTime) / 1000) * layerSpeed;
      const loop = Boolean(layer.loop);

      let targetOffsetSec: number;
      if (loop) {
        targetOffsetSec = inSec + (elapsedMediaSec % clipDur);
      } else {
        targetOffsetSec = inSec + elapsedMediaSec;
        if (targetOffsetSec >= outSec - 0.001) {
          this.stopInstance(layer.id);
          continue;
        }
      }

      const rawGain = evaluateGain ? evaluateGain(layer, timeMs) : (layer.gain?.value ?? 1);
      const gainValue = Number.isFinite(rawGain) ? Math.max(0, Math.min(4, rawGain)) : 1;

      const existing = this.active.get(layer.id);
      if (existing) {
        const elapsedCtx = Math.max(0, ctx.currentTime - existing.ctxStartTime);
        let expectedOffset = existing.startOffsetSec + elapsedCtx * existing.effectiveRate;
        if (existing.loop) {
          const existingSpan = Math.max(0.001, existing.outSec - existing.inSec);
          expectedOffset =
            existing.inSec +
            ((((expectedOffset - existing.inSec) % existingSpan) + existingSpan) % existingSpan);
        }

        let drift = Math.abs(expectedOffset - targetOffsetSec);
        if (loop && existing.loop) {
          drift = Math.min(drift, Math.abs(clipDur - drift));
        }

        const sameClip =
          existing.uri === uri &&
          existing.loop === loop &&
          Math.abs(existing.inSec - inSec) < 1e-3 &&
          Math.abs(existing.outSec - outSec) < 1e-3;

        if (sameClip && drift <= 0.15) {
          existing.gainNode.gain.setTargetAtTime(gainValue, ctx.currentTime, 0.015);
          if (Math.abs(existing.effectiveRate - effectiveRate) > 1e-4) {
            existing.startOffsetSec = expectedOffset;
            existing.ctxStartTime = ctx.currentTime;
            existing.effectiveRate = effectiveRate;
            existing.source.playbackRate.setTargetAtTime(
              effectiveRate,
              ctx.currentTime,
              0.015,
            );
          }
          continue;
        }

        this.stopInstance(layer.id);
      }

      // Start a fresh AudioBufferSourceNode aligned to targetOffsetSec
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = effectiveRate;

      const gainNode = ctx.createGain();
      gainNode.gain.value = gainValue;

      source.connect(gainNode);
      gainNode.connect(this.masterGain);

      const now = ctx.currentTime;
      const instance: ActiveAudioInstance = {
        layerId: layer.id,
        uri,
        source,
        gainNode,
        ctxStartTime: now,
        startOffsetSec: targetOffsetSec,
        effectiveRate,
        inSec,
        outSec,
        loop,
      };

      source.onended = () => {
        if (this.active.get(layer.id) === instance) {
          this.active.delete(layer.id);
          try {
            gainNode.disconnect();
          } catch {
            // ignore
          }
        }
      };

      if (loop) {
        source.loop = true;
        source.loopStart = inSec;
        source.loopEnd = outSec;
        source.start(now, targetOffsetSec);
      } else {
        const remainingMediaSec = Math.max(0.001, outSec - targetOffsetSec);
        const remainingLayerMediaSec = Math.max(
          0.001,
          ((layer.endTime - timeMs) / 1000) * layerSpeed,
        );
        const playDurSec = Math.min(remainingMediaSec, remainingLayerMediaSec);
        source.start(now, targetOffsetSec, playDurSec);
      }

      this.active.set(layer.id, instance);
    }

    // Stop any running sources for layers that are no longer active
    for (const layerId of Array.from(this.active.keys())) {
      if (!activeLayerIds.has(layerId)) {
        this.stopInstance(layerId);
      }
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  hasLoadedAudio(uri: string): boolean {
    return this.buffers.has(uri) || this.pendingRaw.has(uri);
  }

  hasDecodedAudio(uri: string): boolean {
    return this.buffers.has(uri);
  }

  getAudioBuffer(uri: string): AudioBuffer | null {
    return this.buffers.get(uri) ?? null;
  }

  /**
   * Returns cached downsampled amplitude peaks (`[0..1]`) for a decoded audio URI,
   * keyed by `${uri}::${bucketCount}`, or `null` if not yet decoded.
   */
  getWaveform(uri: string, bucketCount = 180): AudioWaveformData | null {
    if (!uri) return null;
    const buffer = this.buffers.get(uri);
    if (!buffer) return null;

    const count = Number.isFinite(bucketCount) ? Math.max(0, Math.floor(bucketCount)) : 180;
    const cacheKey = `${uri}::${count}`;
    const cached = this.waveformCache.get(cacheKey);
    if (cached) return cached;

    const channelData: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      channelData.push(buffer.getChannelData(ch));
    }
    const peaks = computeWaveformPeaks(channelData, count);
    const data: AudioWaveformData = {
      peaks,
      durationSec: buffer.duration,
      sampleRate: buffer.sampleRate,
    };
    this.waveformCache.set(cacheKey, data);
    return data;
  }

  /**
   * Renders all non-hidden `<audio>` layers onto a stereo `OfflineAudioContext`
   * for frame-accurate MP4/WebM export muxing.
   */
  async renderOfflineMix(
    layers: AmLayer[],
    totalTimeMs: number,
    sampleRate = 48000,
    evaluateGain?: (layer: AmLayer, timeMs: number) => number,
  ): Promise<AudioBuffer | null> {
    if (!Number.isFinite(totalTimeMs) || totalTimeMs <= 0) return null;
    const OfflineCtor = getOfflineAudioContextCtor();
    if (!OfflineCtor) return null;

    const candidates = layers.filter((layer) => {
      if (layer.tag !== 'audio' || layer.hidden) return false;
      const uri = layer.src ?? '';
      if (!uri) return false;
      if (!this.buffers.has(uri) && !this.pendingRaw.has(uri)) return false;
      const clampedStart = Math.max(0, layer.startTime);
      const clampedEnd = Math.min(totalTimeMs, layer.endTime);
      return clampedEnd > clampedStart;
    });

    if (candidates.length === 0) return null;

    const safeSampleRate = Math.max(
      8000,
      Math.min(192000, Math.round(Number.isFinite(sampleRate) ? sampleRate : 48000)),
    );
    const totalFrames = Math.max(1, Math.ceil((totalTimeMs / 1000) * safeSampleRate));
    const offlineCtx = new OfflineCtor(2, totalFrames, safeSampleRate);

    // Ensure all pending raw audio needed by candidate layers is decoded
    const uniqueUris = new Set<string>();
    for (const layer of candidates) {
      if (layer.src) uniqueUris.add(layer.src);
    }
    for (const uri of uniqueUris) {
      if (!this.buffers.has(uri)) {
        await this.decodeUri(uri, offlineCtx);
      }
    }

    const clampGain = (raw: number): number =>
      Number.isFinite(raw) ? Math.max(0, Math.min(4, raw)) : 1;

    let scheduledCount = 0;

    for (const layer of candidates) {
      const uri = layer.src!;
      const buffer = this.buffers.get(uri);
      if (!buffer || buffer.duration <= 0) continue;

      const clampedStartMs = Math.max(0, layer.startTime);
      const clampedEndMs = Math.min(totalTimeMs, layer.endTime);
      if (clampedEndMs <= clampedStartMs) continue;

      const layerSpeed = Math.max(
        0.01,
        Number.isFinite(layer.speed) ? (layer.speed as number) : 1,
      );
      const maxDur = Math.max(0.001, buffer.duration);
      const rawInSec = Math.max(0, (layer.inTime ?? 0) / 1000);
      const inSec = Math.min(rawInSec, Math.max(0, maxDur - 0.001));
      const rawOutSec =
        layer.outTime !== undefined && layer.outTime > (layer.inTime ?? 0)
          ? layer.outTime / 1000
          : maxDur;
      const outSec = Math.max(inSec + 0.001, Math.min(maxDur, rawOutSec));
      const clipDur = Math.max(0.001, outSec - inSec);
      const loop = Boolean(layer.loop);

      const preRollMediaSec =
        Math.max(0, (clampedStartMs - layer.startTime) / 1000) * layerSpeed;

      let startOffsetSec: number;
      if (loop) {
        startOffsetSec = inSec + (preRollMediaSec % clipDur);
      } else {
        startOffsetSec = inSec + preRollMediaSec;
        if (startOffsetSec >= outSec - 0.001) {
          continue;
        }
      }

      const whenSec = clampedStartMs / 1000;
      const layerEndWhenSec = clampedEndMs / 1000;
      const mediaEndWhenSec = whenSec + (outSec - startOffsetSec) / layerSpeed;
      const stopWhenSec = loop
        ? layerEndWhenSec
        : Math.min(layerEndWhenSec, mediaEndWhenSec);

      if (stopWhenSec <= whenSec + 1e-4) continue;

      const source = offlineCtx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = layerSpeed;

      const gainNode = offlineCtx.createGain();
      const isGainKeyed = Boolean(
        evaluateGain && layer.gain?.keyed && layer.gain.keyframes.length > 0,
      );

      if (isGainKeyed && evaluateGain) {
        const stopWhenMs = stopWhenSec * 1000;
        const stepMs = 50;
        const initialGain = clampGain(evaluateGain(layer, clampedStartMs));
        gainNode.gain.setValueAtTime(initialGain, whenSec);

        for (
          let sampleMs = clampedStartMs + stepMs;
          sampleMs < stopWhenMs;
          sampleMs += stepMs
        ) {
          const g = clampGain(evaluateGain(layer, sampleMs));
          gainNode.gain.linearRampToValueAtTime(g, sampleMs / 1000);
        }
        const finalGain = clampGain(evaluateGain(layer, stopWhenMs));
        gainNode.gain.linearRampToValueAtTime(finalGain, stopWhenSec);
      } else {
        const staticGain = clampGain(
          evaluateGain ? evaluateGain(layer, clampedStartMs) : (layer.gain?.value ?? 1),
        );
        gainNode.gain.value = staticGain;
        gainNode.gain.setValueAtTime(staticGain, whenSec);
      }

      source.connect(gainNode);
      gainNode.connect(offlineCtx.destination);

      if (loop) {
        source.loop = true;
        source.loopStart = inSec;
        source.loopEnd = outSec;
      }

      source.start(whenSec, startOffsetSec);
      source.stop(stopWhenSec);
      scheduledCount++;
    }

    if (scheduledCount === 0) return null;
    return await offlineCtx.startRendering();
  }

  /**
   * Stops active playback and clears all decoded audio buffers and waveform caches
   * for the previous project while keeping the AudioContext alive.
   */
  clear(): void {
    this.stopAllSources();
    this.buffers.clear();
    this.pendingRaw.clear();
    this.decodingUris.clear();
    this.decodingPromises.clear();
    this.uriVersions.clear();
    this.waveformCache.clear();
  }

  dispose(): void {
    this.clear();
    this.onAudioDecoded = undefined;
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore
      }
      this.masterGain = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => {});
    }
  }
}
