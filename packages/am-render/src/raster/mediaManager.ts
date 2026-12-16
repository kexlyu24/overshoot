import type { AmMediaItem } from '@web-motion/am-core';
import type { MediaAssetEntry } from '../types.js';

export interface MediaTextureResult {
  texture: WebGLTexture;
  width: number;
  height: number;
  isVideo: boolean;
}

export interface AudioBufferSourceRecord {
  objectUrl?: string;
  blob?: Blob;
  arrayBuffer?: ArrayBuffer;
}

export interface MediaManagerOptions {
  decodeAudio?: (uri: string, data: ArrayBuffer) => Promise<number | undefined>;
  /** Fired whenever an async video seek or frame decode completes and needs a redraw. */
  onMediaFrameReady?: () => void;
}

interface InternalMediaRecord {
  entry: MediaAssetEntry;
  element: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null;
  fallbackCanvas: HTMLCanvasElement | null;
  blob?: Blob;
  arrayBuffer?: ArrayBuffer;
  texture: WebGLTexture | null;
  textureDirty: boolean;
  lastVideoTime: number;
  lastUsedFrame?: number;
  cleanupVideoListeners?: () => void;
}

// While playing, videos run on their own clock; only seek when they drift this far from the playhead.
const PLAYBACK_DRIFT_SEC = 0.25;

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|mkv|ogv|3gp)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|flac|opus|weba)$/i;

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function detectMediaKind(
  mime?: string,
  nameOrUri?: string,
): 'image' | 'video' | 'audio' | 'unknown' {
  const m = (mime ?? '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';

  const target = (nameOrUri ?? '').split('?')[0] ?? '';
  if (IMAGE_EXT_RE.test(target)) return 'image';
  if (VIDEO_EXT_RE.test(target)) return 'video';
  if (AUDIO_EXT_RE.test(target)) return 'audio';

  if (m === 'image') return 'image';
  if (m === 'video') return 'video';
  if (m === 'audio') return 'audio';
  return 'unknown';
}

function shortLabelFromUri(uri: string, fallback?: string): string {
  if (fallback && fallback.trim().length > 0) return fallback.trim();
  const clean = uri.split('?')[0] ?? uri;
  const parts = clean.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? (uri || 'Media');
}

/**
 * Generates a visually distinct dark-grid + gradient placeholder canvas
 * showing the media label/filename and dimensions for unlinked Android URIs.
 */
export function createSyntheticMediaCanvas(
  width: number,
  height: number,
  label: string,
  uri: string,
): HTMLCanvasElement {
  const safeW = Math.max(64, Math.min(2048, Math.round(width || 512)));
  const safeH = Math.max(64, Math.min(2048, Math.round(height || 512)));

  const canvas = document.createElement('canvas');
  canvas.width = safeW;
  canvas.height = safeH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const hash = hashString(`${uri}|${label}`);
  const hueA = hash % 360;
  const hueB = (hueA + 48) % 360;

  // Vivid gradient backdrop (kept bright enough to remain readable under dark CC / Luma Key)
  const bg = ctx.createLinearGradient(0, 0, safeW, safeH);
  bg.addColorStop(0, `hsl(${hueA}, 46%, 28%)`);
  bg.addColorStop(0.55, `hsl(${hueA}, 38%, 22%)`);
  bg.addColorStop(1, `hsl(${hueB}, 48%, 32%)`);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, safeW, safeH);

  // Crisp engineering grid
  const minDim = Math.min(safeW, safeH);
  const gridStep = Math.max(24, Math.round(minDim / 10));
  ctx.strokeStyle = `hsla(${hueA}, 72%, 82%, 0.22)`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = gridStep; x < safeW; x += gridStep) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, safeH);
  }
  for (let y = gridStep; y < safeH; y += gridStep) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(safeW, y + 0.5);
  }
  ctx.stroke();

  // Corner diagonal accent glow
  const glow = ctx.createRadialGradient(
    safeW * 0.25,
    safeH * 0.25,
    0,
    safeW * 0.25,
    safeH * 0.25,
    minDim * 0.72,
  );
  glow.addColorStop(0, `hsla(${hueB}, 85%, 68%, 0.36)`);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, safeW, safeH);

  // Outer dashed frame
  const inset = Math.max(8, Math.round(minDim * 0.03));
  ctx.save();
  ctx.strokeStyle = `hsla(${hueA}, 80%, 76%, 0.65)`;
  ctx.lineWidth = Math.max(2, Math.round(minDim * 0.005));
  ctx.setLineDash([Math.max(8, minDim * 0.02), Math.max(6, minDim * 0.015)]);
  ctx.strokeRect(inset, inset, safeW - inset * 2, safeH - inset * 2);
  ctx.restore();

  // Center pill badge with label & dimensions
  const titleText = (label || shortLabelFromUri(uri)).slice(0, 36);
  const dimText = `${safeW} × ${safeH}`;
  const subUri = uri.length > 44 ? `…${uri.slice(-43)}` : uri;

  const titleSize = Math.max(14, Math.min(48, Math.round(minDim * 0.075)));
  const metaSize = Math.max(11, Math.min(26, Math.round(titleSize * 0.56)));
  const uriSize = Math.max(10, Math.min(18, Math.round(titleSize * 0.4)));

  const cardW = Math.min(safeW - inset * 4, Math.max(safeW * 0.62, 200));
  const cardH = Math.min(safeH - inset * 4, titleSize * 3.4 + 28);
  const cardX = (safeW - cardW) * 0.5;
  const cardY = (safeH - cardH) * 0.5;

  ctx.fillStyle = 'rgba(10, 12, 18, 0.72)';
  ctx.strokeStyle = `hsla(${hueA}, 75%, 68%, 0.55)`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(cardX, cardY, cardW, cardH, Math.min(16, minDim * 0.03));
  } else {
    ctx.rect(cardX, cardY, cardW, cardH);
  }
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#f3f6ff';
  ctx.font = `600 ${titleSize}px system-ui, -apple-system, Roboto, sans-serif`;
  ctx.fillText(titleText, safeW * 0.5, safeH * 0.5 - metaSize * 0.9, cardW - 24);

  ctx.fillStyle = `hsl(${hueA}, 85%, 74%)`;
  ctx.font = `500 ${metaSize}px ui-monospace, SFMono-Regular, monospace`;
  ctx.fillText(dimText, safeW * 0.5, safeH * 0.5 + titleSize * 0.42, cardW - 24);

  if (subUri) {
    ctx.fillStyle = 'rgba(215, 224, 245, 0.65)';
    ctx.font = `400 ${uriSize}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillText(
      subUri,
      safeW * 0.5,
      safeH * 0.5 + titleSize * 0.42 + metaSize * 1.15,
      cardW - 24,
    );
  }

  return canvas;
}

function uploadSourceToTexture(
  gl: WebGL2RenderingContext,
  source: TexImageSource,
  existingTexture: WebGLTexture | null,
  enableMipmap = false,
): WebGLTexture {
  const tex = existingTexture ?? gl.createTexture();
  if (!tex) {
    throw new Error('Failed to create WebGLTexture in MediaManager.');
  }
  const canMipmap = enableMipmap && typeof gl.generateMipmap === 'function';
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texParameteri(
    gl.TEXTURE_2D,
    gl.TEXTURE_MIN_FILTER,
    canMipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  if (canMipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
  }
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

export class MediaManager {
  private records = new Map<string, InternalMediaRecord>();
  private gl: WebGL2RenderingContext | null = null;
  private onMediaFrameReady?: () => void;
  private suppressFrameReadyCallback = false;
  private playing = false;
  private playbackRate = 1;
  private frameId = 0;

  constructor(private readonly options?: MediaManagerOptions) {
    this.onMediaFrameReady = options?.onMediaFrameReady;
  }

  /**
   * Switches videos between real-time playback (element plays, occasional drift seeks)
   * and scrub/export mode (element paused, exact seek per frame).
   */
  setPlayback(playing: boolean, playbackRate = 1): void {
    this.playing = playing;
    this.playbackRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
    if (!playing) this.pauseVideos(() => true);
  }

  beginFrame(): void {
    this.frameId += 1;
  }

  /** Pauses playing videos that no active layer sampled this frame. */
  endFrame(): void {
    if (this.playing) this.pauseVideos((rec) => rec.lastUsedFrame !== this.frameId);
  }

  private pauseVideos(shouldPause: (rec: InternalMediaRecord) => boolean): void {
    for (const rec of this.records.values()) {
      const el = rec.element;
      if (
        typeof HTMLVideoElement !== 'undefined' &&
        el instanceof HTMLVideoElement &&
        !el.paused &&
        shouldPause(rec)
      ) {
        el.pause();
      }
    }
  }

  setSuppressFrameReadyCallback(suppress: boolean): void {
    this.suppressFrameReadyCallback = suppress;
  }

  private attachVideoFrameListeners(
    rec: InternalMediaRecord,
    video: HTMLVideoElement,
  ): void {
    const onFrameDecoded = (): void => {
      rec.textureDirty = true;
      if (!this.suppressFrameReadyCallback) {
        this.onMediaFrameReady?.();
      }
    };
    video.addEventListener('seeked', onFrameDecoded);
    video.addEventListener('loadeddata', onFrameDecoded);
    rec.cleanupVideoListeners = () => {
      video.removeEventListener('seeked', onFrameDecoded);
      video.removeEventListener('loadeddata', onFrameDecoded);
    };
  }

  /**
   * Deterministically seeks a linked `<video>` media element to `videoTimeMs` and waits
   * for the browser to decode the target frame (`seeked`), used during offline export.
   */
  async seekVideoAndWait(
    uri: string,
    videoTimeMs: number,
    timeoutMs = 1500,
  ): Promise<void> {
    if (!uri || !Number.isFinite(videoTimeMs)) return;
    const rec = this.records.get(uri);
    const el = rec?.element;
    if (!el || typeof HTMLVideoElement === 'undefined' || !(el instanceof HTMLVideoElement)) {
      return;
    }

    const rawSec = Math.max(0, videoTimeMs / 1000);
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
    const targetSec = Math.min(rawSec, Math.max(0, dur - 0.001));

    if (!el.seeking && el.readyState >= 2 && Math.abs(el.currentTime - targetSec) <= 0.004) {
      rec.textureDirty = true;
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        el.removeEventListener('seeked', finish);
        el.removeEventListener('error', finish);
        rec.textureDirty = true;
        resolve();
      };
      const timer = setTimeout(finish, Math.max(100, timeoutMs));
      el.addEventListener('seeked', finish, { once: true });
      el.addEventListener('error', finish, { once: true });
      try {
        if (Math.abs(el.currentTime - targetSec) > 0.004) {
          el.currentTime = targetSec;
        } else if (!el.seeking) {
          finish();
        }
      } catch {
        finish();
      }
    });
  }

  /**
   * Registers all `<media>` items declared in an Alight Motion project.
   * Existing linked assets for matching URIs are preserved and enriched with metadata.
   */
  registerProjectMedia(items: AmMediaItem[]): void {
    for (const item of items) {
      if (!item.uri) continue;
      const existing = this.records.get(item.uri);
      const inferredKind = detectMediaKind(item.type, item.filename ?? item.uri);
      const width = item.width && item.width > 0 ? item.width : 512;
      const height = item.height && item.height > 0 ? item.height : 512;

      if (existing) {
        existing.entry.meta = item;
        if (existing.entry.status === 'missing') {
          existing.entry.kind = inferredKind;
          existing.entry.width = width;
          existing.entry.height = height;
          existing.entry.durationMs = item.duration;
          existing.entry.fileName = existing.entry.fileName ?? item.filename ?? item.title;
        }
        continue;
      }

      this.records.set(item.uri, {
        entry: {
          uri: item.uri,
          meta: item,
          status: 'missing',
          kind: inferredKind,
          width,
          height,
          durationMs: item.duration,
          fileName: item.filename ?? item.title,
        },
        element: null,
        fallbackCanvas: null,
        texture: null,
        textureDirty: true,
        lastVideoTime: -1,
      });
    }
  }

  private getOrCreateRecord(uri: string): InternalMediaRecord {
    const existing = this.records.get(uri);
    if (existing) return existing;
    const rec: InternalMediaRecord = {
      entry: {
        uri,
        status: 'missing',
        kind: detectMediaKind(undefined, uri),
        width: 512,
        height: 512,
        fileName: shortLabelFromUri(uri),
      },
      element: null,
      fallbackCanvas: null,
      texture: null,
      textureDirty: true,
      lastVideoTime: -1,
    };
    this.records.set(uri, rec);
    return rec;
  }

  private revokePreviousUrl(rec: InternalMediaRecord): void {
    if (rec.cleanupVideoListeners) {
      rec.cleanupVideoListeners();
      rec.cleanupVideoListeners = undefined;
    }
    if (rec.entry.objectUrl) {
      try {
        URL.revokeObjectURL(rec.entry.objectUrl);
      } catch {
        // ignore in environments without revokeObjectURL
      }
      rec.entry.objectUrl = undefined;
    }
    if (rec.element && typeof HTMLVideoElement !== 'undefined' && rec.element instanceof HTMLVideoElement) {
      rec.element.pause();
      rec.element.removeAttribute('src');
      rec.element.load();
    }
  }

  /**
   * Relinks a project media URI to a local user `File` or `Blob` (image, video, or audio).
   * Cleanly revokes any prior object URL for the same URI.
   */
  async linkFile(
    uri: string,
    file: File | Blob,
    fileName?: string,
  ): Promise<MediaAssetEntry> {
    const rec = this.getOrCreateRecord(uri);
    this.revokePreviousUrl(rec);

    const resolvedName =
      fileName ??
      (typeof File !== 'undefined' && file instanceof File ? file.name : undefined) ??
      rec.entry.fileName ??
      shortLabelFromUri(uri);

    const detectedKind = detectMediaKind(file.type, resolvedName);
    const kind = detectedKind !== 'unknown' ? detectedKind : rec.entry.kind;
    const objectUrl = URL.createObjectURL(file);

    rec.entry.fileName = resolvedName;
    rec.entry.objectUrl = objectUrl;
    rec.entry.kind = kind;
    rec.blob = file;
    rec.arrayBuffer = undefined;
    rec.element = null;
    rec.textureDirty = true;
    rec.lastVideoTime = -1;

    if (kind === 'audio') {
      const data = await file.arrayBuffer();
      if (rec.entry.objectUrl !== objectUrl) throw new Error('Audio link superseded');
      const durationMs = await this.options?.decodeAudio?.(uri, data);
      if (rec.entry.objectUrl !== objectUrl) throw new Error('Audio link superseded');
      rec.arrayBuffer = data;
      rec.entry.durationMs = durationMs;
      rec.entry.status = 'linked';
      return { ...rec.entry };
    }

    if (kind === 'video') {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.crossOrigin = 'anonymous';
      video.src = objectUrl;

      await new Promise<void>((resolve, reject) => {
        let metaFallbackTimer: ReturnType<typeof setTimeout> | null = null;
        const onReady = (): void => {
          cleanup();
          resolve();
        };
        const onMeta = (): void => {
          // Prefer waiting for first decoded frame (`loadeddata`), with fallback if slow
          if (video.readyState >= 2) {
            onReady();
            return;
          }
          if (!metaFallbackTimer) {
            metaFallbackTimer = setTimeout(onReady, 1200);
          }
        };
        const onError = (): void => {
          cleanup();
          reject(new Error(`Failed to load video media for URI: ${uri}`));
        };
        const cleanup = (): void => {
          if (metaFallbackTimer) {
            clearTimeout(metaFallbackTimer);
            metaFallbackTimer = null;
          }
          video.removeEventListener('loadeddata', onReady);
          video.removeEventListener('canplay', onReady);
          video.removeEventListener('loadedmetadata', onMeta);
          video.removeEventListener('error', onError);
        };
        video.addEventListener('loadeddata', onReady, { once: true });
        video.addEventListener('canplay', onReady, { once: true });
        video.addEventListener('loadedmetadata', onMeta, { once: true });
        video.addEventListener('error', onError, { once: true });
        video.load();
      });

      this.attachVideoFrameListeners(rec, video);
      rec.element = video;
      // A render while loading uploaded the placeholder into this texture.
      rec.textureDirty = true;
      rec.entry.width = video.videoWidth || rec.entry.width || 512;
      rec.entry.height = video.videoHeight || rec.entry.height || 512;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        rec.entry.durationMs = Math.round(video.duration * 1000);
      }
      rec.entry.status = 'linked';
      return { ...rec.entry };
    }

    // Default to image element loading (also covers unknown visual blobs)
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = objectUrl;

    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () =>
        reject(new Error(`Failed to decode image media for URI: ${uri}`));
    });
    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        // onload already succeeded
      }
    }

    rec.element = img;
    // A render while loading uploaded the placeholder into this texture.
    rec.textureDirty = true;
    rec.entry.kind = 'image';
    rec.entry.width = img.naturalWidth || img.width || rec.entry.width || 512;
    rec.entry.height = img.naturalHeight || img.height || rec.entry.height || 512;
    rec.entry.status = 'linked';
    return { ...rec.entry };
  }

  /**
   * Links an already-created DOM image, video, or canvas element to a media URI.
   */
  linkElement(
    uri: string,
    el: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    fileName?: string,
  ): MediaAssetEntry {
    const rec = this.getOrCreateRecord(uri);
    this.revokePreviousUrl(rec);

    rec.element = el;
    rec.textureDirty = true;
    rec.lastVideoTime = -1;
    if (fileName) rec.entry.fileName = fileName;

    if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
      this.attachVideoFrameListeners(rec, el);
      rec.entry.kind = 'video';
      rec.entry.width = el.videoWidth || el.width || rec.entry.width || 512;
      rec.entry.height = el.videoHeight || el.height || rec.entry.height || 512;
      if (Number.isFinite(el.duration) && el.duration > 0) {
        rec.entry.durationMs = Math.round(el.duration * 1000);
      }
    } else if (typeof HTMLImageElement !== 'undefined' && el instanceof HTMLImageElement) {
      rec.entry.kind = 'image';
      rec.entry.width = el.naturalWidth || el.width || rec.entry.width || 512;
      rec.entry.height = el.naturalHeight || el.height || rec.entry.height || 512;
    } else {
      rec.entry.kind = 'image';
      rec.entry.width = el.width || rec.entry.width || 512;
      rec.entry.height = el.height || rec.entry.height || 512;
    }

    rec.entry.status = 'linked';
    return { ...rec.entry };
  }

  /**
   * Explicitly generates and binds a synthetic placeholder canvas for a media URI.
   */
  generateSynthetic(uri: string, label?: string): MediaAssetEntry {
    const rec = this.getOrCreateRecord(uri);
    this.revokePreviousUrl(rec);

    const w = rec.entry.width || 512;
    const h = rec.entry.height || 512;
    const title = label ?? rec.entry.fileName ?? shortLabelFromUri(uri);
    const canvas = createSyntheticMediaCanvas(w, h, title, uri);

    rec.element = canvas;
    rec.fallbackCanvas = canvas;
    rec.entry.status = 'synthetic';
    rec.entry.width = canvas.width;
    rec.entry.height = canvas.height;
    if (label) rec.entry.fileName = label;
    rec.textureDirty = true;
    return { ...rec.entry };
  }

  /**
   * Returns a premultiplied WebGL2 texture for the given media URI.
   * - Images/canvases upload once and reuse their texture.
   * - Videos seek cleanly when scrubbed/paused and re-upload active frames.
   * - Missing URIs automatically fall back to a synthetic placeholder texture.
   */
  getTextureForUri(
    gl: WebGL2RenderingContext,
    uri: string,
    videoTimeMs?: number,
    videoSpeed = 1,
  ): MediaTextureResult | null {
    if (!uri) return null;
    this.gl = gl;

    const rec = this.getOrCreateRecord(uri);
    const el = rec.element;

    if (el && typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
      rec.lastUsedFrame = this.frameId;
      if (videoTimeMs !== undefined && Number.isFinite(videoTimeMs)) {
        const rawSec = Math.max(0, videoTimeMs / 1000);
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
        const targetSec = Math.min(rawSec, Math.max(0, dur - 0.001));
        if (this.playing) {
          const rate = this.playbackRate * (Number.isFinite(videoSpeed) && videoSpeed > 0 ? videoSpeed : 1);
          if (el.playbackRate !== rate) el.playbackRate = rate;
          if (!el.seeking && Math.abs(el.currentTime - targetSec) > PLAYBACK_DRIFT_SEC) {
            try {
              el.currentTime = targetSec;
            } catch {
              // ignore seek error before metadata ready
            }
          }
          if (el.paused && targetSec < dur - 0.05) {
            void el.play().catch(() => {});
          } else if (!el.paused && targetSec >= dur - 0.05) {
            el.pause();
          }
        } else if (!el.seeking && Math.abs(el.currentTime - targetSec) > 0.015) {
          try {
            el.currentTime = targetSec;
          } catch {
            // ignore seek error before metadata ready
          }
        }
      }

      if (el.readyState >= 2) {
        const w = el.videoWidth || rec.entry.width || 512;
        const h = el.videoHeight || rec.entry.height || 512;
        rec.entry.width = w;
        rec.entry.height = h;
        // Re-upload video texture every frame (keep LINEAR without mipmaps for per-frame video upload)
        rec.texture = uploadSourceToTexture(gl, el, rec.texture, false);
        rec.textureDirty = false;
        rec.lastVideoTime = el.currentTime;
        return { texture: rec.texture, width: w, height: h, isVideo: true };
      }

      if (rec.texture && !rec.textureDirty) {
        return {
          texture: rec.texture,
          width: rec.entry.width,
          height: rec.entry.height,
          isVideo: true,
        };
      }
      // Fall through to synthetic placeholder until first video frame decodes
    } else if (el) {
      if (!rec.texture || rec.textureDirty) {
        rec.texture = uploadSourceToTexture(gl, el, rec.texture, true);
        rec.textureDirty = false;
      }
      return {
        texture: rec.texture,
        width: rec.entry.width,
        height: rec.entry.height,
        isVideo: false,
      };
    }

    // Auto-generated synthetic fallback for missing / unloaded media
    if (typeof document === 'undefined') return null;
    if (!rec.fallbackCanvas) {
      rec.fallbackCanvas = createSyntheticMediaCanvas(
        rec.entry.width || 512,
        rec.entry.height || 512,
        rec.entry.fileName ?? shortLabelFromUri(uri),
        uri,
      );
      rec.textureDirty = true;
    }
    if (!rec.texture || rec.textureDirty) {
      rec.texture = uploadSourceToTexture(gl, rec.fallbackCanvas, rec.texture, true);
      rec.textureDirty = false;
    }
    return {
      texture: rec.texture,
      width: rec.fallbackCanvas.width,
      height: rec.fallbackCanvas.height,
      isVideo: false,
    };
  }

  /**
   * Returns audio blob / objectUrl / arrayBuffer associated with a linked audio URI.
   */
  getAudioBufferSource(uri: string): AudioBufferSourceRecord | undefined {
    const rec = this.records.get(uri);
    if (!rec) return undefined;
    if (!rec.entry.objectUrl && !rec.blob && !rec.arrayBuffer) return undefined;
    return {
      objectUrl: rec.entry.objectUrl,
      blob: rec.blob,
      arrayBuffer: rec.arrayBuffer,
    };
  }

  /**
   * Returns a snapshot of all tracked media assets and their relink statuses.
   */
  getEntries(): MediaAssetEntry[] {
    return Array.from(this.records.values(), (rec) => ({ ...rec.entry }));
  }

  /**
   * Clears all registered media assets for the previous project, freeing WebGL
   * textures, pausing video elements, and revoking object URLs while keeping
   * the WebGL2 context binding intact for the next project.
   */
  clear(glOverride?: WebGL2RenderingContext): void {
    const gl = glOverride ?? this.gl;
    for (const rec of this.records.values()) {
      if (gl && rec.texture) {
        gl.deleteTexture(rec.texture);
      }
      this.revokePreviousUrl(rec);
      rec.texture = null;
      rec.element = null;
      rec.fallbackCanvas = null;
      rec.blob = undefined;
      rec.arrayBuffer = undefined;
    }
    this.records.clear();
  }

  /**
   * Frees all WebGL textures, pauses videos, and revokes created object URLs.
   */
  dispose(glOverride?: WebGL2RenderingContext): void {
    this.clear(glOverride);
    this.gl = null;
  }
}
