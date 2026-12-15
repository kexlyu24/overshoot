export * from './types.js';
export type { AmSceneRenderer as AmRenderer } from './types.js';
export {
  EffectCatalogRegistry,
  NATIVE_BLEND_MODES,
  SHADER_BLEND_MODE_MAP,
  normalizeShapeId,
} from './catalog.js';
export { FboPool } from './gl/fboPool.js';
export { QuadRenderer, computeCropQuad, type CropQuadGeometry } from './gl/quad.js';
export {
  transpileAmShaderToWebGL2,
  compileAmEffectProgram,
  getParamGlslType,
  mapGlslUniformName,
  AC_BUILTIN_UNIFORM_NAMES,
  type CompiledEffectProgram,
  type TranspiledAmShader,
} from './gl/shaderCompiler.js';
export {
  EffectRunner,
  computeLayerSpaceMatrices,
  computeOverdrawMatrices,
  estimateLayerLocalBounds,
  edgeDecorationsToSyntheticEffects,
  type EvaluatedEdgeDecoration,
  type EdgeDecorationConversionOptions,
} from './gl/effectRunner.js';
export {
  JsEffectSandbox,
  amSimplexNoise,
  amTriangle,
  type JsEffectSandboxOptions,
} from './script/jsSandbox.js';
export {
  ShapeRasterizer,
  computeContoursBounds,
  trimContoursByProgress,
  buildBuiltinShapeContours,
  drawContoursToContext,
  drawStrokeWithEnds,
  rasterizeDrawingLayer,
  type ShapeRasterOptions,
  type CenteredBorderOptions,
  type DrawingTaperOptions,
} from './raster/shapeRasterizer.js';
export {
  TextRasterizer,
  parseAmFontUri,
  loadGoogleFont,
  wrapTextLines,
  type TextRasterOptions,
  type TextTransformParams,
  type ParsedAmFontUri,
} from './raster/textRasterizer.js';
export {
  MediaManager,
  createSyntheticMediaCanvas,
  type MediaTextureResult,
  type AudioBufferSourceRecord,
} from './raster/mediaManager.js';
export {
  AmAudioEngine,
  computeWaveformPeaks,
  type AudioWaveformData,
} from './audio/audioEngine.js';
export {
  WebGL2SceneRenderer,
  createSceneRenderer,
  createRenderer,
  createOverdrawViewport,
  getEffectOverdrawConfig,
} from './renderer.js';
export { parseAmColor } from '@web-motion/am-core';
