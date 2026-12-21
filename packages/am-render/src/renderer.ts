import {
  applyLayerParenting,
  bakeCamera,
  collectReferencedMediaUris,
  colorAtop,
  evaluateKeyable,
  evaluatePathContours,
  evaluateProperty,
  evaluateTransform,
  expandRepeatEffects,
  frameNumberFromTime,
  getActiveCameraAtTime,
  isLayerActiveAtTime,
  isRepeatEffectId,
  layerFractionalTime,
  parseAmColor,
  quantizeTime,
  retimeNestedScene,
  SOLID_BLACK,
  SOLID_WHITE,
  sortLayersByZ,
  timeFromFrameNumber,
  transformToMatrix,
  type AmBlendingMode,
  type AmEffect,
  type AmEvaluatedContour,
  type AmEvaluatedTransform,
  type AmLayer,
  type AmProject,
  type AmPropertyValue,
  type AmSceneMeta,
  type Matrix3x3,
  type Rect,
  type SolidColor,
  type Vec2,
} from '@web-motion/am-core';
import type {
  AmSceneRenderer,
  AmSceneRendererOptions,
  AudioWaveformData,
  EffectCatalog,
  EffectCatalogEntry,
  LayerRenderState,
  MediaAssetEntry,
  RenderFrameOptions,
  RenderStats,
} from './types.js';
import type { IFboTarget, OverdrawViewport } from './internal.js';
import { EffectCatalogRegistry } from './catalog.js';
import { FboPool } from './gl/fboPool.js';
import { QuadRenderer } from './gl/quad.js';
import {
  edgeDecorationsToSyntheticEffects,
  EffectRunner,
  type EvaluatedEdgeDecoration,
} from './gl/effectRunner.js';
import { JsEffectSandbox } from './script/jsSandbox.js';
import {
  buildBuiltinShapeContours,
  computeContoursBounds,
  ShapeRasterizer,
  type CenteredBorderOptions,
  type DrawingTaperOptions,
} from './raster/shapeRasterizer.js';
import {
  TextRasterizer,
  type TextTransformParams,
} from './raster/textRasterizer.js';
import { MediaManager } from './raster/mediaManager.js';
import { AmAudioEngine } from './audio/audioEngine.js';

const MAX_NESTED_DEPTH = 8;

/** Effects handled natively by compositor/rasterizer rather than GLSL shader passes. */
const NATIVE_HANDLED_EFFECT_IDS = new Set<string>([
  'com.alightcreative.effects.repeat',
  'com.alightcreative.effects.repeat.line',
  'com.alightcreative.effects.repeat.grid',
  'com.alightcreative.effects.repeat.radial',
  'com.alightcreative.effects.repeat.scatter',
  'com.alightcreative.effects.repeat.path',
  'com.alightcreative.effects.repeat.echokf',
  'com.alightcreative.effects.parenthelper',
  'com.alightcreative.effects.timequant',
  'com.alightcreative.effects.textspacing',
  'com.alightcreative.effects.texttransform',
  'com.alightcreative.effects.drawing.progress',
  'com.alightcreative.effects.drawing.strokecolor',
  'com.alightcreative.effects.drawing.stroketaper',
]);

interface RenderableGroup {
  layer: AmLayer;
  clippingChildren: AmLayer[];
  z: number;
}

interface ShaderPassItem {
  id: string;
  params: Record<string, AmPropertyValue>;
  shaderGroups?: number[];
  shaderParamsOverride?: Record<string, AmPropertyValue>;
}

interface ScriptEvalAggregate {
  transform: AmEvaluatedTransform;
  velocity: Vec2;
  angularVelocity: number;
  scaleVelocity: number;
  shaderGroupsByIndex: Map<number, number[]>;
  shaderParamsByIndex: Map<number, Record<string, AmPropertyValue>>;
}

function asNumber(val: AmPropertyValue | undefined, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'string') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function asBool(val: AmPropertyValue | undefined, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') return val === 'true' || val === '1';
  return fallback;
}

function asVec2(val: AmPropertyValue | undefined, fallback: Vec2): Vec2 {
  if (val && typeof val === 'object' && 'x' in val && 'y' in val) {
    return { x: (val as Vec2).x, y: (val as Vec2).y };
  }
  return fallback;
}

function asColor(val: AmPropertyValue | undefined, fallback: SolidColor): SolidColor {
  if (val && typeof val === 'object' && 'r' in val && 'g' in val && 'b' in val && 'a' in val) {
    return val as SolidColor;
  }
  if (typeof val === 'string') {
    return parseAmColor(val, fallback);
  }
  return fallback;
}

function isRenderableLayerTag(tag: string): boolean {
  return tag !== 'audio' && tag !== 'camera' && tag !== 'nullobj';
}

function getParamAccumMode(
  entry: EffectCatalogEntry | undefined,
  paramId: string,
): 'hz' | 'rpm' | undefined {
  const def = entry?.params.find((p) => p.id === paramId);
  if (!def?.type) return undefined;
  const t = def.type.toLowerCase();
  if (t === 'hz') return 'hz';
  if (t === 'rpm') return 'rpm';
  return undefined;
}

function parseDefaultCatalogParamValue(
  rawDefault: string | undefined,
  kind: string,
): AmPropertyValue | undefined {
  if (rawDefault === undefined) return undefined;
  const trimmed = rawDefault.trim();
  if (kind === 'switch') {
    return trimmed === 'true' || trimmed === '1';
  }
  if (kind === 'color') {
    return parseAmColor(trimmed, SOLID_WHITE);
  }
  if (kind === 'point' || kind === 'xyz' || kind === 'hue-disc') {
    const parts = trimmed.split(',').map((s) => Number(s.trim()));
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      return { x: parts[0]!, y: parts[1]!, z: parts[2]! };
    }
    if (parts.length >= 2 && parts.every((n) => Number.isFinite(n))) {
      return { x: parts[0]!, y: parts[1]! };
    }
  }
  if (kind === 'orient') {
    const parts = trimmed.split(',').map((s) => Number(s.trim()));
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      return { x: parts[0]!, y: parts[1]!, z: parts[2]!, w: parts[3]! };
    }
  }
  const n = Number(trimmed);
  if (Number.isFinite(n)) return n;
  return trimmed;
}

function evaluateEffectParams(
  effect: AmEffect,
  t: number,
  durationSec: number,
  catalogEntry?: EffectCatalogEntry,
): Record<string, AmPropertyValue> {
  const out: Record<string, AmPropertyValue> = {};

  if (catalogEntry) {
    for (const def of catalogEntry.params) {
      if (def.kind === 'texture' || def.kind === 'tip') continue;
      const defVal = parseDefaultCatalogParamValue(def.default ?? def.value, def.kind);
      if (defVal !== undefined) {
        out[def.id] = defVal;
      }
    }
  }

  for (const prop of effect.propertyList) {
    const accumMode = getParamAccumMode(catalogEntry, prop.name);
    out[prop.name] = evaluateProperty(prop, t, {
      accumMode,
      durationSec,
    });
  }

  return out;
}

function findActiveEffect(layer: AmLayer, effectId: string): AmEffect | undefined {
  for (const fx of layer.effects) {
    if (!fx.hidden && fx.id === effectId) return fx;
  }
  return undefined;
}

interface RenderSceneResult {
  fbo: IFboTarget;
  contentUv: Rect;
}

/**
 * Reads Alight Motion's `overdraw` and `max-overdraw` / `maxOverdraw` metadata from
 * an effect catalog entry (`VisualEffectParserKt.java:162-175`).
 */
export function getEffectOverdrawConfig(
  entry: EffectCatalogEntry | undefined,
): { enabled: boolean; maxOverdraw: number } {
  if (!entry?.extraAttrs) return { enabled: false, maxOverdraw: 0 };
  if (entry.extraAttrs.overdraw !== 'true') {
    return { enabled: false, maxOverdraw: 0 };
  }
  const rawMax = entry.extraAttrs['max-overdraw'] ?? entry.extraAttrs.maxOverdraw;
  const parsed = rawMax !== undefined ? parseFloat(rawMax) : NaN;
  const maxOverdraw = Number.isFinite(parsed) && parsed > 0 ? parsed : 0.5;
  return { enabled: true, maxOverdraw };
}

/**
 * Allocates integer-symmetric overdraw pixel margins around `(viewW, viewH)` capped by
 * `maxTextureSize` (`OT2.java:479-515`), keeping exact 1:1 texel alignment for the visible
 * `[0..1]` composition frame inside `contentUv`.
 */
export function createOverdrawViewport(
  sceneW: number,
  sceneH: number,
  viewW: number,
  viewH: number,
  overdrawFactor: number,
  maxTextureSize: number,
): { fboW: number; fboH: number; viewport: OverdrawViewport } {
  const safeSceneW = Math.max(1, sceneW);
  const safeSceneH = Math.max(1, sceneH);
  const safeViewW = Math.max(1, Math.round(viewW));
  const safeViewH = Math.max(1, Math.round(viewH));
  const clampedOverdraw = Math.max(0, Math.min(overdrawFactor, 1.0));

  if (clampedOverdraw <= 1e-6) {
    return {
      fboW: safeViewW,
      fboH: safeViewH,
      viewport: {
        left: 0,
        top: 0,
        width: safeSceneW,
        height: safeSceneH,
        viewWidth: safeViewW,
        viewHeight: safeViewH,
        marginX: 0,
        marginY: 0,
        contentUv: { left: 0, top: 0, right: 1, bottom: 1 },
      },
    };
  }

  const rawMarginPxX = Math.round(safeViewW * clampedOverdraw);
  const rawMarginPxY = Math.round(safeViewH * clampedOverdraw);
  const maxDim = Math.max(safeViewW, safeViewH, maxTextureSize);
  const actualMarginPxX = Math.max(
    0,
    Math.min(rawMarginPxX, Math.floor((maxDim - safeViewW) / 2)),
  );
  const actualMarginPxY = Math.max(
    0,
    Math.min(rawMarginPxY, Math.floor((maxDim - safeViewH) / 2)),
  );
  const fboW = safeViewW + actualMarginPxX * 2;
  const fboH = safeViewH + actualMarginPxY * 2;
  const marginX = actualMarginPxX / safeViewW;
  const marginY = actualMarginPxY / safeViewH;

  return {
    fboW,
    fboH,
    viewport: {
      left: -safeSceneW * marginX,
      top: -safeSceneH * marginY,
      width: safeSceneW * (1 + 2 * marginX),
      height: safeSceneH * (1 + 2 * marginY),
      viewWidth: safeViewW,
      viewHeight: safeViewH,
      marginX,
      marginY,
      contentUv: {
        left: actualMarginPxX / fboW,
        top: actualMarginPxY / fboH,
        right: (actualMarginPxX + safeViewW) / fboW,
        bottom: (actualMarginPxY + safeViewH) / fboH,
      },
    },
  };
}

