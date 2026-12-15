import type {
  AmGradientValue,
  AmTextureCropMode,
  Matrix3x3,
  Rect,
  SolidColor,
  Vec2,
} from '@web-motion/am-core';
import type { IQuadRenderer } from '../internal.js';

export interface CropQuadGeometry {
  bounds: Rect;
  uv: Rect;
}

/**
 * Exact Alight Motion `TextureCropMode` geometry and UV mapping (`F/TQ.java`):
 * - `stretch`: full bounds, full UV `[0, 1]`
 * - `fill` (cover): full bounds, center-cropped UV matching target aspect
 * - `fit` (contain): letterboxed/pillarboxed centered bounds, full UV `[0, 1]`
 */
export function computeCropQuad(
  bounds: Rect,
  cropMode: AmTextureCropMode,
  texAspect: number,
): CropQuadGeometry {
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;

  if (
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(texAspect) ||
    texAspect <= 0 ||
    cropMode === 'stretch'
  ) {
    return {
      bounds: { ...bounds },
      uv: { left: 0, top: 0, right: 1, bottom: 1 },
    };
  }

  const boundsAspect = width / height;

  if (cropMode === 'fill') {
    let halfU = 0.5;
    let halfV = 0.5;
    if (texAspect >= boundsAspect) {
      halfU = 0.5 * (boundsAspect / texAspect);
    } else {
      halfV = 0.5 * (texAspect / boundsAspect);
    }
    return {
      bounds: { ...bounds },
      uv: {
        left: 0.5 - halfU,
        top: 0.5 - halfV,
        right: 0.5 + halfU,
        bottom: 0.5 + halfV,
      },
    };
  }

  // cropMode === 'fit'
  const cx = (bounds.left + bounds.right) * 0.5;
  const cy = (bounds.top + bounds.bottom) * 0.5;
  let fittedW = width;
  let fittedH = height;
  if (texAspect > boundsAspect) {
    fittedH = height * (boundsAspect / texAspect);
  } else {
    fittedW = width * (texAspect / boundsAspect);
  }

  return {
    bounds: {
      left: cx - fittedW * 0.5,
      top: cy - fittedH * 0.5,
      right: cx + fittedW * 0.5,
      bottom: cy + fittedH * 0.5,
    },
    uv: { left: 0, top: 0, right: 1, bottom: 1 },
  };
}

const MAX_GRADIENT_STOPS = 16;

const QUAD_VERTEX_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;

uniform mat3 u_matrix;
uniform vec2 u_viewport;
uniform vec2 u_viewportOrigin;

out vec2 v_uv;

void main() {
  vec3 transformed = u_matrix * vec3(a_pos, 1.0);
  float invW = transformed.z != 0.0 ? (1.0 / transformed.z) : 1.0;
  vec2 scenePos = transformed.xy * invW;
  vec2 ndc = vec2(
    ((scenePos.x - u_viewportOrigin.x) / max(u_viewport.x, 1.0)) * 2.0 - 1.0,
    1.0 - ((scenePos.y - u_viewportOrigin.y) / max(u_viewport.y, 1.0)) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_uv = a_uv;
}
`;

const TEXTURED_FRAGMENT_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_texture;
uniform float u_opacity;
uniform int u_hasTint;
uniform vec4 u_tint;

in vec2 v_uv;
out vec4 fragColor;

void main() {
  vec4 dst = texture(u_texture, v_uv);
  if (u_hasTint != 0) {
    vec4 srcPremul = vec4(u_tint.rgb * u_tint.a, u_tint.a);
    dst = srcPremul * dst.a + dst * (1.0 - srcPremul.a);
  }
  fragColor = dst * u_opacity;
}
`;

const FULLSCREEN_VERTEX_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;

uniform int u_flipY;
uniform vec4 u_uvRect;
out vec2 v_uv;

void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  vec2 baseUv = u_flipY != 0 ? vec2(a_uv.x, 1.0 - a_uv.y) : a_uv;
  v_uv = mix(u_uvRect.xy, u_uvRect.zw, baseUv);
}
`;

const FULLSCREEN_FRAGMENT_SRC = `#version 300 es
precision highp float;

uniform sampler2D u_texture;
uniform float u_opacity;

in vec2 v_uv;
out vec4 fragColor;

void main() {
  fragColor = texture(u_texture, v_uv) * u_opacity;
}
`;

const GRADIENT_FRAGMENT_SRC = `#version 300 es
precision highp float;

