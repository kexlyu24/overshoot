import type {
  AmEdgeDecoration,
  AmEdgeDecorationDirection,
  AmEdgeDecorationType,
  AmLayer,
  AmPropertyValue,
  AmSyntheticEffect,
  Matrix3x3,
  Quaternion,
  Rect,
  SolidColor,
  Vec2,
  Vec3,
} from '@web-motion/am-core';
import type {
  EffectRunInput,
  IEffectCatalogRegistry,
  IEffectRunner,
  IFboPool,
  IFboTarget,
  OverdrawViewport,
} from '../internal.js';
import type { EffectCatalogEntry, EffectParamDef } from '../types.js';
import {
  compileAmEffectProgram,
  type CompiledEffectProgram,
} from './shaderCompiler.js';

export interface EvaluatedEdgeDecoration {
  kind: AmEdgeDecorationType;
  enabled: boolean;
  direction: AmEdgeDecorationDirection;
  size: number;
  color: SolidColor;
  alpha: number;
  offset: Vec2;
}

export interface EdgeDecorationConversionOptions {
  /**
   * When true (e.g. on `<shape>` layers), skips `centered` borders because
   * Alight Motion renders centered shape borders as post-shader vector outlines.
   */
  skipCenteredBorder?: boolean;
}

function unwrapKeyable<T>(val: T | { value: T }): T {
  if (val !== null && typeof val === 'object' && 'value' in val) {
    return (val as { value: T }).value;
  }
  return val as T;
}

function borderDirectionToInt(direction: AmEdgeDecorationDirection): number {
  if (direction === 'outside') return 1;
  if (direction === 'inside') return -1;
  return 0; // centered
}

/**
 * Converts enabled Alight Motion edge decorations into synthetic internal shader
 * effects matching `p071k.AbstractC3854p.R2g`:
 * - 1 border -> `com.alightcreative.internal.border-inside` / `border-outside` / `border-center`
 * - 2 / 3 / 4+ borders -> `com.alightcreative.internal.border-two` / `border-three` / `border`
 * - `shadow` with `direction === 'outside'` -> `com.alightcreative.internal.shadow`
 * - `glow`, `none`, and `inside`/`centered` shadows are skipped (no-op in AM renderer).
 */
export function edgeDecorationsToSyntheticEffects(
  edgeDecorations: readonly (AmEdgeDecoration | EvaluatedEdgeDecoration)[],
  options?: EdgeDecorationConversionOptions,
): AmSyntheticEffect[] {
  const result: AmSyntheticEffect[] = [];
  const borders: EvaluatedEdgeDecoration[] = [];
  const outsideShadows: EvaluatedEdgeDecoration[] = [];

  for (const raw of edgeDecorations) {
    if (!raw.enabled) continue;
    const dec: EvaluatedEdgeDecoration = {
      kind: raw.kind,
      enabled: raw.enabled,
      direction: raw.direction,
      size: unwrapKeyable(raw.size),
      color: unwrapKeyable(raw.color),
      alpha: unwrapKeyable(raw.alpha),
      offset: unwrapKeyable(raw.offset),
    };

    if (dec.kind === 'border') {
      if (options?.skipCenteredBorder && dec.direction === 'centered') {
        continue;
      }
      borders.push(dec);
    } else if (dec.kind === 'shadow' && dec.direction === 'outside') {
      outsideShadows.push(dec);
    }
    // glow, none, and inside/centered shadow are intentionally no-ops
  }

  if (borders.length === 1) {
    const b0 = borders[0]!;
    const id =
      b0.direction === 'outside'
        ? 'com.alightcreative.internal.border-outside'
        : b0.direction === 'centered'
          ? 'com.alightcreative.internal.border-center'
          : 'com.alightcreative.internal.border-inside';
    result.push({
      id,
      params: {
        b0size: b0.size,
        b0color: b0.color,
      },
    });
  } else if (borders.length >= 2) {
    const id =
      borders.length === 2
        ? 'com.alightcreative.internal.border-two'
        : borders.length === 3
          ? 'com.alightcreative.internal.border-three'
          : 'com.alightcreative.internal.border';
    const maxSlots = borders.length === 2 ? 2 : borders.length === 3 ? 3 : 9;
    const clampedCount = Math.min(borders.length, maxSlots);
    let maxSize = 0;
    const params: Record<string, AmPropertyValue> = {};

    for (let i = 0; i < clampedCount; i++) {
      const b = borders[i]!;
      if (b.size > maxSize) maxSize = b.size;
      params[`b${i}size`] = b.size;
      params[`b${i}color`] = b.color;
      params[`b${i}direction`] = borderDirectionToInt(b.direction);
    }
    for (let i = clampedCount; i < maxSlots; i++) {
      params[`b${i}size`] = 0;
      params[`b${i}color`] = { r: 0, g: 0, b: 0, a: 0 };
      params[`b${i}direction`] = 1;
    }
    params.maxsize = maxSize;
    result.push({ id, params });
  }

  for (const s of outsideShadows) {
    result.push({
      id: 'com.alightcreative.internal.shadow',
      params: {
        sigma: s.size,
        alpha: s.alpha,
        color: s.color,
        sdx: s.offset.x,
        sdy: s.offset.y,
      },
    });
  }

  return result;
}