function transformRectByMatrix(rect: Rect, m: Matrix3x3): Rect {
  const corners: readonly [number, number][] = [
    [rect.left, rect.top],
    [rect.right, rect.top],
    [rect.right, rect.bottom],
    [rect.left, rect.bottom],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    const w = m[6] * x + m[7] * y + m[8];
    const invW = Math.abs(w) > 1e-8 ? 1 / w : 1;
    const tx = (m[0] * x + m[1] * y + m[2]) * invW;
    const ty = (m[3] * x + m[4] * y + m[5]) * invW;
    if (tx < minX) minX = tx;
    if (ty < minY) minY = ty;
    if (tx > maxX) maxX = tx;
    if (ty > maxY) maxY = ty;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { left: 0, top: 0, right: 0, bottom: 0 };
  }
  return { left: minX, top: minY, right: maxX, bottom: maxY };
}

function computeBoundsOverhangFraction(
  worldBounds: Rect,
  sceneW: number,
  sceneH: number,
): number {
  const safeW = Math.max(1, sceneW);
  const safeH = Math.max(1, sceneH);
  // Matches SceneRenderingKt.java:369-372 (expand by 2px before computing overhang)
  const left = worldBounds.left - 2;
  const top = worldBounds.top - 2;
  const right = worldBounds.right + 2;
  const bottom = worldBounds.bottom + 2;
  const overhangX = Math.max(-Math.min(0, left), Math.max(0, right - safeW)) / safeW;
  const overhangY = Math.max(-Math.min(0, top), Math.max(0, bottom - safeH)) / safeH;
  return Math.max(0, overhangX, overhangY);
}

