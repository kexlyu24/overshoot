import type {
  AmBlendingMode,
  AmEvaluatedContour,
  AmEvaluatedTransform,
  AmGradientValue,
  AmLayer,
  AmPropertyValue,
  AmSceneMeta,
  AmTextureCropMode,
  Matrix3x3,
  Rect,
  SolidColor,
  Vec2,
} from '@web-motion/am-core';
import type {
  EffectCatalog,
  EffectCatalogEntry,
  ShapeCatalogEntry,
} from './types.js';

export interface IFboTarget {
  readonly fbo: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

export interface IFboPool {
  acquire(width: number, height: number): IFboTarget;
  release(target: IFboTarget): void;
  clearUnused(): void;
  dispose(): void;
}

export interface OverdrawViewport {
  /** Logical scene X/Y origin of the FBO (negative when overdraw > 0). */
  readonly left: number;
  readonly top: number;
  /** Logical scene width/height covered by the FBO (`sceneW * (1 + 2 * marginX)`). */
  readonly width: number;
  readonly height: number;
  /** Non-overdraw target render dimensions (for `acPreviewSize`, matching AM `OT2.java`). */
  readonly viewWidth: number;
  readonly viewHeight: number;
  /** Effective fractional overdraw margin on each side: `(fboW - viewW) / (2 * viewW)`. */
  readonly marginX: number;
  readonly marginY: number;
  /** UV sub-rectangle inside the FBO corresponding to the visible `[0..1]` composition frame. */
  readonly contentUv: Rect;
}

export interface IQuadRenderer {
  drawTexture(
    texture: WebGLTexture,
    bounds: Rect,
    matrix: Matrix3x3,
    viewportWidth: number,
    viewportHeight: number,
    opacity: number,
    cropMode?: AmTextureCropMode,
    texAspect?: number,
    tintColor?: SolidColor,
    flipY?: boolean,
    viewportOrigin?: Vec2,
    srcUvRect?: Rect,
  ): void;
  drawFullscreenTexture(
    texture: WebGLTexture,
    opacity?: number,
    flipY?: boolean,
    srcUvRect?: Rect,
  ): void;
  drawGradient(
    gradient: AmGradientValue,
    bounds: Rect,
    matrix: Matrix3x3,
    viewportWidth: number,
    viewportHeight: number,
    opacity: number,
    viewportOrigin?: Vec2,
  ): void;
  drawCheckerboard(viewportWidth: number, viewportHeight: number, cellSize?: number): void;
  dispose(): void;
}

export interface IEffectCatalogRegistry {
  setCatalog(catalog: EffectCatalog): void;
  getEffect(id: string): EffectCatalogEntry | undefined;
  getShape(id: string): ShapeCatalogEntry | undefined;
  getBlendEffectId(mode: AmBlendingMode): string | undefined;
  isShaderBlendMode(mode: AmBlendingMode): boolean;
  hasCatalog(): boolean;
}

export interface EffectRunInput {
  effectId: string;
  params: Record<string, AmPropertyValue>;
  source: IFboTarget;
  backingStore?: IFboTarget | null;
  scene: AmSceneMeta;
  layer: AmLayer;
  /** Exact evaluated local-space bounding box of `layer` (`SceneElementKt.boundsInScene`). */
  layerBounds?: Rect;
  /** Active overdraw viewport for the current render pass (controls `acTransform`/`acVtoRSpace`). */
  overdraw?: OverdrawViewport;
  transform: AmEvaluatedTransform;
  transMatrix: Matrix3x3;
  timeMs: number;
  velocity?: Vec2;
  angularVelocity?: number;
  scaleVelocity?: number;
  activeShaderGroups?: number[];
  shaderParamsOverride?: Record<string, AmPropertyValue>;
  warnings?: string[];
}

export interface IEffectRunner {
  runEffect(input: EffectRunInput): IFboTarget | null;
  clearCache(): void;
  dispose(): void;
}

export interface ScriptRunContext {
  scene: AmSceneMeta;
  layer: AmLayer;
  transform: AmEvaluatedTransform;
  timeMs: number;
  prevTimeMs: number;
  fractionalTime: number;
  prevFractionalTime: number;
  velocity?: Vec2;
  angularVelocity?: number;
  scaleVelocity?: number;
  params: Record<string, AmPropertyValue>;
  prevParams: Record<string, AmPropertyValue>;
}

export interface ScriptRunOutput {
  transform: AmEvaluatedTransform;
  shaderGroups?: number[];
  shaderParams: Record<string, AmPropertyValue>;
}

export interface LiveShapeOutput {
  contours: AmEvaluatedContour[];
}

export interface IJsEffectSandbox {
  runEffectScript(entry: EffectCatalogEntry, ctx: ScriptRunContext): ScriptRunOutput;
  evaluateLiveShape(
    entry: ShapeCatalogEntry,
    params: Record<string, AmPropertyValue>,
  ): LiveShapeOutput | null;
  clearCache(): void;
}