const IDENTITY_MAT4 = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

const BLIT_VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_pos;
layout(location = 1) in vec2 a_uv;
out vec2 v_uv;
void main() {
  gl_Position = a_pos;
  v_uv = a_uv;
}
`;

const BLIT_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 fragColor;
void main() {
  fragColor = texture(u_tex, v_uv);
}
`;

function parseColorString(raw: string): SolidColor {
  const hex = raw.trim().replace(/^#/, '');
  if (hex.length === 8) {
    const a = parseInt(hex.slice(0, 2), 16) / 255;
    const r = parseInt(hex.slice(2, 4), 16) / 255;
    const g = parseInt(hex.slice(4, 6), 16) / 255;
    const b = parseInt(hex.slice(6, 8), 16) / 255;
    if (Number.isFinite(a) && Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b, a };
    }
  } else if (hex.length === 6) {
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return { r, g, b, a: 1 };
    }
  }
  return { r: 1, g: 1, b: 1, a: 1 };
}

function parseDefaultParamValue(param: EffectParamDef): AmPropertyValue | undefined {
  const raw = param.default ?? param.value;
  switch (param.kind) {
    case 'switch':
      return raw === 'true' || raw === '1';
    case 'selector': {
      const n = raw !== undefined ? parseInt(raw, 10) : 0;
      return Number.isFinite(n) ? n : 0;
    }
    case 'slider':
    case 'spinner':
    case 'float': {
      const n = raw !== undefined ? parseFloat(raw) : 0;
      return Number.isFinite(n) ? n : 0;
    }
    case 'color':
      return raw ? parseColorString(raw) : { r: 1, g: 1, b: 1, a: 1 };
    case 'point': {
      if (!raw) return { x: 0, y: 0 };
      const parts = raw.split(',').map((s) => parseFloat(s.trim()));
      return {
        x: Number.isFinite(parts[0]) ? parts[0]! : 0,
        y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      };
    }
    case 'xyz':
    case 'hue-disc': {
      if (!raw) return param.kind === 'hue-disc' ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 0 };
      const parts = raw.split(',').map((s) => parseFloat(s.trim()));
      return {
        x: Number.isFinite(parts[0]) ? parts[0]! : 0,
        y: Number.isFinite(parts[1]) ? parts[1]! : (param.kind === 'hue-disc' ? 1 : 0),
        z: Number.isFinite(parts[2]) ? parts[2]! : 0,
      };
    }
    case 'orient': {
      if (!raw) return { x: 0, y: 0, z: 0, w: 1 };
      const parts = raw.split(',').map((s) => parseFloat(s.trim()));
      if (parts.length === 4 && parts.every(Number.isFinite)) {
        return { x: parts[0]!, y: parts[1]!, z: parts[2]!, w: parts[3]! };
      }
      return { x: 0, y: 0, z: 0, w: 1 };
    }
    default:
      return undefined;
  }
}

function mulMat3(a: Matrix3x3, b: Matrix3x3): Matrix3x3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

function invertMat3(m: Matrix3x3): Matrix3x3 {
  const a00 = m[0], a01 = m[1], a02 = m[2];
  const a10 = m[3], a11 = m[4], a12 = m[5];
  const a20 = m[6], a21 = m[7], a22 = m[8];

  const b01 = a22 * a11 - a12 * a21;
  const b11 = -a22 * a10 + a12 * a20;
  const b21 = a21 * a10 - a11 * a20;

  const det = a00 * b01 + a01 * b11 + a02 * b21;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-10) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  const invDet = 1 / det;
  return [
    b01 * invDet,
    (-a22 * a01 + a02 * a21) * invDet,
    (a12 * a01 - a02 * a11) * invDet,
    b11 * invDet,
    (a22 * a00 - a02 * a20) * invDet,
    (-a12 * a00 + a02 * a10) * invDet,
    b21 * invDet,
    (-a21 * a00 + a01 * a20) * invDet,
    (a11 * a00 - a01 * a10) * invDet,
  ];
}

/**
 * Packs a 2D affine `Matrix3x3` (row-major) into a row-major `Float32Array(16)`.
 * When uploaded with `uniformMatrix4fv(loc, false, out)`, GLSL loads each row as a
 * column, so row-vector multiplication `vec4(u, v, 0.0, 1.0) * M` evaluates `M * [u,v,0,1]^T`
 * (matching Alight Motion's transposed `gy.EPL` convention).
 */