function computeDrawingBounds(layer: AmLayer): Rect {
  if (!layer.drawingStrokes || layer.drawingStrokes.length === 0) {
    return { left: -100, top: -100, right: 100, bottom: 100 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of layer.drawingStrokes) {
    const halfWidth = Math.max(1, Number.isFinite(stroke.size) ? stroke.size * 0.5 : 4);
    for (const pt of stroke.points) {
      const r =
        stroke.brushType === 'brush' && pt.pressure !== undefined && Number.isFinite(pt.pressure)
          ? Math.max(0.5, pt.pressure * halfWidth)
          : halfWidth;
      if (pt.x - r < minX) minX = pt.x - r;
      if (pt.y - r < minY) minY = pt.y - r;
      if (pt.x + r > maxX) maxX = pt.x + r;
      if (pt.y + r > maxY) maxY = pt.y + r;
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { left: -100, top: -100, right: 100, bottom: 100 };
  }
  return { left: minX, top: minY, right: maxX, bottom: maxY };
}

function computeLayerBoundsFromShapeProps(layer: AmLayer, t: number): Rect {
  const sizeProp = layer.shapeProperties.size;
  if (sizeProp) {
    const val = evaluateProperty(sizeProp, t);
    const v = asVec2(val, { x: 100, y: 100 });
    const hx = Math.max(1, Math.abs(v.x));
    const hy = Math.max(1, Math.abs(v.y));
    return { left: -hx, top: -hy, right: hx, bottom: hy };
  }
  return { left: -100, top: -100, right: 100, bottom: 100 };
}

/**
 * Alight Motion strokes a shape's outline after the layer transform, so `<path-stroke>` and
 * centered-border widths are comp pixels and do not grow with layer/camera scale. Shapes are
 * rasterized in layer units here, so divide by the transform's scale (NanoVG's average scale).
 */
function compPxToLayerUnits(px: number, scale: Vec2): number {
  const s = (Math.abs(scale.x) + Math.abs(scale.y)) / 2;
  return px / Math.max(s, 1e-3);
}

function isSimpleRectShape(layer: AmLayer): boolean {
  const s = layer.shapeType ?? '';
  return (
    s === '' ||
    s === '.rect' ||
    s === 'rect' ||
    s === 'com.alightcreative.shapes.rect'
  );
}

function applyNativeGlBlend(gl: WebGL2RenderingContext, mode: AmBlendingMode): void {
  gl.enable(gl.BLEND);
  gl.blendEquation(gl.FUNC_ADD);
  switch (mode) {
    case 'screen':
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
      break;
    case 'clipping-mask':
      gl.blendFunc(gl.DST_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      break;
    case 'mask':
      gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
      break;
    case 'exclude':
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
      break;
    case 'normal':
    default:
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      break;
  }
}

function clearFbo(
  gl: WebGL2RenderingContext,
  fbo: IFboTarget,
  r = 0,
  g = 0,
  b = 0,
  a = 0,
): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.fbo);
  gl.viewport(0, 0, fbo.width, fbo.height);
  gl.disable(gl.SCISSOR_TEST);
  gl.clearColor(r, g, b, a);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

export class WebGL2SceneRenderer implements AmSceneRenderer {
  public readonly gl: WebGL2RenderingContext;

  private readonly canvas: HTMLCanvasElement;
  private readonly catalog: EffectCatalogRegistry;
  private readonly fboPool: FboPool;
  private readonly quad: QuadRenderer;
  private readonly effectRunner: EffectRunner;
  private readonly jsSandbox: JsEffectSandbox;
  private readonly shapeRasterizer: ShapeRasterizer;
  private readonly textRasterizer: TextRasterizer;
  private readonly mediaManager: MediaManager;
  private readonly audioEngine: AmAudioEngine;

  private project: AmProject | null = null;
  private checkerboard = false;
  private maxTextureSize: number;
  private visibilityOverrides = new Map<string, boolean>();
  private lastRenderedTimeMs = 0;
  private viewportSize: { width: number; height: number } | null = null;
  private contentRevision = 0;
  private resourceRevision = 0;
  private presentTexture: WebGLTexture | null = null;
  private contextLost = false;
  private disposed = false;
  private readonly onAsyncFrameReady?: (stats: RenderStats) => void;
  private readonly handleContextLost: (event: Event) => void;
  private readonly handleContextRestored: () => void;

  constructor(canvas: HTMLCanvasElement, options?: AmSceneRendererOptions) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      throw new Error('WebGL2 is not supported by this browser/canvas.');
    }

    this.canvas = canvas;
    this.gl = gl;
    this.checkerboard = options?.checkerboard ?? false;
    this.onAsyncFrameReady = options?.onAsyncFrameReady;
    const glMax = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 4096;
    this.maxTextureSize = Math.min(options?.maxTextureSize ?? 4096, glMax);

    this.catalog = new EffectCatalogRegistry(options?.catalog);
    this.fboPool = new FboPool(gl, this.maxTextureSize);
    this.quad = new QuadRenderer(gl);
    this.effectRunner = new EffectRunner(gl, this.catalog, this.fboPool);
    this.jsSandbox = new JsEffectSandbox();
    this.shapeRasterizer = new ShapeRasterizer(gl);
    const triggerAsyncRerender = (): void => {
      if (this.disposed || !this.project || this.contextLost) return;
      const stats = this.renderFrame(this.lastRenderedTimeMs);
      this.onAsyncFrameReady?.(stats);
    };
    this.textRasterizer = new TextRasterizer(gl, {
      onFontLoaded: () => {
        this.bumpResourceRevision();
        triggerAsyncRerender();
      },
    });
    this.audioEngine = new AmAudioEngine();
    this.audioEngine.setOnAudioDecoded(options?.onAudioDecoded);
    this.mediaManager = new MediaManager({
      onMediaFrameReady: triggerAsyncRerender,
      decodeAudio: async (uri, data) => {
        await this.audioEngine.loadAudioFile(uri, data);
        const buffer = this.audioEngine.getAudioBuffer(uri);
        if (!buffer?.duration) throw new Error('This browser could not decode the audio file.');
        return Math.max(1, Math.round(buffer.duration * 1000));
      },
    });

    this.handleContextLost = (event: Event): void => {
      event.preventDefault();
      this.contextLost = true;
    };
    this.handleContextRestored = (): void => {
      this.contextLost = false;
      this.bumpResourceRevision();
      this.presentTexture = null;
      this.fboPool.clearUnused();
      this.effectRunner.clearCache();
      this.shapeRasterizer.clearCache(this.gl);
      this.textRasterizer.clearCache(this.gl);
      triggerAsyncRerender();
    };
    canvas.addEventListener('webglcontextlost', this.handleContextLost);
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored);
  }

  getContentRevision(): number {
    return this.contentRevision;
  }

  getResourceRevision(): number {
    return this.resourceRevision;
  }

  /** Fonts, media, catalog or GPU context changed: frames may differ even for an identical project. */
  private bumpResourceRevision(): void {
    this.contentRevision += 1;
    this.resourceRevision += 1;
  }

  getProject(): AmProject | null {
    return this.project;
  }

  presentImage(image: ImageBitmap): void {
    if (this.disposed || this.contextLost || this.gl.isContextLost()) return;
    const gl = this.gl;
    this.resize(image.width, image.height);
    if (!this.presentTexture) {
      this.presentTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.presentTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.presentTexture);
    // WebGL ignores UNPACK_FLIP_Y / UNPACK_PREMULTIPLY_ALPHA for ImageBitmap sources, so the texture
    // keeps the bitmap's top-down rows (flipped below when drawing) and its own alpha mode.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    applyNativeGlBlend(gl, 'normal');
    // Bitmap rows are top-down while FBO textures (drawn with flipY=false) are bottom-up.
    this.quad.drawFullscreenTexture(this.presentTexture!, 1.0, true);
  }

  setCatalog(catalog: EffectCatalog): void {
    this.bumpResourceRevision();
    this.catalog.setCatalog(catalog);
    this.effectRunner.clearCache();
    this.jsSandbox.clearCache();
    this.shapeRasterizer.clearCache(this.gl);
  }

  private collectAllProjectMedia(project: AmProject): AmProject['media'] {
    const out: AmProject['media'] = [];
    const seen = new Set<string>();
    const walk = (scene: AmProject) => {
      for (const item of scene.media) {
        if (item.uri && !seen.has(item.uri)) {
          seen.add(item.uri);
          out.push(item);
        }
      }
      for (const layer of scene.layers) {
        if (layer.nestedScene) {
          walk(layer.nestedScene);
        }
      }
    };
    walk(project);
    // Layers can use media no <media> entry declares (e.g. Alight Motion's `sample:` images in presets).
    const referenced = new Set<string>();
    collectReferencedMediaUris(project.layers, referenced);
    for (const uri of referenced) {
      if (!seen.has(uri)) out.push({ uri });
    }
    return out;
  }

  setProject(project: AmProject | null): void {
    this.project = project;
    this.visibilityOverrides.clear();
    this.shapeRasterizer.clearCache(this.gl);
    this.textRasterizer.clearCache(this.gl);
    this.audioEngine.clear();
    this.mediaManager.clear(this.gl);

    if (project) {
      this.mediaManager.registerProjectMedia(this.collectAllProjectMedia(project));
      this.resize(project.scene.width, project.scene.height);
    }
  }

  /**
   * Lightweight in-place project update for live editing (drag/sliders/undo):
   * preserves linked media assets, visibility overrides, and audio state while
   * clearing stale static vector caches and resizing only if dimensions changed.
   */
  updateProject(project: AmProject): void {
    const prev = this.project;
    this.project = project;
    this.shapeRasterizer.clearCache(this.gl);
    this.textRasterizer.clearCache(this.gl);
    this.mediaManager.registerProjectMedia(this.collectAllProjectMedia(project));
    if (
      !prev ||
      prev.scene.width !== project.scene.width ||
      prev.scene.height !== project.scene.height
    ) {
      this.resize(project.scene.width, project.scene.height);
    }
  }

  setLayerVisibilityOverride(layerId: string, hidden: boolean | null): void {
    // Only real changes count: callers reset overrides in bulk (e.g. on scene navigation).
    const previous = this.visibilityOverrides.get(layerId);
    if (hidden === null) {
      if (previous === undefined) return;
      this.visibilityOverrides.delete(layerId);
    } else {
      if (previous === hidden) return;
      this.visibilityOverrides.set(layerId, hidden);
    }
    this.contentRevision += 1;
  }

  setCheckerboard(enabled: boolean): void {
    if (enabled !== this.checkerboard) this.contentRevision += 1;
    this.checkerboard = enabled;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.min(this.maxTextureSize, Math.floor(width)));
    const h = Math.max(1, Math.min(this.maxTextureSize, Math.floor(height)));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, w, h);
  }

  setViewportSize(size: { width: number; height: number } | null): void {
    this.viewportSize =
      size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width > 0 && size.height > 0
        ? { width: size.width, height: size.height }
        : null;
  }

  clear(bgcolor = '#ff000000'): void {
    const gl = this.gl;
    const { r, g, b, a } = parseAmColor(bgcolor);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(r * a, g * a, b * a, a);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  async linkMediaFile(
    uri: string,
    file: File | Blob,
    fileName?: string,
  ): Promise<MediaAssetEntry> {
    const entry = await this.mediaManager.linkFile(uri, file, fileName);
    this.bumpResourceRevision();
    if (entry.kind === 'video') {
      try {
        const buf = await file.arrayBuffer();
        await this.audioEngine.loadAudioFile(uri, buf);
      } catch {
        // Video-only files without audio tracks may fail decodeAudioData; safe to ignore.
      }
    }
    return entry;
  }

  linkMediaElement(
    uri: string,
    el: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    fileName?: string,
  ): MediaAssetEntry {
    this.bumpResourceRevision();
    return this.mediaManager.linkElement(uri, el, fileName);
  }

  generateSyntheticMedia(uri: string, label?: string): MediaAssetEntry {
    this.bumpResourceRevision();
    return this.mediaManager.generateSynthetic(uri, label);
  }

  getMediaAssets(): MediaAssetEntry[] {
    return this.mediaManager.getEntries();
  }

  async registerImportedFont(
    name: string,
    data: ArrayBuffer | Uint8Array,
  ): Promise<boolean> {
    const ok = await this.textRasterizer.registerImportedFont(name, data);
    this.bumpResourceRevision();
    return ok;
  }

  getAudioWaveform(uri: string, bucketCount?: number): AudioWaveformData | null {
    return this.audioEngine.getWaveform(uri, bucketCount);
  }

  async renderOfflineAudioMix(
    totalTimeMs?: number,
    sampleRate?: number,
  ): Promise<AudioBuffer | null> {
    if (!this.project) return null;
    const resolvedTotalMs = totalTimeMs ?? this.project.scene.totalTime;
    if (!Number.isFinite(resolvedTotalMs) || resolvedTotalMs <= 0) return null;

    const { layers, evaluateGain } = this.collectFlattenedAudioLayers(this.project);
    if (layers.length === 0) return null;

    return this.audioEngine.renderOfflineMix(
      layers,
      resolvedTotalMs,
      sampleRate,
      evaluateGain,
    );
  }

  private collectFlattenedAudioLayers(rootProject: AmProject): {
    layers: AmLayer[];
    evaluateGain: (layer: AmLayer, timeMs: number) => number;
  } {
    const layers: AmLayer[] = [];
    const gainEvaluators = new Map<AmLayer, (hostTimeMs: number) => number>();

    const walk = (
      project: AmProject,
      hostOriginMs: number,
      nestedOriginMs: number,
      cumulativeSpeed: number,
      windowStartMs: number,
      windowEndMs: number,
      idPrefix: string,
      depth: number,
    ): void => {
      for (const layer of project.layers) {
        if (this.isLayerHidden(layer)) continue;

        if (layer.tag === 'audio') {
          if (!layer.src) continue;

          if (depth === 0) {
            const effectiveLayer = layer.hidden ? { ...layer, hidden: false } : layer;
            layers.push(effectiveLayer);
            gainEvaluators.set(effectiveLayer, (tMs) => {
              if (!layer.gain) return 1;
              const t = layerFractionalTime(layer, tMs);
              return evaluateKeyable(layer.gain, t);
            });
            continue;
          }

          const rawHostStart =
            hostOriginMs + (layer.startTime - nestedOriginMs) / cumulativeSpeed;
          const rawHostEnd =
            hostOriginMs + (layer.endTime - nestedOriginMs) / cumulativeSpeed;
          const clampedStart = Math.max(windowStartMs, rawHostStart);
          const clampedEnd = Math.min(windowEndMs, rawHostEnd);
          if (clampedEnd <= clampedStart) continue;

          const baseSpeed = Math.max(
            0.01,
            Number.isFinite(layer.speed) ? (layer.speed as number) : 1,
          );
          const effectiveSpeed = baseSpeed * cumulativeSpeed;
          const skippedHostMs = Math.max(0, clampedStart - rawHostStart);
          const adjustedInTime =
            !layer.loop && skippedHostMs > 0
              ? (layer.inTime ?? 0) + skippedHostMs * effectiveSpeed
              : layer.inTime;

          const flattened: AmLayer = {
            ...layer,
            id: `${idPrefix}${layer.id}`,
            hidden: false,
            startTime: clampedStart,
            endTime: clampedEnd,
            speed: effectiveSpeed,
            inTime: adjustedInTime,
          };

          layers.push(flattened);
          gainEvaluators.set(flattened, (hostTimeMs) => {
            if (!layer.gain) return 1;
            const nestedTimeMs =
              (hostTimeMs - hostOriginMs) * cumulativeSpeed + nestedOriginMs;
            const t = layerFractionalTime(layer, nestedTimeMs);
            return evaluateKeyable(layer.gain, t);
          });
        } else if (
          layer.tag === 'embedScene' &&
          layer.nestedScene &&
          depth < MAX_NESTED_DEPTH
        ) {
          const embedHostStart =
            hostOriginMs + (layer.startTime - nestedOriginMs) / cumulativeSpeed;
          const embedHostEnd =
            hostOriginMs + (layer.endTime - nestedOriginMs) / cumulativeSpeed;
          const nextWindowStart = Math.max(windowStartMs, embedHostStart);
          const nextWindowEnd = Math.min(windowEndMs, embedHostEnd);
          if (nextWindowEnd <= nextWindowStart) continue;

          const embedSpeed = Math.max(
            0.01,
            Number.isFinite(layer.nestedSceneSpeedFactor)
              ? (layer.nestedSceneSpeedFactor as number)
              : 1,
          );
          const embedInTime = layer.inTime ?? 0;

          walk(
            layer.nestedScene,
            embedHostStart,
            embedInTime,
            cumulativeSpeed * embedSpeed,
            nextWindowStart,
            nextWindowEnd,
            `${idPrefix}${layer.id}::`,
            depth + 1,
          );
        }
      }
    };

    walk(rootProject, 0, 0, 1, -Infinity, Infinity, '', 0);

    return {
      layers,
      evaluateGain: (layer, timeMs) => {
        const fn = gainEvaluators.get(layer);
        if (fn) return fn(timeMs);
        if (!layer.gain) return 1;
        const t = layerFractionalTime(layer, timeMs);
        return evaluateKeyable(layer.gain, t);
      },
    };
  }

  syncAudio(timeMs: number, playing: boolean, playbackRate = 1): void {
    this.mediaManager.setPlayback(playing, playbackRate);
    if (!this.project) {
      this.audioEngine.sync([], timeMs, false, playbackRate);
      return;
    }
    const { layers, evaluateGain } = this.collectFlattenedAudioLayers(this.project);
    this.audioEngine.sync(layers, timeMs, playing, playbackRate, evaluateGain);
  }

  setAudioMuted(muted: boolean): void {
    this.audioEngine.setMuted(muted);
  }

  getLayerStates(timeMs: number): LayerRenderState[] {
    if (!this.project) return [];
    const proj = this.project;
    return proj.layers.map((layer) => {
      const hidden = this.isLayerHidden(layer);
      const active = !hidden && isLayerActiveAtTime(layer.startTime, layer.endTime, timeMs);
      const t = layerFractionalTime(layer, timeMs);
      const evaluated = this.evaluateTransformWithScripts(layer, proj, timeMs, t).transform;
      const parented = applyLayerParenting(layer, proj, timeMs, (parentLayer, pTimeMs) => {
        const pt = layerFractionalTime(parentLayer, pTimeMs);
        return this.evaluateTransformWithScripts(parentLayer, proj, pTimeMs, pt).transform;
      });
      const finalTransform =
        layer.parent && layer.parent !== '0' ? parented : evaluated;

      return {
        id: layer.id,
        label: layer.label,
        tag: layer.tag,
        visible: !hidden,
        active,
        z: finalTransform.location.z,
        transform: finalTransform,
        effectIds: layer.effectIds,
        blending: layer.blending,
      };
    });
  }

  async prepareFrame(timeMs: number): Promise<void> {
    if (!this.project || this.disposed) return;
    // Offline export needs exact per-frame seeks, never free-running playback.
    this.mediaManager.setPlayback(false);

    const videoSeeks = new Map<string, number>();

    const collect = (proj: AmProject, sceneTimeMs: number, depth: number): void => {
      if (depth > MAX_NESTED_DEPTH) return;
      for (const layer of proj.layers) {
        if (!isRenderableLayerTag(layer.tag)) continue;
        if (this.isLayerHidden(layer)) continue;
        if (!isLayerActiveAtTime(layer.startTime, layer.endTime, sceneTimeMs)) continue;

        if (layer.tag === 'embedScene' && layer.nestedScene) {
          const hostFphs = this.getProjectFphs(proj.scene);
          const retimed = retimeNestedScene(layer, sceneTimeMs, hostFphs);
          if (retimed.visible) {
            collect(layer.nestedScene, retimed.timeMs, depth + 1);
          }
          continue;
        }

        const mediaUri = layer.fillVideo ?? layer.fillImage ?? layer.src;
        const isMediaFill =
          (layer.fillType === 'media' || layer.tag === 'image' || layer.tag === 'video') &&
          Boolean(mediaUri);
        if (isMediaFill && mediaUri) {
          const speed = layer.speed ?? 1;
          const inTime = layer.inTime ?? 0;
          const videoTimeMs = Math.max(0, (sceneTimeMs - layer.startTime) * speed + inTime);
          videoSeeks.set(mediaUri, videoTimeMs);
        }
      }
    };

    collect(this.project, timeMs, 0);
    if (videoSeeks.size === 0) return;

    this.mediaManager.setSuppressFrameReadyCallback(true);
    try {
      await Promise.all(
        Array.from(videoSeeks.entries(), ([uri, vTimeMs]) =>
          this.mediaManager.seekVideoAndWait(uri, vTimeMs),
        ),
      );
    } finally {
      this.mediaManager.setSuppressFrameReadyCallback(false);
    }
  }

  renderFrameNumber(frame: number): RenderStats {
    if (!this.project) {
      this.clear('#ff000000');
      return {
        frame,
        timeMs: 0,
        activeLayers: 0,
        drawCalls: 0,
        renderMs: 0,
        effectsExecuted: 0,
        missingEffects: [],
        warnings: [],
      };
    }
    const fphs = this.getProjectFphs(this.project.scene);
    const timeMs = timeFromFrameNumber(frame, fphs);
    return this.renderFrame(timeMs);
  }

  renderFrame(timeMs: number, options?: RenderFrameOptions): RenderStats {
    const startPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastRenderedTimeMs = timeMs;

    if (!this.project || this.disposed) {
      this.clear('#ff000000');
      return {
        frame: 0,
        timeMs,
        activeLayers: 0,
        drawCalls: 0,
        renderMs: 0,
        effectsExecuted: 0,
        missingEffects: [],
        warnings: [],
      };
    }

    if (this.contextLost || this.gl.isContextLost()) {
      const fphs = this.getProjectFphs(this.project.scene);
      return {
        frame: frameNumberFromTime(timeMs, fphs),
        timeMs,
        activeLayers: 0,
        drawCalls: 0,
        renderMs: 0,
        effectsExecuted: 0,
        missingEffects: [],
        warnings: [
          'WebGL2 GPU context was lost. Reload the page or close other heavy GPU tabs to restore rendering.',
        ],
      };
    }

    const project = this.project;
    const fphs = this.getProjectFphs(project.scene);
    const frame = frameNumberFromTime(timeMs, fphs);
    const missingSet = new Set<string>();
    const warnings: string[] = [];

    const stats: RenderStats = {
      frame,
      timeMs,
      activeLayers: 0,
      drawCalls: 0,
      renderMs: 0,
      effectsExecuted: 0,
      missingEffects: [],
      warnings,
    };

    const sceneW = Math.max(1, Math.min(this.maxTextureSize, Math.round(project.scene.width)));
    const sceneH = Math.max(1, Math.min(this.maxTextureSize, Math.round(project.scene.height)));
    const explicitW = options?.width !== undefined && Number.isFinite(options.width) && options.width > 0;
    const explicitH = options?.height !== undefined && Number.isFinite(options.height) && options.height > 0;
    // Pixels nobody can see cost the most: fit a default render to the on-screen size.
    const shown = this.viewportSize
      ? Math.min(1, this.viewportSize.width / sceneW, this.viewportSize.height / sceneH)
      : 1;
    // At ~100% (canvas border, rounding) render full size rather than resampling by a pixel or two.
    const fit = shown > 0.98 ? 1 : shown;
    const requestedW = explicitW ? options!.width! : Math.max(1, Math.ceil(sceneW * fit));
    const requestedH = explicitH ? options!.height! : Math.max(1, Math.ceil(sceneH * fit));
    const renderW = Math.max(1, Math.min(this.maxTextureSize, Math.round(requestedW)));
    const renderH = Math.max(1, Math.min(this.maxTextureSize, Math.round(requestedH)));
    if (this.canvas.width !== renderW || this.canvas.height !== renderH) {
      this.resize(renderW, renderH);
    }

    this.mediaManager.beginFrame();
    const sceneResult = this.renderSceneToFbo(
      project,
      timeMs,
      renderW,
      renderH,
      stats,
      missingSet,
      0,
    );
    this.mediaManager.endFrame();

    // Present composition FBO to default canvas framebuffer (cropping overdraw margins if active)
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (this.checkerboard && !options?.suppressCheckerboard) {
      gl.disable(gl.BLEND);
      this.quad.drawCheckerboard(this.canvas.width, this.canvas.height, 20);
      stats.drawCalls += 1;
    }

    applyNativeGlBlend(gl, 'normal');
    this.quad.drawFullscreenTexture(sceneResult.fbo.texture, 1.0, false, sceneResult.contentUv);
    stats.drawCalls += 1;

    this.fboPool.release(sceneResult.fbo);
    this.fboPool.endFrame();

    stats.missingEffects = Array.from(missingSet);
    const endPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    stats.renderMs = Math.max(0, endPerf - startPerf);
    return stats;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.audioEngine.dispose();
    this.mediaManager.dispose(this.gl);
    this.shapeRasterizer.dispose(this.gl);
    this.textRasterizer.dispose(this.gl);
    this.effectRunner.dispose();
    this.quad.dispose();
    this.fboPool.dispose();
    if (this.presentTexture) this.gl.deleteTexture(this.presentTexture);
    this.presentTexture = null;
    this.project = null;
  }

  // -------------------------------------------------------------------------
  // Internal Scene & Layer Pipeline
  // -------------------------------------------------------------------------

  private getProjectFphs(scene: AmSceneMeta): number {
    return scene.fphs > 0 ? scene.fphs : Math.max(1, Math.round((scene.fps || 60) * 100));
  }

  private isLayerHidden(layer: AmLayer): boolean {
    const override = this.visibilityOverrides.get(layer.id);
    if (override !== undefined) return override;
    return Boolean(layer.hidden);
  }

  private resolveLayerTime(
    layer: AmLayer,
    scene: AmSceneMeta,
    timeMs: number,
  ): { t: number; prevT: number; prevTimeMs: number; durationSec: number } {
    const fphs = this.getProjectFphs(scene);
    const frameDeltaMs = Math.max(1, Math.trunc(100000 / Math.max(1, fphs)));
    const prevTimeMs = timeMs - frameDeltaMs;
    const durationSec = Math.max(0.001, (layer.endTime - layer.startTime) / 1000);

    let t = layerFractionalTime(layer, timeMs);
    let prevT = layerFractionalTime(layer, prevTimeMs);

    // Apply `com.alightcreative.effects.timequant` (Posterize Time)
    const timeQuantFx = findActiveEffect(layer, 'com.alightcreative.effects.timequant');
    if (timeQuantFx) {
      const stepsProp = timeQuantFx.properties.fps ?? timeQuantFx.properties.steps;
      const stepsPerSec = stepsProp ? asNumber(evaluateProperty(stepsProp, t), 12) : 12;
      if (stepsPerSec > 0) {
        t = quantizeTime(t, durationSec, stepsPerSec);
        prevT = quantizeTime(prevT, durationSec, stepsPerSec);
      }
    }

    return { t, prevT, prevTimeMs, durationSec };
  }

  private evaluateTransformWithScripts(
    layer: AmLayer,
    project: AmProject,
    timeMs: number,
    tOverride?: number,
    computeVelocity = false,
  ): ScriptEvalAggregate {
    const { t, prevT, prevTimeMs, durationSec } = this.resolveLayerTime(
      layer,
      project.scene,
      timeMs,
    );
    const evalT = tOverride ?? t;
    let transform = evaluateTransform(layer.transform, evalT, project.scene);
    const shaderGroupsByIndex = new Map<number, number[]>();
    const shaderParamsByIndex = new Map<number, Record<string, AmPropertyValue>>();

    const needsMotionVelocity =
      computeVelocity &&
      layer.effects.some((fx) => !fx.hidden && fx.id.includes('motionblur'));
    const prevTransform = needsMotionVelocity
      ? this.evaluateTransformWithScripts(layer, project, prevTimeMs, prevT, false).transform
      : null;

    let velocity: Vec2 = { x: 0, y: 0 };
    let angularVelocity = 0;
    let scaleVelocity = 0;
    let refSpan = 0;
    if (prevTransform) {
      const bounds = computeLayerBoundsFromShapeProps(layer, evalT);
      refSpan = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top, 100);
    }

    const refreshVelocities = (): void => {
      if (!prevTransform) return;
      velocity = {
        x: transform.location.x - prevTransform.location.x,
        y: -(transform.location.y - prevTransform.location.y),
      };
      angularVelocity = transform.rotation - prevTransform.rotation;
      const curAvgScale = (Math.abs(transform.scale.x) + Math.abs(transform.scale.y)) * 0.5;
      const prevAvgScale =
        (Math.abs(prevTransform.scale.x) + Math.abs(prevTransform.scale.y)) * 0.5;
      scaleVelocity = (curAvgScale - prevAvgScale) * refSpan;
    };

    for (let fxIdx = 0; fxIdx < layer.effects.length; fxIdx++) {
      const fx = layer.effects[fxIdx]!;
      if (fx.hidden) continue;
      if (isRepeatEffectId(fx.id) || NATIVE_HANDLED_EFFECT_IDS.has(fx.id)) continue;

      const entry = this.catalog.getEffect(fx.id);
      if (!entry || !entry.hasScript) continue;
      const hasInlineScript = entry.scripts.some((s) => !s.external && s.source.trim().length > 0);
      if (!hasInlineScript) continue;

      refreshVelocities();
      const params = evaluateEffectParams(fx, evalT, durationSec, entry);
      const prevParams = evaluateEffectParams(fx, prevT, durationSec, entry);
      const scriptOut = this.jsSandbox.runEffectScript(entry, {
        scene: project.scene,
        layer,
        transform,
        timeMs,
        prevTimeMs,
        fractionalTime: evalT,
        prevFractionalTime: prevT,
        velocity,
        angularVelocity,
        scaleVelocity,
        params,
        prevParams,
      });

      transform = scriptOut.transform;
      if (scriptOut.shaderGroups !== undefined) {
        shaderGroupsByIndex.set(fxIdx, scriptOut.shaderGroups);
      }
      if (Object.keys(scriptOut.shaderParams).length > 0) {
        shaderParamsByIndex.set(fxIdx, scriptOut.shaderParams);
      }
    }

    refreshVelocities();
    return {
      transform,
      velocity,
      angularVelocity,
      scaleVelocity,
      shaderGroupsByIndex,
      shaderParamsByIndex,
    };
  }

  private resolveLayerLocalBounds(
    layer: AmLayer,
    t: number,
    durationSec: number,
  ): Rect {
    if (layer.tag === 'embedScene' && layer.nestedScene) {
      const hw = Math.max(1, layer.nestedScene.scene.width) * 0.5;
      const hh = Math.max(1, layer.nestedScene.scene.height) * 0.5;
      return { left: -hw, top: -hh, right: hw, bottom: hh };
    }
    if (layer.tag === 'drawing') {
      return computeDrawingBounds(layer);
    }
    if (layer.tag === 'text' && layer.text) {
      const wrapW = Math.max(24, layer.text.wrapWidth || 512);
      const fontPx = Math.max(12, (layer.text.fontSize || 18) * 3.0);
      const lines = Math.max(1, (layer.text.content || '').split(/\r?\n/).length);
      const h = Math.max(fontPx * 1.2, lines * fontPx * 1.2);
      return { left: -wrapW * 0.5, top: -h * 0.5, right: wrapW * 0.5, bottom: h * 0.5 };
    }
    if (isSimpleRectShape(layer) && !layer.path) {
      return computeLayerBoundsFromShapeProps(layer, t);
    }
    const contours = this.resolveShapeContours(layer, t, durationSec);
    if (contours && contours.length > 0) {
      return computeContoursBounds(contours);
    }
    return computeLayerBoundsFromShapeProps(layer, t);
  }

  private computeSceneOverdrawFactor(
    sortedGroups: RenderableGroup[],
    project: AmProject,
    timeMs: number,
  ): number {
    const sceneW = Math.max(1, project.scene.width);
    const sceneH = Math.max(1, project.scene.height);

    // Track whether any later layer copies composition background and runs further shaders
    // (e.g. a lower media layer with Tiles + an upper Copy Background + Wave Warp adjustment layer).
    const laterHasCopyBgWithShader: boolean[] = new Array(sortedGroups.length).fill(false);
    let seenCopyBgShader = false;
    for (let i = sortedGroups.length - 1; i >= 0; i--) {
      laterHasCopyBgWithShader[i] = seenCopyBgShader;
      const grpLayer = sortedGroups[i]!.layer;
      let sawCompReader = false;
      for (const fx of grpLayer.effects) {
        if (fx.hidden || isRepeatEffectId(fx.id) || NATIVE_HANDLED_EFFECT_IDS.has(fx.id)) continue;
        const entry = this.catalog.getEffect(fx.id);
        if (!entry?.hasShader) continue;
        if (entry.params.some((p) => p.kind === 'texture' && p.srcType === 'comp')) {
          sawCompReader = true;
        } else if (sawCompReader) {
          seenCopyBgShader = true;
          break;
        }
      }
    }

    let maxRequiredOverdraw = 0;

    for (let i = 0; i < sortedGroups.length; i++) {
      const layer = sortedGroups[i]!.layer;
      let layerMaxOverdraw = 0;
      let sawOverdrawEffect = false;
      let hasShaderAfterOverdraw = false;

      for (const fx of layer.effects) {
        if (fx.hidden || isRepeatEffectId(fx.id) || NATIVE_HANDLED_EFFECT_IDS.has(fx.id)) continue;
        const entry = this.catalog.getEffect(fx.id);
        if (!entry?.hasShader) continue;
        const cfg = getEffectOverdrawConfig(entry);
        if (sawOverdrawEffect) {
          hasShaderAfterOverdraw = true;
        }
        if (cfg.enabled) {
          sawOverdrawEffect = true;
          if (cfg.maxOverdraw > layerMaxOverdraw) {
            layerMaxOverdraw = cfg.maxOverdraw;
          }
        }
      }

      if (!sawOverdrawEffect || layerMaxOverdraw <= 0) continue;

      // Edge decorations or shader blend modes also run after the layer's effect stack
      if (
        !hasShaderAfterOverdraw &&
        (layer.edgeDecorations.some((d) => d.enabled) ||
          Boolean(layer.blending && this.catalog.getBlendEffectId(layer.blending)) ||
          laterHasCopyBgWithShader[i])
      ) {
        hasShaderAfterOverdraw = true;
      }

      const { t, durationSec } = this.resolveLayerTime(layer, project.scene, timeMs);
      const scriptAgg = this.evaluateTransformWithScripts(layer, project, timeMs, t, false);
      const parented = applyLayerParenting(layer, project, timeMs, (l, tMs) => {
        if (l.id === layer.id && tMs === timeMs) return scriptAgg.transform;
        return this.evaluateTransformWithScripts(l, project, tMs).transform;
      });
      const baked = bakeCamera(parented, layer, project, timeMs);
      if (baked.hidden) continue;

      const localBounds = this.resolveLayerLocalBounds(layer, t, durationSec);
      const worldBounds = transformRectByMatrix(localBounds, transformToMatrix(baked.transform));
      const geomOverhang = computeBoundsOverhangFraction(worldBounds, sceneW, sceneH);
      // When downstream shader passes follow an overdraw effect (e.g. Copy Background -> Tiles -> Wave Warp
      // or Tiles -> RGB Split), reserve enough overdraw margin so downstream UV offsets sample real tiled pixels.
      const downstreamFloor = hasShaderAfterOverdraw ? Math.min(layerMaxOverdraw, 0.35) : 0;
      const layerOverdraw = Math.min(layerMaxOverdraw, Math.max(geomOverhang, downstreamFloor));

      if (layerOverdraw > maxRequiredOverdraw) {
        maxRequiredOverdraw = layerOverdraw;
      }
    }

    return maxRequiredOverdraw;
  }

  private renderSceneToFbo(
    project: AmProject,
    timeMs: number,
    compW: number,
    compH: number,
    stats: RenderStats,
    missingSet: Set<string>,
    depth: number,
  ): RenderSceneResult {
    const gl = this.gl;

    // 1. Group consecutive clipping-mask children onto their preceding parent
    const groups: RenderableGroup[] = [];
    for (const layer of project.layers) {
      if (!isRenderableLayerTag(layer.tag)) continue;
      if (this.isLayerHidden(layer)) continue;
      if (!isLayerActiveAtTime(layer.startTime, layer.endTime, timeMs)) continue;

      if (layer.clippingMask && groups.length > 0) {
        groups[groups.length - 1]!.clippingChildren.push(layer);
        continue;
      }

      const parented = applyLayerParenting(layer, project, timeMs, (l, tMs) => {
        return this.evaluateTransformWithScripts(l, project, tMs).transform;
      });
      groups.push({
        layer,
        clippingChildren: [],
        z: parented.location.z,
      });
    }

    // 2. Stable Z-sort ascending by -z (farthest first), pinning trailing mask/exclude last
    const sorted = sortLayersByZ(groups);
    stats.activeLayers += sorted.length;

    // 3. Allocate composition FBO with Alight Motion overdraw margins when needed
    const overdrawFactor = this.computeSceneOverdrawFactor(sorted, project, timeMs);
    const { fboW, fboH, viewport: overdrawViewport } = createOverdrawViewport(
      project.scene.width,
      project.scene.height,
      compW,
      compH,
      overdrawFactor,
      this.maxTextureSize,
    );
    const compFbo = this.fboPool.acquire(fboW, fboH);

    // 4. Scene background + optional active camera fog atop blend
    let bg = project.scene.bgcolorRgba ?? parseAmColor(project.scene.bgcolor);
    const activeCam = getActiveCameraAtTime(project, timeMs);
    if (activeCam?.camera?.fogEnabled) {
      const camT = layerFractionalTime(activeCam, timeMs);
      const fogColor = evaluateKeyable(activeCam.camera.fogColor, camT);
      bg = colorAtop(fogColor, bg);
    }
    clearFbo(gl, compFbo, bg.r * bg.a, bg.g * bg.a, bg.b * bg.a, bg.a);

    // 5. Render each layer group onto compFbo
    for (const group of sorted) {
      this.renderLayerGroup(
        group,
        project,
        timeMs,
        compFbo,
        overdrawViewport,
        stats,
        missingSet,
        depth,
      );
    }

    return { fbo: compFbo, contentUv: overdrawViewport.contentUv };
  }

  private renderLayerGroup(
    group: RenderableGroup,
    project: AmProject,
    timeMs: number,
    compFbo: IFboTarget,
    overdrawViewport: OverdrawViewport,
    stats: RenderStats,
    missingSet: Set<string>,
    depth: number,
  ): void {
    const gl = this.gl;
    const { layer, clippingChildren } = group;
    const { t, durationSec } = this.resolveLayerTime(layer, project.scene, timeMs);

    // Evaluate pre-repeat scripts + transform (including per-frame velocity for motion blur)
    const scriptAgg = this.evaluateTransformWithScripts(layer, project, timeMs, t, true);

    // Apply parenting (evaluating parent scripts recursively)
    const parentedTransform = applyLayerParenting(
      layer,
      project,
      timeMs,
      (l, tMs) => {
        if (l.id === layer.id && tMs === timeMs) {
          return scriptAgg.transform;
        }
        return this.evaluateTransformWithScripts(l, project, tMs).transform;
      },
    );

    // Apply 2.5D camera baking
    const baked = bakeCamera(parentedTransform, layer, project, timeMs);
    if (baked.hidden) return;

    const baseFillColor = layer.fillColor
      ? evaluateKeyable(layer.fillColor, t)
      : SOLID_WHITE;

    // Expand native repeat effects (including repeat.scatter)
    const repeatCopies = expandRepeatEffects(
      layer,
      baked.transform,
      baseFillColor,
      timeMs,
      (prop, evalT) => evaluateProperty(prop, evalT, { durationSec }),
      { fphs: this.getProjectFphs(project.scene) },
    );

    // Build shader pass pipeline: layer effects + edge decorations + camera synthetic effects
    const shaderPipeline: ShaderPassItem[] = [];
    for (let fxIdx = 0; fxIdx < layer.effects.length; fxIdx++) {
      const fx = layer.effects[fxIdx]!;
      if (fx.hidden) continue;
      if (isRepeatEffectId(fx.id) || NATIVE_HANDLED_EFFECT_IDS.has(fx.id)) continue;

      const entry = this.catalog.getEffect(fx.id);
      if (!entry) {
        missingSet.add(fx.id);
        continue;
      }
      if (!entry.hasShader) continue;

      const params = evaluateEffectParams(fx, t, durationSec, entry);
      shaderPipeline.push({
        id: fx.id,
        params,
        shaderGroups: scriptAgg.shaderGroupsByIndex.get(fxIdx),
        shaderParamsOverride: scriptAgg.shaderParamsByIndex.get(fxIdx),
      });
    }

    // Evaluate edge decorations
    const evalEdgeDecs: EvaluatedEdgeDecoration[] = layer.edgeDecorations
      .filter((d) => d.enabled)
      .map((d) => ({
        kind: d.kind,
        enabled: d.enabled,
        direction: d.direction,
        size: evaluateKeyable(d.size, t),
        color: evaluateKeyable(d.color, t),
        alpha: evaluateKeyable(d.alpha, t),
        offset: evaluateKeyable(d.offset, t),
      }));

    const centeredShapeBorder =
      layer.tag === 'shape'
        ? evalEdgeDecs.find((d) => d.kind === 'border' && d.direction === 'centered')
        : undefined;

    const edgeEffects = edgeDecorationsToSyntheticEffects(evalEdgeDecs, {
      skipCenteredBorder: layer.tag === 'shape',
    });
    for (const syn of edgeEffects) {
      if (this.catalog.getEffect(syn.id)) {
        shaderPipeline.push({ id: syn.id, params: syn.params });
      }
    }

    // Camera synthetic effects (DoF gaussianblur, motionblur4, fog solidcolor)
    for (const syn of baked.syntheticEffects) {
      if (this.catalog.getEffect(syn.id)) {
        shaderPipeline.push({ id: syn.id, params: syn.params });
      }
    }

    const blending: AmBlendingMode = layer.blending ?? 'normal';
    const blendEffectId = this.catalog.getBlendEffectId(blending);
    const isShaderBlend = Boolean(blendEffectId && this.catalog.getEffect(blendEffectId));
    const hasShaders = shaderPipeline.length > 0;

    const needsLayerFbo =
      hasShaders ||
      isShaderBlend ||
      clippingChildren.length > 0 ||
      Boolean(centeredShapeBorder) ||
      blending === 'mask' ||
      blending === 'exclude' ||
      blending === 'clipping-mask';

    const layerOpacity = Math.max(0, Math.min(1, baked.transform.opacity));
    if (layerOpacity <= 0 && blending !== 'mask' && blending !== 'exclude') {
      return;
    }

    if (!needsLayerFbo) {
      // Fast path: composite directly into compFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, compFbo.fbo);
      gl.viewport(0, 0, compFbo.width, compFbo.height);
      applyNativeGlBlend(gl, blending);

      for (const copy of repeatCopies) {
        const copyTimeMs = timeMs + copy.timeOffsetMs;
        this.renderLayerLeaf(
          layer,
          project,
          copy.transform,
          copy.fillColor ?? baseFillColor,
          copyTimeMs,
          compFbo,
          overdrawViewport,
          Math.max(0, Math.min(1, copy.transform.opacity)),
          stats,
          missingSet,
          depth,
        );
      }
      return;
    }

    // Offscreen layer FBO path (matches AM's nested beginLayer/endLayer semantics)
    let layerFbo = this.fboPool.acquire(compFbo.width, compFbo.height);
    clearFbo(gl, layerFbo, 0, 0, 0, 0);

    // Draw all repeat copies into layerFbo at full opacity if shaders/shader-blend present
    const factorOutOpacity = hasShaders || isShaderBlend;
    applyNativeGlBlend(gl, 'normal');
    let renderedBounds: Rect | null = null;
    for (const copy of repeatCopies) {
      const copyTimeMs = timeMs + copy.timeOffsetMs;
      const copyOpacity = factorOutOpacity
        ? layerOpacity > 1e-6
          ? Math.max(0, Math.min(1, copy.transform.opacity / layerOpacity))
          : 1.0
        : Math.max(0, Math.min(1, copy.transform.opacity));

      const copyBounds = this.renderLayerLeaf(
        layer,
        project,
        copy.transform,
        copy.fillColor ?? baseFillColor,
        copyTimeMs,
        layerFbo,
        overdrawViewport,
        copyOpacity,
        stats,
        missingSet,
        depth,
      );
      if (!renderedBounds && copyBounds) {
        renderedBounds = copyBounds;
      }
    }

    const layerBounds = renderedBounds ?? this.resolveLayerLocalBounds(layer, t, durationSec);

    // Run shader effect stack sequentially
    const transMatrix = transformToMatrix(baked.transform);
    for (const fxItem of shaderPipeline) {
      const nextFbo = this.effectRunner.runEffect({
        effectId: fxItem.id,
        params: fxItem.params,
        source: layerFbo,
        backingStore: compFbo,
        scene: project.scene,
        layer,
        layerBounds,
        overdraw: overdrawViewport,
        transform: baked.transform,
        transMatrix,
        timeMs,
        velocity: scriptAgg.velocity,
        angularVelocity: scriptAgg.angularVelocity,
        scaleVelocity: scriptAgg.scaleVelocity,
        activeShaderGroups: fxItem.shaderGroups,
        shaderParamsOverride: fxItem.shaderParamsOverride,
        warnings: stats.warnings,
      });
      if (nextFbo) {
        stats.effectsExecuted += 1;
        stats.drawCalls += 1;
        if (nextFbo !== layerFbo) {
          this.fboPool.release(layerFbo);
          layerFbo = nextFbo;
        }
      }
    }

    // Post-shader centered outline on Shape (renderOutline)
    if (centeredShapeBorder) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, layerFbo.fbo);
      gl.viewport(0, 0, layerFbo.width, layerFbo.height);
      applyNativeGlBlend(gl, 'normal');
      this.renderShapeCenteredOutline(
        layer,
        project,
        baked.transform,
        t,
        centeredShapeBorder,
        layerFbo,
        overdrawViewport,
        stats,
      );
    }

    // Render attached clipping-mask children into layerFbo using GL_DST_ALPHA
    for (const child of clippingChildren) {
      const childT = layerFractionalTime(child, timeMs);
      const childAgg = this.evaluateTransformWithScripts(child, project, timeMs, childT);
      const childParented = applyLayerParenting(child, project, timeMs, (l, tMs) => {
        if (l.id === child.id && tMs === timeMs) return childAgg.transform;
        return this.evaluateTransformWithScripts(l, project, tMs).transform;
      });
      const childBaked = bakeCamera(childParented, child, project, timeMs);
      if (childBaked.hidden) continue;

      const childFill = child.fillColor
        ? evaluateKeyable(child.fillColor, childT)
        : SOLID_WHITE;

      gl.bindFramebuffer(gl.FRAMEBUFFER, layerFbo.fbo);
      gl.viewport(0, 0, layerFbo.width, layerFbo.height);
      applyNativeGlBlend(gl, 'clipping-mask');
      this.renderLayerLeaf(
        child,
        project,
        childBaked.transform,
        childFill,
        timeMs,
        layerFbo,
        overdrawViewport,
        Math.max(0, Math.min(1, childBaked.transform.opacity)),
        stats,
        missingSet,
        depth,
      );
      stats.activeLayers += 1;
    }

    // Final composite of layerFbo onto compFbo
    const compositeOpacity = factorOutOpacity ? layerOpacity : 1.0;
    if (isShaderBlend && blendEffectId) {
      const blendedFbo = this.effectRunner.runEffect({
        effectId: blendEffectId,
        params: {},
        source: layerFbo,
        backingStore: compFbo,
        scene: project.scene,
        layer,
        layerBounds,
        overdraw: overdrawViewport,
        transform: baked.transform,
        transMatrix,
        timeMs,
        warnings: stats.warnings,
      });
      if (blendedFbo) {
        stats.effectsExecuted += 1;
        gl.bindFramebuffer(gl.FRAMEBUFFER, compFbo.fbo);
        gl.viewport(0, 0, compFbo.width, compFbo.height);
        applyNativeGlBlend(gl, 'normal');
        this.quad.drawFullscreenTexture(blendedFbo.texture, compositeOpacity, false);
        stats.drawCalls += 1;
        if (blendedFbo !== layerFbo) {
          this.fboPool.release(blendedFbo);
        }
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, compFbo.fbo);
        gl.viewport(0, 0, compFbo.width, compFbo.height);
        applyNativeGlBlend(gl, 'normal');
        this.quad.drawFullscreenTexture(layerFbo.texture, compositeOpacity, false);
        stats.drawCalls += 1;
      }
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, compFbo.fbo);
      gl.viewport(0, 0, compFbo.width, compFbo.height);
      applyNativeGlBlend(gl, blending);
      this.quad.drawFullscreenTexture(layerFbo.texture, compositeOpacity, false);
      stats.drawCalls += 1;
    }

    this.fboPool.release(layerFbo);
  }

  private resolveShapeContours(
    layer: AmLayer,
    t: number,
    durationSec: number,
  ): AmEvaluatedContour[] | null {
    if (layer.path && layer.path.contours.length > 0) {
      return evaluatePathContours(layer.path.contours, t);
    }

    const shapeId = layer.shapeType ?? '.rect';
    const shapeEntry = this.catalog.getShape(shapeId);
    const evalParams: Record<string, AmPropertyValue> = {};

    if (shapeEntry) {
      for (const def of shapeEntry.params) {
        const defVal = parseDefaultCatalogParamValue(def.default ?? def.value, def.kind);
        if (defVal !== undefined) evalParams[def.id] = defVal;
      }
    }
    for (const [k, prop] of Object.entries(layer.shapeProperties)) {
      const def = shapeEntry?.params.find((p) => p.id === k);
      const accum = def?.type === 'hz' ? 'hz' : def?.type === 'rpm' ? 'rpm' : undefined;
      evalParams[k] = evaluateProperty(prop, t, { accumMode: accum, durationSec });
    }

    if (shapeEntry) {
      const live = this.jsSandbox.evaluateLiveShape(shapeEntry, evalParams);
      if (live && live.contours.length > 0) {
        return live.contours;
      }
    }

    return buildBuiltinShapeContours(shapeId, evalParams);
  }

  private renderShapeCenteredOutline(
    layer: AmLayer,
    project: AmProject,
    transform: AmEvaluatedTransform,
    t: number,
    border: EvaluatedEdgeDecoration,
    _targetFbo: IFboTarget,
    overdrawViewport: OverdrawViewport,
    stats: RenderStats,
  ): void {
    const durationSec = Math.max(0.001, (layer.endTime - layer.startTime) / 1000);
    const contours = this.resolveShapeContours(layer, t, durationSec);
    if (!contours || contours.length === 0) return;

    const logicalW = Math.max(1, Math.round(project.scene.width));
    const logicalH = Math.max(1, Math.round(project.scene.height));
    const renderScale = Math.max(
      overdrawViewport.viewWidth / logicalW,
      overdrawViewport.viewHeight / logicalH,
    );
    const layerScale = Math.max(Math.abs(transform.scale.x), Math.abs(transform.scale.y));
    const resScale = Math.min(4, Math.max(1, layerScale * renderScale));

    const centeredBorder: CenteredBorderOptions = {
      color: border.color,
      size: compPxToLayerUnits(border.size, transform.scale),
      alpha: border.alpha,
    };

    const tex = this.shapeRasterizer.rasterizeToTexture(
      {
        contours,
        fillType: 'none',
        centeredBorder,
        opacity: 1,
        resolutionScale: resScale,
        maxTextureSize: this.maxTextureSize,
      },
      this.gl,
    );
    if (!tex) return;

    const mat = transformToMatrix(transform);
    this.quad.drawTexture(
      tex.texture,
      tex.bounds,
      mat,
      overdrawViewport.width,
      overdrawViewport.height,
      1.0,
      'stretch',
      tex.pixelWidth / Math.max(1, tex.pixelHeight),
      undefined,
      false,
      { x: overdrawViewport.left, y: overdrawViewport.top },
    );
    stats.drawCalls += 1;
  }

  private renderLayerLeaf(
    layer: AmLayer,
    project: AmProject,
    transform: AmEvaluatedTransform,
    fillColor: SolidColor,
    timeMs: number,
    targetFbo: IFboTarget,
    overdrawViewport: OverdrawViewport,
    opacity: number,
    stats: RenderStats,
    missingSet: Set<string>,
    depth: number,
  ): Rect | null {
    if (opacity <= 0) return null;
    const gl = this.gl;
    const t = layerFractionalTime(layer, timeMs);
    const durationSec = Math.max(0.001, (layer.endTime - layer.startTime) / 1000);
    const matrix: Matrix3x3 = transformToMatrix(transform);
    const logicalW = Math.max(1, Math.round(project.scene.width));
    const logicalH = Math.max(1, Math.round(project.scene.height));
    const vpW = overdrawViewport.width;
    const vpH = overdrawViewport.height;
    const vpOrigin: Vec2 = { x: overdrawViewport.left, y: overdrawViewport.top };
    const renderScale = Math.max(
      overdrawViewport.viewWidth / logicalW,
      overdrawViewport.viewHeight / logicalH,
    );
    const layerScale = Math.max(Math.abs(transform.scale.x), Math.abs(transform.scale.y));

    // 1. Nested <embedScene> precompose
    if (layer.tag === 'embedScene' && layer.nestedScene) {
      if (depth >= MAX_NESTED_DEPTH) return null;
      const hostFphs = this.getProjectFphs(project.scene);
      const retimed = retimeNestedScene(layer, timeMs, hostFphs);
      if (!retimed.visible) return null;

      const nestedLogicalW = Math.max(1, Math.round(layer.nestedScene.scene.width));
      const nestedLogicalH = Math.max(1, Math.round(layer.nestedScene.scene.height));
      const isDynamicRes = layer.nestedScene.scene.precompose !== 'fixedResolution';
      const zoomFactor = isDynamicRes ? Math.max(1, layerScale) : 1;
      const nestedPixelScale = Math.min(4, Math.max(1, renderScale * zoomFactor));
      const nestedW = Math.max(
        1,
        Math.min(this.maxTextureSize, Math.round(nestedLogicalW * nestedPixelScale)),
      );
      const nestedH = Math.max(
        1,
        Math.min(this.maxTextureSize, Math.round(nestedLogicalH * nestedPixelScale)),
      );
      const nestedResult = this.renderSceneToFbo(
        layer.nestedScene,
        retimed.timeMs,
        nestedW,
        nestedH,
        stats,
        missingSet,
        depth + 1,
      );

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
      gl.viewport(0, 0, targetFbo.width, targetFbo.height);
      const bounds: Rect = {
        left: -nestedLogicalW / 2,
        top: -nestedLogicalH / 2,
        right: nestedLogicalW / 2,
        bottom: nestedLogicalH / 2,
      };
      const tint = layer.fillType === 'color' ? fillColor : undefined;
      // FBO textures have scene-top at v=1 -> flipY=true maps v=1 to bounds.top
      this.quad.drawTexture(
        nestedResult.fbo.texture,
        bounds,
        matrix,
        vpW,
        vpH,
        opacity,
        'stretch',
        nestedW / nestedH,
        tint,
        true,
        vpOrigin,
        nestedResult.contentUv,
      );
      stats.drawCalls += 1;
      this.fboPool.release(nestedResult.fbo);
      return bounds;
    }

    // 2. <text>
    if (layer.tag === 'text' && layer.text) {
      const spacingFx = findActiveEffect(layer, 'com.alightcreative.effects.textspacing');
      const letterSpacing = spacingFx?.properties.letterspacing
        ? asNumber(evaluateProperty(spacingFx.properties.letterspacing, t), 0)
        : 0;
      const lineSpacing = spacingFx?.properties.linespacing
        ? asNumber(evaluateProperty(spacingFx.properties.linespacing, t), 1)
        : 1;

      const textTransform = this.extractTextTransform(layer, t);
      const strokeColorFx = findActiveEffect(
        layer,
        'com.alightcreative.effects.drawing.strokecolor',
      );
      const strokeColor = strokeColorFx?.properties.color
        ? asColor(evaluateProperty(strokeColorFx.properties.color, t), SOLID_WHITE)
        : layer.stroke
          ? evaluateKeyable(layer.stroke.color, t)
          : undefined;
      const strokeWidth = layer.stroke ? evaluateKeyable(layer.stroke.size, t) : undefined;

      const resScale = Math.min(4, Math.max(1, layerScale * renderScale));

      const isStaticText =
        !textTransform &&
        (!layer.fillColor || !layer.fillColor.keyed) &&
        (!spacingFx || spacingFx.propertyList.every((p) => !p.keyed)) &&
        (!layer.stroke || (!layer.stroke.size.keyed && !layer.stroke.color.keyed));

      const cacheKey = isStaticText
        ? `txt:${layer.id}:${layer.text.content}:${layer.text.font}:${layer.text.fontSize}:${Math.round(resScale * 10)}`
        : undefined;

      const tex = this.textRasterizer.rasterizeToTexture(
        {
          text: layer.text,
          fillType: layer.fillType ?? 'color',
          fillColor,
          fillGradient: layer.fillGradient,
          stroke: layer.stroke,
          strokeColor,
          strokeWidth,
          letterSpacing,
          lineSpacing,
          textTransform,
          opacity: 1,
          resolutionScale: resScale,
          maxTextureSize: this.maxTextureSize,
          cacheKey,
        },
        gl,
      );
      if (!tex) return null;

      this.quad.drawTexture(
        tex.texture,
        tex.bounds,
        matrix,
        vpW,
        vpH,
        opacity,
        'stretch',
        tex.pixelWidth / Math.max(1, tex.pixelHeight),
        undefined,
        false,
        vpOrigin,
      );
      stats.drawCalls += 1;
      return tex.bounds;
    }

    // 3. <drawing>
    if (layer.tag === 'drawing' && layer.drawingStrokes && layer.drawingStrokes.length > 0) {
      const progressFx = findActiveEffect(layer, 'com.alightcreative.effects.drawing.progress');
      const progressStart = progressFx?.properties.start
        ? asNumber(evaluateProperty(progressFx.properties.start, t), 0) / 100
        : 0;
      const progressEnd = progressFx?.properties.end
        ? asNumber(evaluateProperty(progressFx.properties.end, t), 100) / 100
        : 1;
      const strokeColorFx = findActiveEffect(
        layer,
        'com.alightcreative.effects.drawing.strokecolor',
      );
      const strokeColorOverride = strokeColorFx?.properties.color
        ? asColor(evaluateProperty(strokeColorFx.properties.color, t), SOLID_WHITE)
        : undefined;

      const taperFx = findActiveEffect(layer, 'com.alightcreative.effects.drawing.stroketaper');
      const taper: DrawingTaperOptions | undefined = taperFx
        ? {
            start: asNumber(
              taperFx.properties.start ? evaluateProperty(taperFx.properties.start, t) : undefined,
              0,
            ),
            end: asNumber(
              taperFx.properties.end ? evaluateProperty(taperFx.properties.end, t) : undefined,
              0,
            ),
            squeeze: asNumber(
              taperFx.properties.squeeze
                ? evaluateProperty(taperFx.properties.squeeze, t)
                : undefined,
              0,
            ),
          }
        : undefined;

      const drawingScale = Math.min(4, Math.max(1, layerScale * renderScale));
      const tex = this.shapeRasterizer.rasterizeDrawingToTexture(
        layer.drawingStrokes,
        progressStart,
        progressEnd,
        strokeColorOverride,
        gl,
        undefined,
        taper,
        drawingScale,
      );
      if (!tex) return null;

      this.quad.drawTexture(
        tex.texture,
        tex.bounds,
        matrix,
        vpW,
        vpH,
        opacity,
        'stretch',
        tex.pixelWidth / Math.max(1, tex.pixelHeight),
        undefined,
        false,
        vpOrigin,
      );
      stats.drawCalls += 1;
      return tex.bounds;
    }

    // 4. <shape> / <image> / <video>
    const mediaUri = layer.fillVideo ?? layer.fillImage ?? layer.src;
    const isMediaFill =
      (layer.fillType === 'media' || layer.tag === 'image' || layer.tag === 'video') &&
      Boolean(mediaUri);

    if (isMediaFill && mediaUri) {
      const speed = layer.speed ?? 1;
      const inTime = layer.inTime ?? 0;
      const videoTimeMs = Math.max(0, (timeMs - layer.startTime) * speed + inTime);
      const mediaTex = this.mediaManager.getTextureForUri(gl, mediaUri, videoTimeMs, speed);
      if (!mediaTex) return null;

      const cropMode = layer.mediaFillMode ?? 'fill';
      const texAspect = mediaTex.width / Math.max(1, mediaTex.height);

      if (isSimpleRectShape(layer) && !layer.path && !layer.stroke?.enabled) {
        const bounds = computeLayerBoundsFromShapeProps(layer, t);
        this.quad.drawTexture(
          mediaTex.texture,
          bounds,
          matrix,
          vpW,
          vpH,
          opacity,
          cropMode,
          texAspect,
          undefined,
          false,
          vpOrigin,
        );
        stats.drawCalls += 1;
        return bounds;
      }

      // Non-rectangular shape with MEDIA fill: mask via offscreen FBO + DST_ALPHA
      const contours = this.resolveShapeContours(layer, t, durationSec);
      const bounds =
        contours && contours.length > 0
          ? computeContoursBounds(contours)
          : computeLayerBoundsFromShapeProps(layer, t);

      if (contours && contours.length > 0) {
        const maskResScale = Math.min(4, Math.max(1, layerScale * renderScale));
        const maskTex = this.shapeRasterizer.rasterizeToTexture(
          {
            contours,
            maskOnly: true,
            opacity: 1,
            resolutionScale: maskResScale,
            maxTextureSize: this.maxTextureSize,
          },
          gl,
        );
        if (maskTex) {
          const clipFbo = this.fboPool.acquire(targetFbo.width, targetFbo.height);
          clearFbo(gl, clipFbo, 0, 0, 0, 0);
          applyNativeGlBlend(gl, 'normal');
          this.quad.drawTexture(
            maskTex.texture,
            maskTex.bounds,
            matrix,
            vpW,
            vpH,
            1.0,
            'stretch',
            maskTex.pixelWidth / Math.max(1, maskTex.pixelHeight),
            undefined,
            false,
            vpOrigin,
          );
          gl.blendFunc(gl.DST_ALPHA, gl.ZERO);
          this.quad.drawTexture(
            mediaTex.texture,
            bounds,
            matrix,
            vpW,
            vpH,
            1.0,
            cropMode,
            texAspect,
            undefined,
            false,
            vpOrigin,
          );

          gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
          gl.viewport(0, 0, targetFbo.width, targetFbo.height);
          applyNativeGlBlend(gl, 'normal');
          this.quad.drawFullscreenTexture(clipFbo.texture, opacity, false);
          stats.drawCalls += 3;
          this.fboPool.release(clipFbo);
          return bounds;
        }
      }

      this.quad.drawTexture(
        mediaTex.texture,
        bounds,
        matrix,
        vpW,
        vpH,
        opacity,
        cropMode,
        texAspect,
        undefined,
        false,
        vpOrigin,
      );
      stats.drawCalls += 1;
      return bounds;
    }

    // Vector / solid / gradient / stroke <shape>
    const contours = this.resolveShapeContours(layer, t, durationSec);
    if (!contours || contours.length === 0) return null;
    const contourBounds = computeContoursBounds(contours);

    const progressFx = findActiveEffect(layer, 'com.alightcreative.effects.drawing.progress');
    const progressStart = progressFx?.properties.start
      ? asNumber(evaluateProperty(progressFx.properties.start, t), 0) / 100
      : 0;
    const progressEnd = progressFx?.properties.end
      ? asNumber(evaluateProperty(progressFx.properties.end, t), 100) / 100
      : 1;

    const strokeColorFx = findActiveEffect(
      layer,
      'com.alightcreative.effects.drawing.strokecolor',
    );
    const strokeColor = strokeColorFx?.properties.color
      ? asColor(evaluateProperty(strokeColorFx.properties.color, t), SOLID_WHITE)
      : layer.stroke
        ? evaluateKeyable(layer.stroke.color, t)
        : undefined;
    const strokeWidth = layer.stroke
      ? compPxToLayerUnits(evaluateKeyable(layer.stroke.size, t), transform.scale)
      : undefined;

    // Fast GPU gradient quad for plain `.rect` without stroke/progress
    if (
      layer.fillType === 'gradient' &&
      layer.fillGradient &&
      isSimpleRectShape(layer) &&
      !layer.path &&
      !layer.stroke?.enabled &&
      progressStart <= 1e-5 &&
      progressEnd >= 0.99999
    ) {
      const bounds = computeLayerBoundsFromShapeProps(layer, t);
      this.quad.drawGradient(
        layer.fillGradient,
        bounds,
        matrix,
        vpW,
        vpH,
        opacity,
        vpOrigin,
      );
      stats.drawCalls += 1;
      return bounds;
    }

    const resScale = Math.min(4, Math.max(1, layerScale * renderScale));
    const isStaticShape =
      !progressFx &&
      !strokeColorFx &&
      (!layer.fillColor || !layer.fillColor.keyed) &&
      (!layer.stroke || (!layer.stroke.size.keyed && !layer.stroke.color.keyed)) &&
      Object.values(layer.shapeProperties).every((p) => !p.keyed) &&
      (!layer.path ||
        layer.path.contours.every((c) =>
          c.knots.every(
            (k) =>
              !k.p.keyed &&
              (!k.curveIn || !k.curveIn.keyed) &&
              (!k.curveOut || !k.curveOut.keyed),
          ),
        ));

    const cacheKey = isStaticShape
      ? `shp:${layer.id}:${layer.fillType ?? 'color'}:${Math.round(resScale * 10)}:${layer.stroke?.enabled && strokeWidth ? strokeWidth.toFixed(3) : ''}`
      : undefined;

    const tex = this.shapeRasterizer.rasterizeToTexture(
      {
        contours,
        fillType: layer.fillType ?? 'color',
        fillColor,
        fillGradient: layer.fillGradient,
        stroke: layer.stroke,
        strokeColor,
        strokeWidth,
        opacity: 1,
        progressStart,
        progressEnd,
        resolutionScale: resScale,
        maxTextureSize: this.maxTextureSize,
        cacheKey,
      },
      gl,
    );
    if (!tex) return null;

    this.quad.drawTexture(
      tex.texture,
      tex.bounds,
      matrix,
      vpW,
      vpH,
      opacity,
      'stretch',
      tex.pixelWidth / Math.max(1, tex.pixelHeight),
      undefined,
      false,
      vpOrigin,
    );
    stats.drawCalls += 1;
    return contourBounds;
  }

  private extractTextTransform(layer: AmLayer, t: number): TextTransformParams | null {
    const fx = findActiveEffect(layer, 'com.alightcreative.effects.texttransform');
    if (!fx) return null;
    const get = (name: string) =>
      fx.properties[name] ? evaluateProperty(fx.properties[name]!, t) : undefined;

    return {
      start: asNumber(get('start'), 0),
      end: asNumber(get('end'), 1),
      phase: asNumber(get('phase'), 0),
      component: Math.round(asNumber(get('component'), 1)),
      anchor: Math.round(asNumber(get('anchor'), 0)),
      offset: asVec2(get('offset'), { x: 0, y: 0 }),
      angle: asNumber(get('angle'), 0),
      scale: asNumber(get('scale'), 0),
      stretch: asNumber(get('stretch'), 0),
      alpha: asNumber(get('alpha'), 0),
      useFillColor: asBool(get('useFillColor'), false),
      fillColor: asColor(get('fillColor'), SOLID_BLACK),
      easeIn: asNumber(get('easeIn'), 0),
      easeOut: asNumber(get('easeOut'), 0),
      overlap: asNumber(get('overlap'), 0),
      shape: Math.round(asNumber(get('shape'), 0)),
      randomOrder: asBool(get('randomOrder'), false),
      seed: asNumber(get('seed'), 0),
    };
  }
}

export function createSceneRenderer(
  canvas: HTMLCanvasElement,
  options?: AmSceneRendererOptions,
): AmSceneRenderer {
  return new WebGL2SceneRenderer(canvas, options);
}

/** Backwards-compatible factory alias */
export const createRenderer = createSceneRenderer;