uniform int u_gradType; // 0 = linear, 1 = radial, 2 = sweep
uniform vec2 u_start;
uniform vec2 u_end;
uniform float u_opacity;
uniform int u_stopCount;
uniform vec4 u_stopColors[${MAX_GRADIENT_STOPS}];
uniform float u_stopOffsets[${MAX_GRADIENT_STOPS}];

in vec2 v_uv;
out vec4 fragColor;

const float TWO_PI = 6.28318530718;

vec4 evaluateStops(float t) {
  float clamped = clamp(t, 0.0, 1.0);
  if (u_stopCount <= 1) {
    return u_stopColors[0];
  }
  if (clamped <= u_stopOffsets[0]) {
    return u_stopColors[0];
  }
  for (int i = 1; i < ${MAX_GRADIENT_STOPS}; i++) {
    if (i >= u_stopCount) break;
    if (clamped <= u_stopOffsets[i]) {
      float span = max(u_stopOffsets[i] - u_stopOffsets[i - 1], 1e-6);
      float localT = clamp((clamped - u_stopOffsets[i - 1]) / span, 0.0, 1.0);
      return mix(u_stopColors[i - 1], u_stopColors[i], localT);
    }
  }
  return u_stopColors[u_stopCount - 1];
}

void main() {
  vec2 delta = u_end - u_start;
  float lenSq = dot(delta, delta);
  float distEnd = sqrt(max(lenSq, 1e-8));
  float t = 0.0;

  if (u_gradType == 0) {
    // Linear gradient matching AM smoothstep distance ratio along start->end projection
    vec2 rel = v_uv - u_start;
    float proj = clamp(dot(rel, delta) / max(lenSq, 1e-8), 0.0, 1.0);
    t = smoothstep(0.0, 1.0, proj);
  } else if (u_gradType == 1) {
    // Radial gradient from start with radius = distance(start, end)
    float ratio = distance(v_uv, u_start) / distEnd;
    t = smoothstep(0.0, 1.0, ratio);
  } else {
    // Sweep gradient centered at start, 0-angle aligned with end - start
    vec2 rel = v_uv - u_start;
    float angleA = atan(rel.x, rel.y);
    float angleB = atan(delta.x, delta.y);
    t = mod((angleA - angleB) + TWO_PI, TWO_PI) / TWO_PI;
  }

  vec4 straight = evaluateStops(t);
  float alpha = straight.a * u_opacity;
  fragColor = vec4(straight.rgb * alpha, alpha);
}
`;

const CHECKER_FRAGMENT_SRC = `#version 300 es
precision highp float;

uniform float u_cellSize;
uniform vec4 u_colorA;
uniform vec4 u_colorB;

out vec4 fragColor;