function packAffine2DForRowVectorMat4(m: Matrix3x3, out: Float32Array): Float32Array {
  out[0] = m[0]; out[1] = m[1]; out[2] = 0; out[3] = m[2];
  out[4] = m[3]; out[5] = m[4]; out[6] = 0; out[7] = m[5];
  out[8] = 0;    out[9] = 0;    out[10] = 1; out[11] = 0;
  out[12] = m[6]; out[13] = m[7]; out[14] = 0; out[15] = m[8];
  return out;
}

function packMat3ColumnMajor(m: Matrix3x3, out: Float32Array): Float32Array {
  out[0] = m[0]; out[1] = m[3]; out[2] = m[6];
  out[3] = m[1]; out[4] = m[4]; out[5] = m[7];
  out[6] = m[2]; out[7] = m[5]; out[8] = m[8];
  return out;
}

/**
 * Converts a quaternion into an OpenGL column-major 4x4 rotation matrix (`QuaternionKt.toMat4`).
 */
function quaternionToMat4(q: Quaternion, invert: boolean, out: Float32Array): Float32Array {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  const invLen = len > 1e-8 ? 1 / len : 1;
  const sign = invert ? -1 : 1;
  const x = q.x * invLen * sign;
  const y = q.y * invLen * sign;
  const z = q.z * invLen * sign;
  const w = len > 1e-8 ? q.w * invLen : 1;

  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  // Column-major order
  out[0] = 1 - 2 * (yy + zz);
  out[1] = 2 * (xy + wz);
  out[2] = 2 * (xz - wy);
  out[3] = 0;

  out[4] = 2 * (xy - wz);
  out[5] = 1 - 2 * (xx + zz);
  out[6] = 2 * (yz + wx);
  out[7] = 0;

  out[8] = 2 * (xz + wy);
  out[9] = 2 * (yz - wx);
  out[10] = 1 - 2 * (xx + yy);
  out[11] = 0;

  out[12] = 0;
  out[13] = 0;
  out[14] = 0;
  out[15] = 1;
  return out;
}

const IDENTITY_MAT3: Matrix3x3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/**
 * Computes exact Alight Motion `acTransform` (FBO texcoord -> virtual `acScreenNorm`)
 * and `acVtoRSpace` (virtual `acScreenNorm` -> FBO texcoord) affine 2D matrices
 * matching `SceneElementRenderingKt.java:251-257` and `F/kU0.java:279-283`.
 */
export function computeOverdrawMatrices(overdraw?: OverdrawViewport): {
  acTransform: Matrix3x3;
  acVtoRSpace: Matrix3x3;
} {
  if (!overdraw || (overdraw.marginX <= 1e-6 && overdraw.marginY <= 1e-6)) {
    return { acTransform: IDENTITY_MAT3, acVtoRSpace: IDENTITY_MAT3 };
  }
  const scaleX = 1 + 2 * overdraw.marginX;
  const scaleY = 1 + 2 * overdraw.marginY;
  const acTransform: Matrix3x3 = [
    scaleX, 0, -overdraw.marginX,
    0, scaleY, -overdraw.marginY,
    0, 0, 1,
  ];
  const acVtoRSpace: Matrix3x3 = [
    1 / scaleX, 0, overdraw.marginX / scaleX,
    0, 1 / scaleY, overdraw.marginY / scaleY,
    0, 0, 1,
  ];
  return { acTransform, acVtoRSpace };
}

/**
 * Computes `acLayerToScreen` and `acScreenToLayer` in GL bottom-up UV space
 * given a layer's local bounding box (`SceneElementKt.boundsInScene`), its
 * evaluated scene-space transform matrix, and the logical scene dimensions.
 */
export function computeLayerSpaceMatrices(
  bounds: Rect,
  transMatrix: Matrix3x3,
  sceneW: number,
  sceneH: number,
): { l2s: Matrix3x3; s2l: Matrix3x3 } {
  const safeSceneW = Math.max(1, sceneW);
  const safeSceneH = Math.max(1, sceneH);
  const layerW = Math.max(1, bounds.right - bounds.left);
  const layerH = Math.max(1, bounds.bottom - bounds.top);

  // 1) acLayerNorm (0..1 bottom-up) -> local layer Y-down coords
  const normToLocal: Matrix3x3 = [
    layerW, 0, bounds.left,
    0, -layerH, bounds.bottom,
    0, 0, 1,
  ];
  // 2) scene Y-down pixels -> acScreenNorm (0..1 bottom-up)
  const sceneToNorm: Matrix3x3 = [
    1 / safeSceneW, 0, 0,
    0, -1 / safeSceneH, 1,
    0, 0, 1,
  ];
  const l2s = mulMat3(sceneToNorm, mulMat3(transMatrix, normToLocal));
  const s2l = invertMat3(l2s);
  return { l2s, s2l };
}

