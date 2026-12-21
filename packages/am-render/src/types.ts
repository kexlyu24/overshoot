import type {
  AmEvaluatedTransform,
  AmMediaItem,
  AmProject,
  SolidColor,
} from '@web-motion/am-core';
import type { AudioWaveformData } from './audio/audioEngine.js';

export type { AudioWaveformData };

export type RgbaColor = SolidColor;

export interface EffectParamChoice {
  value?: string;
  label?: string;
  enableTargets?: string;
}

export interface EffectParamDef {
  kind: string;
  id: string;
  label?: string;
  rawLabel?: string;
  default?: string;
  value?: string;
  min?: string;
  max?: string;
  step?: string;
  type?: string;
  srcType?: string;
  src?: string;
  downsample?: string;
  style?: string;
  enabled?: string;
  bias?: string;
  multiplier?: string;
  alpha?: string;
  invert?: string;
  applyto?: string;
  choices?: EffectParamChoice[];
}

export interface EffectShaderDef {
  type: 'fragment' | 'vertex' | string;
  precision?: string;
  group?: string;
  id?: string;
  fastMath?: boolean;
  source: string;
}

export interface EffectScriptDef {
  lang?: string;
  external?: string;
  source: string;
}

export interface EffectPassDef {
  target?: string;
  effect?: string;
  src?: string;
  blend?: string;
  [key: string]: unknown;
}

export interface EffectCatalogEntry {
  id: string;
  file: string;
  name?: string;
  rawName?: string;
  desc?: string;
  category?: string;
  tags: string[];
  internal: boolean;
  autoTransform: boolean;
  thumb?: string;
  extraAttrs: Record<string, string>;
  params: EffectParamDef[];
  hasShader: boolean;
  hasScript: boolean;
  shaders: EffectShaderDef[];
  scripts: EffectScriptDef[];
  iterParam?: string;
  passes?: EffectPassDef[];
}

export interface ShapeCatalogEntry {
  id: string;
  file: string;
  name?: string;
  params: EffectParamDef[];
  handles: Record<string, string>[];
  scripts: EffectScriptDef[];
}

export interface EngineShaderEntry {
  file: string;
  source: string;
}

export interface EffectCatalog {
  generatedAt?: string;
  effects: EffectCatalogEntry[];
  shapes: ShapeCatalogEntry[];
  engineShaders?: EngineShaderEntry[];
}

export type MediaAssetStatus = 'linked' | 'missing' | 'synthetic';

export interface MediaAssetEntry {
  uri: string;
  meta?: AmMediaItem;
  status: MediaAssetStatus;
  kind: 'image' | 'video' | 'audio' | 'unknown';
  width: number;
  height: number;
  durationMs?: number;
  fileName?: string;
  objectUrl?: string;
}

export interface LayerRenderState {
  id: string;
  label?: string;
  tag: string;
  visible: boolean;
  active: boolean;
  z: number;
  transform: AmEvaluatedTransform;
  effectIds: string[];
  blending?: string;
}

export interface RenderStats {
  frame: number;
  timeMs: number;
  activeLayers: number;
  drawCalls: number;
  renderMs: number;
  effectsExecuted: number;
  missingEffects: string[];
  warnings: string[];
}

export interface AmSceneRendererOptions {
  catalog?: EffectCatalog;
  checkerboard?: boolean;
  maxTextureSize?: number;
  /** Invoked after an async resource (web font, video frame seek/decode, context restore) re-renders the canvas. */
  onAsyncFrameReady?: (stats: RenderStats) => void;
  /** Invoked after an audio asset finishes background Web Audio decoding. */
  onAudioDecoded?: (uri: string) => void;
}

export interface RenderFrameOptions {
  /**
   * Optional output framebuffer width in pixels. Defaults to `project.scene.width`, shrunk to fit
   * the size set with `setViewportSize()` (keeping the scene aspect).
   */
  width?: number;
  /** Optional output framebuffer height in pixels (defaults to `project.scene.height`). */
  height?: number;
  /** When true, skips drawing the transparency checkerboard backdrop (used during export). */
  suppressCheckerboard?: boolean;
}

export interface AmSceneRenderer {
  readonly gl: WebGL2RenderingContext;
  setCatalog(catalog: EffectCatalog): void;
  setProject(project: AmProject | null): void;
  updateProject(project: AmProject): void;
  prepareFrame(timeMs: number): Promise<void>;
  renderFrame(timeMs: number, options?: RenderFrameOptions): RenderStats;
  renderFrameNumber(frame: number): RenderStats;
  setLayerVisibilityOverride(layerId: string, hidden: boolean | null): void;
  getLayerStates(timeMs: number): LayerRenderState[];
  linkMediaFile(uri: string, file: File | Blob, fileName?: string): Promise<MediaAssetEntry>;
  linkMediaElement(
    uri: string,
    el: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    fileName?: string,
  ): MediaAssetEntry;
  generateSyntheticMedia(uri: string, label?: string): MediaAssetEntry;
  getMediaAssets(): MediaAssetEntry[];
  registerImportedFont(name: string, data: ArrayBuffer | Uint8Array): Promise<boolean>;
  getAudioWaveform(uri: string, bucketCount?: number): AudioWaveformData | null;
  renderOfflineAudioMix(
    totalTimeMs?: number,
    sampleRate?: number,
  ): Promise<AudioBuffer | null>;
  syncAudio(timeMs: number, playing: boolean, playbackRate?: number): void;
  setAudioMuted(muted: boolean): void;
  setCheckerboard(enabled: boolean): void;
  /**
   * Increases whenever something other than the project itself changes what a frame would look
   * like (visibility overrides, checkerboard, media, fonts, catalog). Frame caches key on it plus
   * the (immutable) project object to know when they are stale.
   */
  getContentRevision(): number;
  /**
   * The part of the content revision caused by resources rather than settings: fonts loaded, media
   * linked, catalog or GPU context changes. Persistent caches use it to drop frames rendered before.
   */
  getResourceRevision(): number;
  /** The composition currently being rendered. */
  getProject(): AmProject | null;
  /** Shows an already-rendered frame (e.g. from a RAM preview cache) on the canvas, scaled to fill it. */
  presentImage(image: ImageBitmap): void;
  resize(width: number, height: number): void;
  /**
   * Device-pixel size the canvas is shown at. Renders without an explicit width/height are drawn
   * no larger than this (never above the scene size), like After Effects' Auto resolution.
   * Pass `null` to always render at the scene size.
   */
  setViewportSize(size: { width: number; height: number } | null): void;
  clear(bgcolor?: string): void;
  dispose(): void;
}

/** Backwards-compatible alias */
export type AmRenderer = AmSceneRenderer;