void main() {
  float invSize = 1.0 / max(u_cellSize, 1.0);
  float cx = floor(gl_FragCoord.x * invSize);
  float cy = floor(gl_FragCoord.y * invSize);
  float parity = mod(cx + cy, 2.0);
  fragColor = parity < 0.5 ? u_colorA : u_colorB;
}
`;

function compileProgram(
  gl: WebGL2RenderingContext,
  vertexSrc: string,
  fragmentSrc: string,
  label: string,
): WebGLProgram {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    throw new Error(`Failed to allocate WebGL2 shader program (${label}).`);
  }

  gl.shaderSource(vs, vertexSrc);
  gl.compileShader(vs);
  if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(vs) ?? 'unknown vertex error';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    throw new Error(`QuadRenderer vertex shader error (${label}): ${log}`);
  }

  gl.shaderSource(fs, fragmentSrc);
  gl.compileShader(fs);
  if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(fs) ?? 'unknown fragment error';
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    gl.deleteProgram(program);
    throw new Error(`QuadRenderer fragment shader error (${label}): ${log}`);
  }

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`QuadRenderer program link error (${label}): ${log}`);
  }

  return program;
}

/**
 * Converts row-major `Matrix3x3` (`[m0,m1,m2, m3,m4,m5, m6,m7,m8]`)
 * into GLSL column-major `Float32Array(9)` for `uniformMatrix3fv(..., false, out)`.
 */
function rowMajorToColumnMajorMat3(m: Matrix3x3, out: Float32Array): Float32Array {
  out[0] = m[0];
  out[1] = m[3];
  out[2] = m[6];
  out[3] = m[1];
  out[4] = m[4];
  out[5] = m[7];
  out[6] = m[2];
  out[7] = m[5];
  out[8] = m[8];
  return out;
}

export class QuadRenderer implements IQuadRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly dynamicVao: WebGLVertexArrayObject;
  private readonly dynamicVbo: WebGLBuffer;
  private readonly fullscreenVao: WebGLVertexArrayObject;
  private readonly fullscreenVbo: WebGLBuffer;

  private readonly texProgram: WebGLProgram;
  private readonly fsProgram: WebGLProgram;
  private readonly gradProgram: WebGLProgram;
  private readonly checkerProgram: WebGLProgram;

  private readonly vertexScratch = new Float32Array(16);
  private readonly mat3Scratch = new Float32Array(9);
  private readonly stopColorScratch = new Float32Array(MAX_GRADIENT_STOPS * 4);
  private readonly stopOffsetScratch = new Float32Array(MAX_GRADIENT_STOPS);

  private readonly texLocs: {
    matrix: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    viewportOrigin: WebGLUniformLocation | null;
    texture: WebGLUniformLocation | null;
    opacity: WebGLUniformLocation | null;
    hasTint: WebGLUniformLocation | null;
    tint: WebGLUniformLocation | null;
  };
  private readonly fsLocs: {
    flipY: WebGLUniformLocation | null;
    uvRect: WebGLUniformLocation | null;
    texture: WebGLUniformLocation | null;
    opacity: WebGLUniformLocation | null;
  };
  private readonly gradLocs: {
    matrix: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    viewportOrigin: WebGLUniformLocation | null;
    gradType: WebGLUniformLocation | null;
    start: WebGLUniformLocation | null;
    end: WebGLUniformLocation | null;
    opacity: WebGLUniformLocation | null;
    stopCount: WebGLUniformLocation | null;
    stopColors: WebGLUniformLocation | null;
    stopOffsets: WebGLUniformLocation | null;
  };
  private readonly checkerLocs: {
    flipY: WebGLUniformLocation | null;
    uvRect: WebGLUniformLocation | null;
    cellSize: WebGLUniformLocation | null;
    colorA: WebGLUniformLocation | null;
    colorB: WebGLUniformLocation | null;
  };

  private disposed = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;

    this.texProgram = compileProgram(gl, QUAD_VERTEX_SRC, TEXTURED_FRAGMENT_SRC, 'textured');
    this.fsProgram = compileProgram(gl, FULLSCREEN_VERTEX_SRC, FULLSCREEN_FRAGMENT_SRC, 'fullscreen');
    this.gradProgram = compileProgram(gl, QUAD_VERTEX_SRC, GRADIENT_FRAGMENT_SRC, 'gradient');
    this.checkerProgram = compileProgram(gl, FULLSCREEN_VERTEX_SRC, CHECKER_FRAGMENT_SRC, 'checker');

    this.texLocs = {
      matrix: gl.getUniformLocation(this.texProgram, 'u_matrix'),
      viewport: gl.getUniformLocation(this.texProgram, 'u_viewport'),
      viewportOrigin: gl.getUniformLocation(this.texProgram, 'u_viewportOrigin'),
      texture: gl.getUniformLocation(this.texProgram, 'u_texture'),
      opacity: gl.getUniformLocation(this.texProgram, 'u_opacity'),
      hasTint: gl.getUniformLocation(this.texProgram, 'u_hasTint'),
      tint: gl.getUniformLocation(this.texProgram, 'u_tint'),
    };
    this.fsLocs = {
      flipY: gl.getUniformLocation(this.fsProgram, 'u_flipY'),
      uvRect: gl.getUniformLocation(this.fsProgram, 'u_uvRect'),
      texture: gl.getUniformLocation(this.fsProgram, 'u_texture'),
      opacity: gl.getUniformLocation(this.fsProgram, 'u_opacity'),
    };
    this.gradLocs = {
      matrix: gl.getUniformLocation(this.gradProgram, 'u_matrix'),
      viewport: gl.getUniformLocation(this.gradProgram, 'u_viewport'),
      viewportOrigin: gl.getUniformLocation(this.gradProgram, 'u_viewportOrigin'),
      gradType: gl.getUniformLocation(this.gradProgram, 'u_gradType'),
      start: gl.getUniformLocation(this.gradProgram, 'u_start'),
      end: gl.getUniformLocation(this.gradProgram, 'u_end'),
      opacity: gl.getUniformLocation(this.gradProgram, 'u_opacity'),
      stopCount: gl.getUniformLocation(this.gradProgram, 'u_stopCount'),
      stopColors: gl.getUniformLocation(this.gradProgram, 'u_stopColors[0]'),
      stopOffsets: gl.getUniformLocation(this.gradProgram, 'u_stopOffsets[0]'),
    };
    this.checkerLocs = {
      flipY: gl.getUniformLocation(this.checkerProgram, 'u_flipY'),
      uvRect: gl.getUniformLocation(this.checkerProgram, 'u_uvRect'),
      cellSize: gl.getUniformLocation(this.checkerProgram, 'u_cellSize'),
      colorA: gl.getUniformLocation(this.checkerProgram, 'u_colorA'),
      colorB: gl.getUniformLocation(this.checkerProgram, 'u_colorB'),
    };

    const dynVao = gl.createVertexArray();
    const dynVbo = gl.createBuffer();
    const fsVao = gl.createVertexArray();
    const fsVbo = gl.createBuffer();
    if (!dynVao || !dynVbo || !fsVao || !fsVbo) {
      throw new Error('Failed to allocate QuadRenderer vertex buffers.');
    }
    this.dynamicVao = dynVao;
    this.dynamicVbo = dynVbo;
    this.fullscreenVao = fsVao;
    this.fullscreenVbo = fsVbo;

    // Configure dynamic quad VAO (4 vertices * [x, y, u, v])
    gl.bindVertexArray(this.dynamicVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.vertexScratch.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    // Configure static fullscreen quad VAO (NDC [-1..1] + GL UV [0..1])
    const fsVerts = new Float32Array([
      -1, -1, 0, 0,
       1, -1, 1, 0,
      -1,  1, 0, 1,
       1,  1, 1, 1,
    ]);
    gl.bindVertexArray(this.fullscreenVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fullscreenVbo);
    gl.bufferData(gl.ARRAY_BUFFER, fsVerts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  drawTexture(
    texture: WebGLTexture,
    bounds: Rect,
    matrix: Matrix3x3,
    viewportWidth: number,
    viewportHeight: number,
    opacity: number,
    cropMode: AmTextureCropMode = 'stretch',
    texAspect = 1,
    tintColor?: SolidColor,
    flipY = false,
    viewportOrigin?: Vec2,
    srcUvRect?: Rect,
  ): void {
    if (this.disposed || opacity <= 0) return;

    const gl = this.gl;
    const { bounds: q, uv } = computeCropQuad(bounds, cropMode, texAspect);
    const rawVTop = flipY ? 1 - uv.top : uv.top;
    const rawVBottom = flipY ? 1 - uv.bottom : uv.bottom;
    const u0 = srcUvRect ? srcUvRect.left + (srcUvRect.right - srcUvRect.left) * uv.left : uv.left;
    const u1 = srcUvRect ? srcUvRect.left + (srcUvRect.right - srcUvRect.left) * uv.right : uv.right;
    const vTop = srcUvRect ? srcUvRect.top + (srcUvRect.bottom - srcUvRect.top) * rawVTop : rawVTop;
    const vBottom = srcUvRect
      ? srcUvRect.top + (srcUvRect.bottom - srcUvRect.top) * rawVBottom
      : rawVBottom;

    this.uploadQuadVertices(q.left, q.top, q.right, q.bottom, u0, vTop, u1, vBottom);

    gl.useProgram(this.texProgram);
    gl.uniformMatrix3fv(this.texLocs.matrix, false, rowMajorToColumnMajorMat3(matrix, this.mat3Scratch));
    gl.uniform2f(this.texLocs.viewport, viewportWidth, viewportHeight);
    gl.uniform2f(this.texLocs.viewportOrigin, viewportOrigin?.x ?? 0, viewportOrigin?.y ?? 0);
    gl.uniform1f(this.texLocs.opacity, opacity);
    if (tintColor) {
      gl.uniform1i(this.texLocs.hasTint, 1);
      gl.uniform4f(this.texLocs.tint, tintColor.r, tintColor.g, tintColor.b, tintColor.a);
    } else {
      gl.uniform1i(this.texLocs.hasTint, 0);
      gl.uniform4f(this.texLocs.tint, 1, 1, 1, 0);
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.texLocs.texture, 0);

    gl.bindVertexArray(this.dynamicVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  drawFullscreenTexture(
    texture: WebGLTexture,
    opacity = 1,
    flipY = false,
    srcUvRect?: Rect,
  ): void {
    if (this.disposed || opacity <= 0) return;

    const gl = this.gl;
    gl.useProgram(this.fsProgram);
    gl.uniform1i(this.fsLocs.flipY, flipY ? 1 : 0);
    gl.uniform4f(
      this.fsLocs.uvRect,
      srcUvRect?.left ?? 0,
      srcUvRect?.top ?? 0,
      srcUvRect?.right ?? 1,
      srcUvRect?.bottom ?? 1,
    );
    gl.uniform1f(this.fsLocs.opacity, opacity);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.fsLocs.texture, 0);

    gl.bindVertexArray(this.fullscreenVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  drawGradient(
    gradient: AmGradientValue,
    bounds: Rect,
    matrix: Matrix3x3,
    viewportWidth: number,
    viewportHeight: number,
    opacity: number,
    viewportOrigin?: Vec2,
  ): void {
    if (this.disposed || opacity <= 0) return;

    const gl = this.gl;
    this.uploadQuadVertices(bounds.left, bounds.top, bounds.right, bounds.bottom, 0, 0, 1, 1);

    const stops = gradient.stops && gradient.stops.length > 0
      ? [...gradient.stops].sort((a, b) => a.offset - b.offset)
      : [
          { offset: 0, color: gradient.startColor },
          { offset: 1, color: gradient.endColor },
        ];
    const stopCount = Math.min(stops.length, MAX_GRADIENT_STOPS);
    for (let i = 0; i < stopCount; i++) {
      const stop = stops[i]!;
      this.stopOffsetScratch[i] = stop.offset;
      this.stopColorScratch[i * 4 + 0] = stop.color.r;
      this.stopColorScratch[i * 4 + 1] = stop.color.g;
      this.stopColorScratch[i * 4 + 2] = stop.color.b;
      this.stopColorScratch[i * 4 + 3] = stop.color.a;
    }

    const gradType = gradient.type === 'radial' ? 1 : gradient.type === 'sweep' ? 2 : 0;

    gl.useProgram(this.gradProgram);
    gl.uniformMatrix3fv(this.gradLocs.matrix, false, rowMajorToColumnMajorMat3(matrix, this.mat3Scratch));
    gl.uniform2f(this.gradLocs.viewport, viewportWidth, viewportHeight);
    gl.uniform2f(this.gradLocs.viewportOrigin, viewportOrigin?.x ?? 0, viewportOrigin?.y ?? 0);
    gl.uniform1i(this.gradLocs.gradType, gradType);
    gl.uniform2f(this.gradLocs.start, gradient.startPoint.x, gradient.startPoint.y);
    gl.uniform2f(this.gradLocs.end, gradient.endPoint.x, gradient.endPoint.y);
    gl.uniform1f(this.gradLocs.opacity, opacity);
    gl.uniform1i(this.gradLocs.stopCount, stopCount);
    gl.uniform4fv(this.gradLocs.stopColors, this.stopColorScratch);
    gl.uniform1fv(this.gradLocs.stopOffsets, this.stopOffsetScratch);

    gl.bindVertexArray(this.dynamicVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  drawCheckerboard(viewportWidth: number, viewportHeight: number, cellSize = 16): void {
    if (this.disposed || viewportWidth <= 0 || viewportHeight <= 0) return;

    const gl = this.gl;
    gl.useProgram(this.checkerProgram);
    gl.uniform1i(this.checkerLocs.flipY, 0);
    gl.uniform4f(this.checkerLocs.uvRect, 0, 0, 1, 1);
    gl.uniform1f(this.checkerLocs.cellSize, Math.max(2, cellSize));
    // Neutral subtle transparency checkerboard (premultiplied alpha = 1)
    gl.uniform4f(this.checkerLocs.colorA, 0.16, 0.17, 0.2, 1.0);
    gl.uniform4f(this.checkerLocs.colorB, 0.22, 0.23, 0.27, 1.0);

    gl.bindVertexArray(this.fullscreenVao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    gl.deleteProgram(this.texProgram);
    gl.deleteProgram(this.fsProgram);
    gl.deleteProgram(this.gradProgram);
    gl.deleteProgram(this.checkerProgram);
    gl.deleteVertexArray(this.dynamicVao);
    gl.deleteBuffer(this.dynamicVbo);
    gl.deleteVertexArray(this.fullscreenVao);
    gl.deleteBuffer(this.fullscreenVbo);
  }

  private uploadQuadVertices(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
  ): void {
    const v = this.vertexScratch;
    // Triangle strip: TL, TR, BL, BR
    v[0] = x0; v[1] = y0; v[2] = u0; v[3] = v0;
    v[4] = x1; v[5] = y0; v[6] = u1; v[7] = v0;
    v[8] = x0; v[9] = y1; v[10] = u0; v[11] = v1;
    v[12] = x1; v[13] = y1; v[14] = u1; v[15] = v1;

    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, v);
  }
}