/**
 * Fallback local-space bounding box estimator matching Alight Motion defaults:
 * shapes/media without an explicit `<property name="size">` default to `[-100, -100, 100, 100]`
 * (200x200 px) rather than full scene dimensions so `scale` is never double-counted in
 * `acLayerToScreen` / `acScreenToLayer` (e.g. `rgbsep`, `tile`, `wavewarp2`).
 */
export function estimateLayerLocalBounds(layer: AmLayer, sceneWidth: number, sceneHeight: number): Rect {
  const sizeProp = layer.shapeProperties?.size;
  if (sizeProp && sizeProp.value && typeof sizeProp.value === 'object' && 'x' in sizeProp.value && 'y' in sizeProp.value) {
    const sx = Math.abs((sizeProp.value as Vec2).x);
    const sy = Math.abs((sizeProp.value as Vec2).y);
    if (sx > 0 && sy > 0) {
      return { left: -sx, top: -sy, right: sx, bottom: sy };
    }
  }
  const radiusProp = layer.shapeProperties?.radius ?? layer.shapeProperties?.outerRadius;
  if (radiusProp && typeof radiusProp.value === 'number' && radiusProp.value > 0) {
    const r = radiusProp.value;
    return { left: -r, top: -r, right: r, bottom: r };
  }
  if (layer.nestedScene) {
    const hw = Math.max(1, layer.nestedScene.scene.width) * 0.5;
    const hh = Math.max(1, layer.nestedScene.scene.height) * 0.5;
    return { left: -hw, top: -hh, right: hw, bottom: hh };
  }
  if (layer.tag === 'shape' || layer.tag === 'image' || layer.tag === 'video') {
    return { left: -100, top: -100, right: 100, bottom: 100 };
  }
  const hw = Math.max(1, sceneWidth) * 0.5;
  const hh = Math.max(1, sceneHeight) * 0.5;
  return { left: -hw, top: -hh, right: hw, bottom: hh };
}

function toSolidColor(val: AmPropertyValue | undefined): SolidColor {
  if (val && typeof val === 'object' && 'r' in val && 'g' in val && 'b' in val) {
    const c = val as SolidColor;
    return { r: c.r, g: c.g, b: c.b, a: c.a ?? 1 };
  }
  if (typeof val === 'string') {
    return parseColorString(val);
  }
  return { r: 1, g: 1, b: 1, a: 1 };
}

function toVec2(val: AmPropertyValue | undefined): Vec2 {
  if (val && typeof val === 'object' && 'x' in val && 'y' in val) {
    const v = val as Vec2;
    return { x: Number(v.x) || 0, y: Number(v.y) || 0 };
  }
  if (typeof val === 'number') {
    return { x: val, y: val };
  }
  return { x: 0, y: 0 };
}

function toVec3(val: AmPropertyValue | undefined): Vec3 {
  if (val && typeof val === 'object' && 'x' in val && 'y' in val) {
    const v = val as Partial<Vec3>;
    return { x: Number(v.x) || 0, y: Number(v.y) || 0, z: Number(v.z) || 0 };
  }
  if (typeof val === 'number') {
    return { x: val, y: val, z: val };
  }
  return { x: 0, y: 0, z: 0 };
}

function toQuaternion(val: AmPropertyValue | undefined): Quaternion {
  if (val && typeof val === 'object' && 'x' in val && 'y' in val && 'z' in val && 'w' in val) {
    const q = val as Quaternion;
    return { x: Number(q.x) || 0, y: Number(q.y) || 0, z: Number(q.z) || 0, w: Number(q.w) || 0 };
  }
  return { x: 0, y: 0, z: 0, w: 1 };
}

function toNumber(val: AmPropertyValue | undefined, fallback = 0): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'string') {
    const n = parseFloat(val);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function toBool(val: AmPropertyValue | undefined): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') return val === 'true' || val === '1';
  return false;
}

function createSimpleBlitProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const prog = gl.createProgram();
  if (!vs || !fs || !prog) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (prog) gl.deleteProgram(prog);
    return null;
  }
  gl.shaderSource(vs, BLIT_VERT_SRC);
  gl.compileShader(vs);
  gl.shaderSource(fs, BLIT_FRAG_SRC);
  gl.compileShader(fs);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export class EffectRunner implements IEffectRunner {
  private readonly gl: WebGL2RenderingContext;
  private readonly catalog: IEffectCatalogRegistry;
  private readonly fboPool: IFboPool;
  private readonly programCache = new Map<string, CompiledEffectProgram>();

  private readonly quadVao: WebGLVertexArrayObject;
  private readonly quadVbo: WebGLBuffer;
  private readonly fallbackTexture: WebGLTexture;
  private readonly blitProgram: WebGLProgram | null;
  private readonly blitTexLoc: WebGLUniformLocation | null;

  private readonly mat3Scratch = new Float32Array(9);
  private readonly l2sScratch = new Float32Array(16);
  private readonly s2lScratch = new Float32Array(16);
  private readonly acTransformScratch = new Float32Array(16);
  private readonly vToRScratch = new Float32Array(16);
  private readonly quatScratch = new Float32Array(16);

  private disposed = false;

  constructor(
    gl: WebGL2RenderingContext,
    catalog: IEffectCatalogRegistry,
    fboPool: IFboPool,
  ) {
    this.gl = gl;
    this.catalog = catalog;
    this.fboPool = fboPool;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const fallbackTex = gl.createTexture();
    if (!vao || !vbo || !fallbackTex) {
      throw new Error('Failed to initialize EffectRunner WebGL2 resources.');
    }
    this.quadVao = vao;
    this.quadVbo = vbo;
    this.fallbackTexture = fallbackTex;

    // Interleaved [x, y, z, w, u, v] for ac_internal_position (loc 0) & ac_internal_texcoord (loc 1)
    const quadVerts = new Float32Array([
      -1, -1, 0, 1, 0, 0,
       1, -1, 0, 1, 1, 0,
      -1,  1, 0, 1, 0, 1,
       1,  1, 0, 1, 1, 1,
    ]);
    gl.bindVertexArray(this.quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quadVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // 1x1 transparent black fallback texture
    gl.bindTexture(gl.TEXTURE_2D, this.fallbackTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0]),
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.blitProgram = createSimpleBlitProgram(gl);
    this.blitTexLoc = this.blitProgram ? gl.getUniformLocation(this.blitProgram, 'u_tex') : null;
  }

  runEffect(input: EffectRunInput): IFboTarget | null {
    return this.runEffectInternal(input, 0);
  }

  clearCache(): void {
    const gl = this.gl;
    for (const compiled of this.programCache.values()) {
      if (compiled.program) {
        gl.deleteProgram(compiled.program);
      }
    }
    this.programCache.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;

    for (const compiled of this.programCache.values()) {
      if (compiled.program) {
        gl.deleteProgram(compiled.program);
      }
    }
    this.programCache.clear();

    if (this.blitProgram) {
      gl.deleteProgram(this.blitProgram);
    }
    gl.deleteVertexArray(this.quadVao);
    gl.deleteBuffer(this.quadVbo);
    gl.deleteTexture(this.fallbackTexture);
  }

  private runEffectInternal(input: EffectRunInput, recursionDepth: number): IFboTarget | null {
    if (this.disposed || recursionDepth > 6) return null;

    const entry = this.catalog.getEffect(input.effectId);
    if (!entry || !entry.hasShader || entry.shaders.length === 0) {
      return null;
    }

    const mergedParams = this.buildMergedParams(entry, input.params, input.shaderParamsOverride);
    const shaderIndices = this.resolveActiveFragmentShaderIndices(entry, input.activeShaderGroups);
    if (shaderIndices.length === 0) {
      return null;
    }

    let iterCount = 1;
    if (entry.iterParam) {
      const rawIter = Math.round(toNumber(mergedParams[entry.iterParam], 1));
      if (rawIter <= 0) return null;
      iterCount = Math.min(rawIter, 64);
    }

    let currentInput: IFboTarget = input.source;
    let ownsCurrentInput = false;

    for (let iter = 0; iter < iterCount; iter++) {
      const acIter = entry.iterParam ? iter : -1;
      for (const shaderIdx of shaderIndices) {
        const nextOutput = this.runShaderGroup(
          entry,
          shaderIdx,
          currentInput,
          acIter,
          mergedParams,
          input,
          recursionDepth,
        );
        if (!nextOutput) {
          continue;
        }
        if (ownsCurrentInput) {
          this.fboPool.release(currentInput);
        }
        currentInput = nextOutput;
        ownsCurrentInput = true;
      }
    }

    return ownsCurrentInput ? currentInput : null;
  }

  private buildMergedParams(
    entry: EffectCatalogEntry,
    params: Record<string, AmPropertyValue>,
    override?: Record<string, AmPropertyValue>,
  ): Record<string, AmPropertyValue> {
    const merged: Record<string, AmPropertyValue> = {};
    for (const def of entry.params ?? []) {
      const d = parseDefaultParamValue(def);
      if (d !== undefined) {
        merged[def.id] = d;
      }
    }
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) merged[k] = v;
    }
    if (override) {
      for (const [k, v] of Object.entries(override)) {
        if (v !== undefined) merged[k] = v;
      }
    }
    return merged;
  }

  private resolveActiveFragmentShaderIndices(
    entry: EffectCatalogEntry,
    activeShaderGroups?: number[],
  ): number[] {
    const fragEntries: Array<{ index: number; group: number; hasGroup: boolean }> = [];
    for (let i = 0; i < entry.shaders.length; i++) {
      const s = entry.shaders[i]!;
      if (s.type !== 'fragment') continue;
      const hasGroup = s.group !== undefined;
      const group = hasGroup ? parseInt(s.group!, 10) : 0;
      fragEntries.push({
        index: i,
        group: Number.isFinite(group) ? group : 0,
        hasGroup,
      });
    }

    if (fragEntries.length === 0) return [];

    if (activeShaderGroups !== undefined) {
      if (activeShaderGroups.length === 0) return [];
      const selected: number[] = [];
      for (const gid of activeShaderGroups) {
        const match = fragEntries.find((f) => f.group === gid);
        if (match) selected.push(match.index);
      }
      return selected;
    }

    // Default: run all groups sorted by ascending group id (per OT2.oa)
    fragEntries.sort((a, b) => a.group - b.group || a.index - b.index);
    return fragEntries.map((f) => f.index);
  }

  private getOrCompileProgram(
    entry: EffectCatalogEntry,
    shaderIndex: number,
  ): CompiledEffectProgram {
    const cacheKey = `${entry.id}::${shaderIndex}`;
    const cached = this.programCache.get(cacheKey);
    if (cached) return cached;

    const shader = entry.shaders[shaderIndex]!;
    const compiled = compileAmEffectProgram(this.gl, entry, shader);
    this.programCache.set(cacheKey, compiled);
    return compiled;
  }

  private runShaderGroup(
    entry: EffectCatalogEntry,
    shaderIndex: number,
    sourceFbo: IFboTarget,
    acIter: number,
    mergedParams: Record<string, AmPropertyValue>,
    input: EffectRunInput,
    recursionDepth: number,
  ): IFboTarget | null {
    const gl = this.gl;
    const compiled = this.getOrCompileProgram(entry, shaderIndex);
    if (compiled.warnings && input.warnings) {
      for (const w of compiled.warnings) {
        if (!input.warnings.includes(w)) {
          input.warnings.push(w);
        }
      }
    }
    if (!compiled.program) {
      if (input.warnings) {
        const msg = `Shader "${entry.id}" failed to compile: ${compiled.error ?? 'unknown error'}`;
        if (!input.warnings.includes(msg)) {
          input.warnings.push(msg);
        }
      }
      return null;
    }

    // 1. Allocate local buffer FBOs (`srcType === 'buffer'`) with downsample
    const localBuffers = new Map<string, IFboTarget>();
    for (const p of entry.params ?? []) {
      if (p.kind === 'texture' && p.srcType === 'buffer') {
        const ds = Math.max(1, Number(p.downsample) || 1);
        const bw = Math.max(1, Math.round(sourceFbo.width / ds));
        const bh = Math.max(1, Math.round(sourceFbo.height / ds));
        const buf = this.fboPool.acquire(bw, bh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, buf.fbo);
        gl.viewport(0, 0, buf.width, buf.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        localBuffers.set(p.id, buf);
      }
    }

    const outFbo = this.fboPool.acquire(sourceFbo.width, sourceFbo.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, outFbo.fbo);
    gl.viewport(0, 0, outFbo.width, outFbo.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const passes = entry.passes && entry.passes.length > 0 ? entry.passes : [{}];

    let maxBoundTexUnits = 0;

    try {
      for (let passIdx = 0; passIdx < passes.length; passIdx++) {
        const pass = passes[passIdx]!;
        const targetName = pass.target && pass.target !== '-' ? pass.target : undefined;
        const srcName = pass.src && pass.src !== '-' ? pass.src : undefined;

        const targetFbo = targetName ? (localBuffers.get(targetName) ?? outFbo) : outFbo;
        const passSrcFbo = srcName ? (localBuffers.get(srcName) ?? sourceFbo) : sourceFbo;

        // Recursive inner-effect pass (e.g. contourstrips invoking gaussianblur into blurBuf)
        if (pass.effect && pass.effect !== 'none') {
          const innerResult = this.runEffectInternal(
            {
              ...input,
              effectId: pass.effect,
              params: mergedParams,
              source: passSrcFbo,
              activeShaderGroups: undefined,
              shaderParamsOverride: undefined,
            },
            recursionDepth + 1,
          );
          if (innerResult) {
            this.blitFbo(innerResult, targetFbo);
            this.fboPool.release(innerResult);
          } else {
            this.blitFbo(passSrcFbo, targetFbo);
          }
          continue;
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
        gl.viewport(0, 0, targetFbo.width, targetFbo.height);

        // Multi-pass writes overwrite their target FBO (premultiplied alpha preserved)
        gl.disable(gl.BLEND);
        if (pass.blend === 'overwrite') {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
        }

        gl.useProgram(compiled.program);
        this.bindBuiltinUniforms(compiled, input, sourceFbo, passIdx, acIter);
        const boundUnits = this.bindEffectParamUniforms(
          compiled,
          mergedParams,
          passSrcFbo,
          input.backingStore ?? null,
          localBuffers,
          targetName,
        );
        if (boundUnits > maxBoundTexUnits) {
          maxBoundTexUnits = boundUnits;
        }

        gl.bindVertexArray(this.quadVao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);

        // Unbind all sampled texture units so FBO attachments (e.g. compFbo on TEXTURE1 in `lift`)
        // never remain bound when subsequently targeted as a draw framebuffer on D3D11/ANGLE.
        for (let u = boundUnits - 1; u >= 0; u--) {
          gl.activeTexture(gl.TEXTURE0 + u);
          gl.bindTexture(gl.TEXTURE_2D, null);
        }
        gl.activeTexture(gl.TEXTURE0);
      }
    } finally {
      for (let u = maxBoundTexUnits - 1; u >= 0; u--) {
        gl.activeTexture(gl.TEXTURE0 + u);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.activeTexture(gl.TEXTURE0);
      for (const buf of localBuffers.values()) {
        this.fboPool.release(buf);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    return outFbo;
  }

  private blitFbo(src: IFboTarget, dst: IFboTarget): void {
    if (!this.blitProgram) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, dst.width, dst.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.blitProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.texture);
    gl.uniform1i(this.blitTexLoc, 0);
    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  private bindBuiltinUniforms(
    compiled: CompiledEffectProgram,
    input: EffectRunInput,
    sourceFbo: IFboTarget,
    passIdx: number,
    acIter: number,
  ): void {
    const gl = this.gl;
    const locs = compiled.uniformLocations;
    const sceneW = Math.max(1, input.scene.width);
    const sceneH = Math.max(1, input.scene.height);
    const bounds = input.layerBounds ?? estimateLayerLocalBounds(input.layer, sceneW, sceneH);
    const layerW = Math.max(1, bounds.right - bounds.left);
    const layerH = Math.max(1, bounds.bottom - bounds.top);

    const { l2s: l2sMat3, s2l: s2lMat3 } = computeLayerSpaceMatrices(
      bounds,
      input.transMatrix,
      sceneW,
      sceneH,
    );
    const hasOverdraw = Boolean(
      input.overdraw && (input.overdraw.marginX > 1e-6 || input.overdraw.marginY > 1e-6),
    );
    const { acTransform: overdrawTransformMat3, acVtoRSpace: overdrawVToRMat3 } =
      computeOverdrawMatrices(input.overdraw);

    const setMat4 = (name: string, data: Float32Array) => {
      const loc = locs.get(name);
      if (loc) gl.uniformMatrix4fv(loc, false, data);
    };
    const setMat3 = (name: string, data: Float32Array) => {
      const loc = locs.get(name);
      if (loc) gl.uniformMatrix3fv(loc, false, data);
    };
    const setVec2 = (name: string, x: number, y: number) => {
      const loc = locs.get(name);
      if (loc) gl.uniform2f(loc, x, y);
    };
    const setFloat = (name: string, v: number) => {
      const loc = locs.get(name);
      if (loc) gl.uniform1f(loc, v);
    };
    const setInt = (name: string, v: number) => {
      const loc = locs.get(name);
      if (loc) gl.uniform1i(loc, v);
    };

    const t = input.transform;
    const velocity = input.velocity ?? toVec2(input.shaderParamsOverride?.__acVelocity);
    const angularVelocity =
      input.angularVelocity ?? toNumber(input.shaderParamsOverride?.__acAngularVelocity, 0);
    const scaleVelocity =
      input.scaleVelocity ?? toNumber(input.shaderParamsOverride?.__acScaleVelocity, 0);

    setMat4(
      'acTransform',
      hasOverdraw
        ? packAffine2DForRowVectorMat4(overdrawTransformMat3, this.acTransformScratch)
        : IDENTITY_MAT4,
    );
    setMat4(
      'acVtoRSpace',
      hasOverdraw
        ? packAffine2DForRowVectorMat4(overdrawVToRMat3, this.vToRScratch)
        : IDENTITY_MAT4,
    );
    setMat4('acLayerToScreen', packAffine2DForRowVectorMat4(l2sMat3, this.l2sScratch));
    setMat4('acScreenToLayer', packAffine2DForRowVectorMat4(s2lMat3, this.s2lScratch));
    setMat3('acLayerTransform', packMat3ColumnMajor(input.transMatrix, this.mat3Scratch));

    setVec2('acProjectSize', sceneW, sceneH);
    setVec2('acScreenSize', sceneW, sceneH);
    setVec2(
      'acPreviewSize',
      input.overdraw?.viewWidth ?? sourceFbo.width,
      input.overdraw?.viewHeight ?? sourceFbo.height,
    );
    setVec2('acLayerSize', layerW, layerH);
    setVec2('acLayerSizeNorm', layerW / sceneW, layerH / sceneH);
    setVec2('acLayerScale', t.scale.x, t.scale.y);
    setVec2('acLayerCenter', t.location.x, t.location.y);
    setVec2('acLayerCenterNorm', t.location.x / sceneW, (sceneH - t.location.y) / sceneH);
    setVec2('acLayerPivot', t.pivot.x, t.pivot.y);
    setVec2('acVelocity', velocity.x, velocity.y);
    setFloat('acAngularVelocity', angularVelocity);
    setFloat('acScaleVelocity', scaleVelocity);

    setFloat('acTime', input.timeMs / 1000);
    setFloat('acStartTime', input.layer.startTime / 1000);
    setFloat('acEndTime', input.layer.endTime / 1000);
    setInt('acPass', passIdx);
    setInt('acIter', acIter);
    setInt('acShowGuides', 0);
  }

  private bindEffectParamUniforms(
    compiled: CompiledEffectProgram,
    mergedParams: Record<string, AmPropertyValue>,
    srcFbo: IFboTarget,
    backingStore: IFboTarget | null,
    localBuffers: Map<string, IFboTarget>,
    writingBufferName: string | undefined,
  ): number {
    const gl = this.gl;
    const locs = compiled.uniformLocations;
    let texUnit = 0;

    for (const param of compiled.uniformDefs) {
      if (param.kind === 'texture') {
        const texLoc = locs.get(`${param.id}.tex`);
        const sizeLoc = locs.get(`${param.id}.size`);
        let boundTex: WebGLTexture = this.fallbackTexture;
        let texW = 1;
        let texH = 1;

        if (param.srcType === 'comp') {
          if (backingStore) {
            boundTex = backingStore.texture;
            texW = backingStore.width;
            texH = backingStore.height;
          }
        } else if (param.srcType === 'buffer') {
          // Guard against WebGL feedback loop: never sample the buffer currently bound as FBO target
          if (param.id !== writingBufferName) {
            const buf = localBuffers.get(param.id);
            if (buf) {
              boundTex = buf.texture;
              texW = buf.width;
              texH = buf.height;
            }
          }
        } else if (param.srcType === 'content' || !param.srcType) {
          boundTex = srcFbo.texture;
          texW = srcFbo.width;
          texH = srcFbo.height;
        }

        if (texLoc) {
          gl.activeTexture(gl.TEXTURE0 + texUnit);
          gl.bindTexture(gl.TEXTURE_2D, boundTex);
          gl.uniform1i(texLoc, texUnit);
          texUnit++;
        }
        if (sizeLoc) {
          gl.uniform2f(sizeLoc, texW, texH);
        }
        continue;
      }

      const loc = locs.get(param.id);
      if (!loc) continue;

      const val = mergedParams[param.id];
      switch (param.kind) {
        case 'color': {
          const c = toSolidColor(val);
          gl.uniform4f(loc, c.r, c.g, c.b, c.a);
          break;
        }
        case 'point': {
          const v = toVec2(val);
          gl.uniform2f(loc, v.x, v.y);
          break;
        }
        case 'xyz':
        case 'hue-disc': {
          const v = toVec3(val);
          gl.uniform3f(loc, v.x, v.y, v.z);
          break;
        }
        case 'orient': {
          const q = toQuaternion(val);
          const invert = param.invert === 'true';
          gl.uniformMatrix4fv(loc, false, quaternionToMat4(q, invert, this.quatScratch));
          break;
        }
        case 'switch': {
          gl.uniform1i(loc, toBool(val) ? 1 : 0);
          break;
        }
        case 'selector': {
          gl.uniform1i(loc, Math.round(toNumber(val, 0)));
          break;
        }
        default: {
          let num = toNumber(val, 0);
          // Apply numeric bias only if explicitly numeric (note: hue-disc uses bias="true" as UI flag)
          if (param.bias !== undefined && param.bias !== 'true' && param.bias !== 'false') {
            const b = parseFloat(param.bias);
            if (Number.isFinite(b)) num += b;
          }
          gl.uniform1f(loc, num);
          break;
        }
      }
    }
    return texUnit;
  }
}
