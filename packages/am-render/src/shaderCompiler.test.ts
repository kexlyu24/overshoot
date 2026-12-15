import { describe, expect, it, vi } from 'vitest';
import {
  transformToMatrix,
  type AmBlendingMode,
  type AmEvaluatedTransform,
  type AmLayer,
  type AmSceneMeta,
  type Matrix3x3,
} from '@web-motion/am-core';
import {
  EffectCatalogRegistry,
  NATIVE_BLEND_MODES,
  SHADER_BLEND_MODE_MAP,
  normalizeShapeId,
} from './catalog.js';
import {
  computeLayerSpaceMatrices,
  computeOverdrawMatrices,
  edgeDecorationsToSyntheticEffects,
  estimateLayerLocalBounds,
} from './gl/effectRunner.js';
import { createOverdrawViewport, getEffectOverdrawConfig } from './renderer.js';
import { FboPool } from './gl/fboPool.js';
import { computeCropQuad } from './gl/quad.js';
import {
  AC_BUILTIN_UNIFORM_NAMES,
  transpileAmShaderToWebGL2,
} from './gl/shaderCompiler.js';
import {
  JsEffectSandbox,
  amSimplexNoise,
  amTriangle,
} from './script/jsSandbox.js';
import type { EffectCatalog } from './types.js';

const fsSpec: string = 'node:fs';
const pathSpec: string = 'node:path';
const urlSpec: string = 'node:url';

const fs = (await import(fsSpec)) as {
  existsSync(p: string): boolean;
  readFileSync(p: string, enc: 'utf8'): string;
};
const path = (await import(pathSpec)) as {
  dirname(p: string): string;
  resolve(...paths: string[]): string;
};
const url = (await import(urlSpec)) as {
  fileURLToPath(u: string): string;
};

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');
const CATALOG_PATH = path.resolve(REPO_ROOT, 're/generated/effects-catalog.json');
const BUILTINS_PATH = path.resolve(REPO_ROOT, 're/generated/effect-builtins.json');
const HAS_CATALOG = fs.existsSync(CATALOG_PATH) && fs.existsSync(BUILTINS_PATH);

function stripGlslComments(src: string): string {
  return src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

const ALLOWED_AC_IDENTIFIERS = new Set<string>([
  ...AC_BUILTIN_UNIFORM_NAMES,
  'acScreenNorm',
  'acLayerNorm',
  'ac_internal_position',
  'ac_internal_texcoord',
  'ac_fragColor',
  'ac_safe_pow',
  'ac_safe_smoothstep',
  'acLTS', // local function parameter in hex/lightning shaders
]);

function makeDummyScene(): AmSceneMeta {
  return {
    title: 'Test',
    width: 1080,
    height: 1920,
    fps: 60,
    fphs: 6000,
    totalTime: 4000,
    bgcolor: '#ff000000',
    bgcolorRgba: { r: 0, g: 0, b: 0, a: 1 },
  };
}

function makeDummyTransform(): AmEvaluatedTransform {
  return {
    location: { x: 540, y: 960, z: 0 },
    pivot: { x: 0, y: 0 },
    rotation: 0,
    scale: { x: 1, y: 1 },
    skew: { x: 0, y: 0 },
    opacity: 1,
    size: 1,
    orientation: 0,
  };
}

function makeDummyLayer(): AmLayer {
  return {
    tag: 'shape',
    id: '1',
    startTime: 0,
    endTime: 4000,
    transform: {
      location: { value: { x: 540, y: 960, z: 0 }, keyframes: [], keyed: false },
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
    text: {
      content: 'Hello World 123',
      fontSize: 32,
      font: 'sans-serif',
      wrapWidth: 512,
      align: 'center',
    },
  };
}

describe('catalog, fboPool, crop geometry, edge decorations, and sandbox primitives', () => {
  it('maps all 5 native and 24 shader blend modes cleanly', () => {
    expect(NATIVE_BLEND_MODES.size).toBe(5);
    expect(Object.keys(SHADER_BLEND_MODE_MAP)).toHaveLength(24);
    for (const mode of NATIVE_BLEND_MODES) {
      expect(SHADER_BLEND_MODE_MAP[mode]).toBeUndefined();
    }
    const registry = new EffectCatalogRegistry();
    expect(registry.isShaderBlendMode('normal')).toBe(false);
    expect(registry.isShaderBlendMode('screen')).toBe(false);
    expect(registry.isShaderBlendMode('multiply')).toBe(true);
    expect(registry.getBlendEffectId('multiply')).toBe('com.alightcreative.blend.colormultiply');
    expect(registry.getBlendEffectId('linear-dodge')).toBe('com.alightcreative.blend.lineardodge');
  });

  it('normalizes live shape IDs', () => {
    expect(normalizeShapeId('.rect')).toBe('com.alightcreative.shapes.rect');
    expect(normalizeShapeId('.circle')).toBe('com.alightcreative.shapes.circle');
    expect(normalizeShapeId('.callout.roundrect')).toBe('com.alightcreative.shapes.callout.roundrect');
    expect(normalizeShapeId('rect')).toBe('com.alightcreative.shapes.rect');
    expect(normalizeShapeId('com.alightcreative.shapes.star')).toBe('com.alightcreative.shapes.star');
  });

  it('pools, clamps, and disposes FBO targets cleanly', () => {
    let texId = 0;
    let fboId = 0;
    const deletedTextures: unknown[] = [];
    const deletedFbos: unknown[] = [];
    const mockGl = {
      MAX_TEXTURE_SIZE: 0x0d33,
      FRAMEBUFFER_BINDING: 0x8ca6,
      TEXTURE_BINDING_2D: 0x8069,
      TEXTURE_2D: 0x0de1,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      CLAMP_TO_EDGE: 0x812f,
      RGBA8: 0x8058,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      FRAMEBUFFER: 0x8d40,
      COLOR_ATTACHMENT0: 0x8ce0,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      getParameter: (p: number) => (p === 0x0d33 ? 8192 : null),
      createTexture: () => ({ id: ++texId }),
      createFramebuffer: () => ({ id: ++fboId }),
      bindTexture: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      bindFramebuffer: () => {},
      framebufferTexture2D: () => {},
      checkFramebufferStatus: () => 0x8cd5,
      deleteTexture: (t: unknown) => deletedTextures.push(t),
      deleteFramebuffer: (f: unknown) => deletedFbos.push(f),
    } as unknown as WebGL2RenderingContext;

    const pool = new FboPool(mockGl, 2048);
    const a = pool.acquire(1080, 1920);
    expect(a.width).toBe(1080);
    expect(a.height).toBe(1920);

    // Clamps to maxTextureSize
    const clamped = pool.acquire(5000, 3000);
    expect(clamped.width).toBe(2048);
    expect(clamped.height).toBe(2048);

    // Reuses released target of same dimensions
    pool.release(a);
    const reused = pool.acquire(1080, 1920);
    expect(reused).toBe(a);
    expect(texId).toBe(2);

    pool.release(reused);
    pool.clearUnused();
    expect(deletedTextures).toHaveLength(1);
    expect(deletedFbos).toHaveLength(1);

    // Dispose cleans up still-checked-out targets too
    pool.dispose();
    expect(deletedTextures).toHaveLength(2);
    expect(deletedFbos).toHaveLength(2);
  });

  it('frees idle FBOs of sizes that are not reused within a few frames', () => {
    let texId = 0;
    const deleted = new Set<unknown>();
    const mockGl = {
      MAX_TEXTURE_SIZE: 0x0d33,
      FRAMEBUFFER_COMPLETE: 0x8cd5,
      getParameter: (p: number) => (p === 0x0d33 ? 8192 : null),
      createTexture: () => ({ id: ++texId }),
      createFramebuffer: () => ({}),
      bindTexture: () => {},
      texParameteri: () => {},
      texImage2D: () => {},
      bindFramebuffer: () => {},
      framebufferTexture2D: () => {},
      checkFramebufferStatus: () => 0x8cd5,
      deleteTexture: (t: unknown) => deleted.add(t),
      deleteFramebuffer: () => {},
    } as unknown as WebGL2RenderingContext;

    const pool = new FboPool(mockGl, 4096);
    // Animated pre-comp: the nested FBO grows by 2 px every frame, plus a steady comp FBO
    const created: unknown[] = [];
    for (let frame = 0; frame < 100; frame++) {
      const comp = pool.acquire(1080, 1920);
      const nested = pool.acquire(1080 + frame * 2, 1920 + frame * 2);
      created.push(nested.texture);
      pool.release(nested);
      pool.release(comp);
      pool.endFrame();
    }
    // Stale sizes are freed; only the last few frames' nested FBOs stay idle
    const stillAlive = created.filter((t) => !deleted.has(t));
    expect(stillAlive.length).toBeLessThanOrEqual(3);
    // The size reused every frame is never recreated
    expect(texId).toBe(1 + 100);
    const comp = pool.acquire(1080, 1920);
    expect(deleted.has(comp.texture)).toBe(false);
  });

  it('computes exact stretch / fill / fit crop quads (F/TQ.java)', () => {
    const bounds = { left: 0, top: 0, right: 100, bottom: 100 };
    const stretch = computeCropQuad(bounds, 'stretch', 2.0);
    expect(stretch.bounds).toEqual(bounds);
    expect(stretch.uv).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });

    const fillWide = computeCropQuad(bounds, 'fill', 2.0);
    expect(fillWide.bounds).toEqual(bounds);
    expect(fillWide.uv.left).toBeCloseTo(0.25, 6);
    expect(fillWide.uv.right).toBeCloseTo(0.75, 6);
    expect(fillWide.uv.top).toBeCloseTo(0, 6);
    expect(fillWide.uv.bottom).toBeCloseTo(1, 6);

    const fillTall = computeCropQuad(bounds, 'fill', 0.5);
    expect(fillTall.uv.top).toBeCloseTo(0.25, 6);
    expect(fillTall.uv.bottom).toBeCloseTo(0.75, 6);

    const fitWide = computeCropQuad(bounds, 'fit', 2.0);
    expect(fitWide.bounds.left).toBeCloseTo(0, 6);
    expect(fitWide.bounds.right).toBeCloseTo(100, 6);
    expect(fitWide.bounds.top).toBeCloseTo(25, 6);
    expect(fitWide.bounds.bottom).toBeCloseTo(75, 6);
    expect(fitWide.uv).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
  });

  it('converts edge decorations to AM internal synthetic effects (AbstractC3854p.R2g)', () => {
    const red = { r: 1, g: 0, b: 0, a: 1 };
    const black = { r: 0, g: 0, b: 0, a: 1 };

    const single = edgeDecorationsToSyntheticEffects([
      { kind: 'border', enabled: true, direction: 'inside', size: 6, color: red, alpha: 1, offset: { x: 0, y: 0 } },
      { kind: 'shadow', enabled: true, direction: 'outside', size: 12, color: black, alpha: 0.7, offset: { x: 4, y: 8 } },
      { kind: 'shadow', enabled: true, direction: 'inside', size: 10, color: black, alpha: 1, offset: { x: 0, y: 0 } },
      { kind: 'glow', enabled: true, direction: 'outside', size: 10, color: red, alpha: 1, offset: { x: 0, y: 0 } },
    ]);
    expect(single.map((e) => e.id)).toEqual([
      'com.alightcreative.internal.border-inside',
      'com.alightcreative.internal.shadow',
    ]);
    expect(single[0]!.params.b0size).toBe(6);
    expect(single[1]!.params).toMatchObject({ sigma: 12, alpha: 0.7, sdx: 4, sdy: 8 });

    const mkBorder = (dir: 'inside' | 'outside' | 'centered', size: number) => ({
      kind: 'border' as const,
      enabled: true,
      direction: dir,
      size,
      color: red,
      alpha: 1,
      offset: { x: 0, y: 0 },
    });
    const two = edgeDecorationsToSyntheticEffects([mkBorder('outside', 4), mkBorder('inside', 9)]);
    expect(two[0]!.id).toBe('com.alightcreative.internal.border-two');
    expect(two[0]!.params.maxsize).toBe(9);
    expect(two[0]!.params.b0direction).toBe(1);
    expect(two[0]!.params.b1direction).toBe(-1);

    expect(
      edgeDecorationsToSyntheticEffects([mkBorder('outside', 2), mkBorder('inside', 4), mkBorder('centered', 6)])[0]!.id,
    ).toBe('com.alightcreative.internal.border-three');
    expect(
      edgeDecorationsToSyntheticEffects([
        mkBorder('outside', 2),
        mkBorder('inside', 4),
        mkBorder('centered', 6),
        mkBorder('outside', 8),
      ])[0]!.id,
    ).toBe('com.alightcreative.internal.border');

    expect(
      edgeDecorationsToSyntheticEffects([mkBorder('centered', 5)], { skipCenteredBorder: true }),
    ).toEqual([]);
  });

  it('matches AM triangle wave and deterministic SimplexNoise', () => {
    expect(amTriangle(0)).toBeCloseTo(0, 6);
    expect(amTriangle(0.25)).toBeCloseTo(1, 6);
    expect(amTriangle(0.5)).toBeCloseTo(0, 6);
    expect(amTriangle(0.75)).toBeCloseTo(-1, 6);
    expect(amTriangle(1.0)).toBeCloseTo(0, 6);
    expect(amTriangle(-0.25)).toBeCloseTo(-1, 6);

    const n2 = amSimplexNoise(1.23, 4.56);
    const n3 = amSimplexNoise(0.5, 1.5, 2.5);
    const n4 = amSimplexNoise(0.1, 0.2, 0.3, 0.4);
    expect(Number.isFinite(n2) && Math.abs(n2) <= 1.05).toBe(true);
    expect(Number.isFinite(n3) && Math.abs(n3) <= 1.05).toBe(true);
    expect(Number.isFinite(n4) && Math.abs(n4) <= 1.05).toBe(true);
    expect(amSimplexNoise(1.23, 4.56)).toBe(n2);
  });

  it('uses AM 200x200 default bounds for scaled shapes so RGB Split / Tiles do not over-scale', () => {
    const defaultRectLayer: AmLayer = {
      id: '101',
      tag: 'shape',
      label: 'Adjustment Shape',
      shapeType: '.rect',
      startTime: 0,
      endTime: 3000,
      hidden: false,
      blending: 'normal',
      clippingMask: false,
      transform: {} as AmLayer['transform'],
      effects: [],
      effectIds: [],
      edgeDecorations: [],
      shapeProperties: {},
    };

    const bounds = estimateLayerLocalBounds(defaultRectLayer, 1080, 1920);
    expect(bounds).toEqual({ left: -100, top: -100, right: 100, bottom: 100 });

    // A 200x200 default rect scaled (5.4, 9.6) fills 1080x1920 -> acLayerToScreen must be identity
    const tf: AmEvaluatedTransform = {
      location: { x: 540, y: 960, z: 0 },
      pivot: { x: 0, y: 0 },
      rotation: 0,
      scale: { x: 5.4, y: 9.6 },
      skew: { x: 0, y: 0 },
      size: 1,
      orientation: 0,
      opacity: 1,
    };
    const { l2s, s2l } = computeLayerSpaceMatrices(bounds, transformToMatrix(tf), 1080, 1920);

    const applyMat3 = (m: Matrix3x3, x: number, y: number): [number, number] => [
      m[0] * x + m[1] * y + m[2],
      m[3] * x + m[4] * y + m[5],
    ];

    // RGB Split strength = 0.06 -> adjStrength = 0.0075 in acLayerNorm must map to 0.0075 in acScreenNorm (~8.1px), NOT 0.0405 (~44px)
    const [midX, midY] = applyMat3(l2s, 0.5, 0.5);
    const [highX, highY] = applyMat3(l2s, 0.5 + 0.06 / 8.0, 0.5);
    expect(midX).toBeCloseTo(0.5, 6);
    expect(midY).toBeCloseTo(0.5, 6);
    expect(highX - midX).toBeCloseTo(0.0075, 6);
    expect(highY - midY).toBeCloseTo(0, 6);

    // Screen corners map cleanly to layer [0..1] for Tiles
    const [blX, blY] = applyMat3(s2l, 0, 0);
    const [trX, trY] = applyMat3(s2l, 1, 1);
    expect(blX).toBeCloseTo(0, 6);
    expect(blY).toBeCloseTo(0, 6);
    expect(trX).toBeCloseTo(1, 6);
    expect(trY).toBeCloseTo(1, 6);
  });

  it('computes exact symmetric overdraw viewports and inverse acTransform / acVtoRSpace matrices', () => {
    const applyMat3 = (m: Matrix3x3, x: number, y: number): [number, number] => [
      m[0] * x + m[1] * y + m[2],
      m[3] * x + m[4] * y + m[5],
    ];

    // Zero overdraw -> identity
    const zero = createOverdrawViewport(1080, 1920, 1080, 1920, 0, 4096);
    expect(zero.fboW).toBe(1080);
    expect(zero.fboH).toBe(1920);
    expect(zero.viewport.contentUv).toEqual({ left: 0, top: 0, right: 1, bottom: 1 });
    const zeroMats = computeOverdrawMatrices(zero.viewport);
    expect(zeroMats.acTransform).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(zeroMats.acVtoRSpace).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);

    // 35% overdraw for Tiles + Wave Warp on 1080x1920
    const od = createOverdrawViewport(1080, 1920, 1080, 1920, 0.35, 4096);
    expect(od.fboW).toBe(1836);
    expect(od.fboH).toBe(3264);
    expect(od.viewport.viewWidth).toBe(1080);
    expect(od.viewport.viewHeight).toBe(1920);
    expect(od.viewport.marginX).toBeCloseTo(0.35, 6);
    expect(od.viewport.marginY).toBeCloseTo(0.35, 6);

    const { acTransform, acVtoRSpace } = computeOverdrawMatrices(od.viewport);
    // FBO texcoord [0..1] -> virtual acScreenNorm [-0.35..1.35]
    expect(applyMat3(acTransform, 0, 0)[0]).toBeCloseTo(-0.35, 6);
    expect(applyMat3(acTransform, 1, 1)[0]).toBeCloseTo(1.35, 6);
    expect(applyMat3(acTransform, 0.5, 0.5)).toEqual([0.5, 0.5]);

    // Visible screen [0..1] -> exact contentUv sub-rectangle inside overdraw FBO
    const [uMin, vMin] = applyMat3(acVtoRSpace, 0, 0);
    const [uMax, vMax] = applyMat3(acVtoRSpace, 1, 1);
    expect(uMin).toBeCloseTo(od.viewport.contentUv.left, 6);
    expect(vMin).toBeCloseTo(od.viewport.contentUv.top, 6);
    expect(uMax).toBeCloseTo(od.viewport.contentUv.right, 6);
    expect(vMax).toBeCloseTo(od.viewport.contentUv.bottom, 6);

    // Wave Warp sampling 12% off left edge (-0.12) stays well inside overdraw FBO [0..1]
    const [warpedU] = applyMat3(acVtoRSpace, -0.12, 0.5);
    expect(warpedU).toBeGreaterThan(0.1);
    expect(warpedU).toBeLessThan(od.viewport.contentUv.left);

    // 4K export clamped by maxTextureSize=4096 keeps exact even margins & inverse consistency
    const clamped4k = createOverdrawViewport(1080, 1920, 2160, 3840, 0.35, 4096);
    expect(clamped4k.fboW).toBeLessThanOrEqual(4096);
    expect(clamped4k.fboH).toBeLessThanOrEqual(4096);
    expect((clamped4k.fboW - 2160) % 2).toBe(0);
    expect((clamped4k.fboH - 3840) % 2).toBe(0);
    const clampedMats = computeOverdrawMatrices(clamped4k.viewport);
    const [roundTripX, roundTripY] = applyMat3(
      clampedMats.acTransform,
      ...applyMat3(clampedMats.acVtoRSpace, 0.25, 0.75),
    );
    expect(roundTripX).toBeCloseTo(0.25, 6);
    expect(roundTripY).toBeCloseTo(0.75, 6);
  });

  it('reads overdraw metadata and emits AM-faithful texture2DCv without black UV clipping', () => {
    const baseEntry = {
      file: 'test.xml',
      tags: [],
      internal: false,
      autoTransform: false,
      params: [],
      hasShader: true,
      hasScript: false,
      shaders: [],
      scripts: [],
    };

    expect(
      getEffectOverdrawConfig({
        ...baseEntry,
        id: 'com.alightcreative.effects.tile',
        name: 'Tiles',
        extraAttrs: { overdraw: 'true', 'max-overdraw': '0.5' },
      }),
    ).toEqual({ enabled: true, maxOverdraw: 0.5 });

    expect(
      getEffectOverdrawConfig({
        ...baseEntry,
        id: 'com.alightcreative.effects.darkglow',
        name: 'Dark Glow',
        extraAttrs: { overdraw: 'true', maxOverdraw: '0.1' },
      }),
    ).toEqual({ enabled: true, maxOverdraw: 0.1 });

    expect(
      getEffectOverdrawConfig({
        ...baseEntry,
        id: 'com.alightcreative.effects.hextile',
        name: 'Hexagon Tiling',
        extraAttrs: { overdraw: 'true' },
      }),
    ).toEqual({ enabled: true, maxOverdraw: 0.5 });

    expect(
      getEffectOverdrawConfig({
        ...baseEntry,
        id: 'com.alightcreative.effects.rgbsep',
        name: 'RGB Split',
        extraAttrs: {},
      }),
    ).toEqual({ enabled: false, maxOverdraw: 0 });

    const transpiled = transpileAmShaderToWebGL2(
      {
        ...baseEntry,
        id: 'test.rgbsep',
        name: 'RGB Split',
        extraAttrs: {},
        params: [{ kind: 'texture', id: 'inputImg', srcType: 'content' }],
        shaders: [
          {
            type: 'fragment',
            source: 'void main() { gl_FragColor = texture2DCv(inputImg.texture, acScreenNorm); }',
          },
        ],
      },
      {
        type: 'fragment',
        source: 'void main() { gl_FragColor = texture2DCv(inputImg.texture, acScreenNorm); }',
      },
    );
    expect(transpiled.fragmentSource).toContain('vec2 uv = (vec4(pos.xy, 0.0, 1.0) * acVtoRSpace).xy;');
    expect(transpiled.fragmentSource).not.toContain('if (uv.x < 0.0 || uv.x > 1.0');
  });
});

describe.skipIf(!HAS_CATALOG)('Alight Motion effects catalog transpilation & JS sandbox', () => {
  const catalog: EffectCatalog = HAS_CATALOG
    ? (JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')) as EffectCatalog)
    : { effects: [], shapes: [] };
  const builtins = HAS_CATALOG
    ? (JSON.parse(fs.readFileSync(BUILTINS_PATH, 'utf8')) as {
        sampleCheck: { matched: Array<{ id: string; file: string; hasShader: boolean; hasScript: boolean }> };
      })
    : { sampleCheck: { matched: [] } };

  const registry = new EffectCatalogRegistry(catalog);
  const sandbox = new JsEffectSandbox();

  function assertValidTranspiledShader(effectId: string): void {
    const entry = registry.getEffect(effectId);
    expect(entry, `Missing effect in catalog: ${effectId}`).toBeDefined();
    if (!entry || !entry.hasShader) return;

    const fragShaders = entry.shaders.filter((s) => s.type === 'fragment');
    expect(fragShaders.length).toBeGreaterThan(0);

    for (const shader of fragShaders) {
      const result = transpileAmShaderToWebGL2(entry, shader);

      expect(result.vertexSource.startsWith('#version 300 es')).toBe(true);
      expect(result.fragmentSource.startsWith('#version 300 es')).toBe(true);
      expect(result.fragmentSource).not.toContain('struct AC_ImageInfo');
      expect(result.fragmentSource).toContain('vec4 texture2DCv(');
      expect(result.fragmentSource).toContain('return texture(tex, uv);');
      expect(result.vertexSource).toContain('void vertShaderInit()');

      const cleanVert = stripGlslComments(result.vertexSource);
      const cleanFrag = stripGlslComments(result.fragmentSource);

      // No leftover GLSL ES 1.00 qualifiers or bare gl_FragColor
      expect(/\bvarying\b/.test(cleanVert)).toBe(false);
      expect(/\bvarying\b/.test(cleanFrag)).toBe(false);
      expect(/\battribute\b/.test(cleanVert)).toBe(false);
      expect(/\bgl_FragColor\b/.test(cleanFrag)).toBe(false);

      // No ESSL 3.00 reserved keyword collisions left in code
      expect(/\b(smooth|sample|filter)\b/.test(cleanVert)).toBe(false);
      expect(/\b(smooth|sample|filter)\b/.test(cleanFrag)).toBe(false);

      // No user-defined mat4 inverse(...) colliding with GLSL ES 3.00 built-in inverse()
      expect(/\bmat4\s+inverse\s*\(/.test(cleanVert)).toBe(false);
      expect(/\bmat4\s+inverse\s*\(/.test(cleanFrag)).toBe(false);

      // Every ac* identifier in shader code must be a recognized built-in or mapped helper
      for (const src of [cleanVert, cleanFrag]) {
        const acIds = src.match(/\bac[A-Z_][A-Za-z0-9_]*\b/g) ?? [];
        for (const id of acIds) {
          if (
            id.startsWith('ac_kw_') ||
            id.startsWith('ac_fn_') ||
            id.startsWith('ac_tex_') ||
            id.startsWith('ac_size_')
          ) {
            continue;
          }
          expect(ALLOWED_AC_IDENTIFIERS.has(id), `Unknown ac* identifier "${id}" in ${effectId}`).toBe(true);
        }
      }

      // Every non-UI param in entry.params must be declared as a top-level uniform in fragment shader
      for (const param of result.uniformDefs) {
        const mapped = result.uniformNameMap[param.id] ?? param.id;
        if (param.kind === 'texture') {
          expect(
            new RegExp(`uniform\\s+sampler2D\\s+ac_tex_${mapped}\\s*;`).test(cleanFrag),
            `Missing texture sampler uniform "ac_tex_${mapped}" (from param "${param.id}") in ${effectId}`,
          ).toBe(true);
          expect(
            new RegExp(`uniform\\s+vec2\\s+ac_size_${mapped}\\s*;`).test(cleanFrag),
            `Missing texture size uniform "ac_size_${mapped}" (from param "${param.id}") in ${effectId}`,
          ).toBe(true);
        } else {
          expect(
            new RegExp(`uniform\\s+\\w+\\s+${mapped}\\s*;`).test(cleanFrag),
            `Missing uniform "${mapped}" (from param "${param.id}") in ${effectId}`,
          ).toBe(true);
        }
      }
    }
  }

  it('resolves all 24 shader blend mode effect IDs in the real catalog', () => {
    expect(registry.hasCatalog()).toBe(true);
    for (const [mode, effectId] of Object.entries(SHADER_BLEND_MODE_MAP)) {
      expect(registry.getBlendEffectId(mode as AmBlendingMode)).toBe(effectId);
      const entry = registry.getEffect(effectId!);
      expect(entry, `Blend effect missing for mode "${mode}": ${effectId}`).toBeDefined();
      expect(entry?.hasShader).toBe(true);
    }
  });

  it('transpiles all 23 prstdap-1182 sample effects cleanly to WebGL2', () => {
    const sampleIds = builtins.sampleCheck.matched.map((m) => m.id);
    expect(sampleIds.length).toBe(23);

    let shaderEffectsChecked = 0;
    for (const id of sampleIds) {
      const entry = registry.getEffect(id);
      expect(entry).toBeDefined();
      if (entry?.hasShader) {
        assertValidTranspiledShader(id);
        shaderEffectsChecked++;
      }
    }
    expect(shaderEffectsChecked).toBeGreaterThanOrEqual(18);
  });

  it('transpiles all 24 blend-*.xml shader effects cleanly to WebGL2', () => {
    for (const effectId of Object.values(SHADER_BLEND_MODE_MAP)) {
      assertValidTranspiledShader(effectId!);
    }
  });

  it('transpiles custom vertex+fragment pairs (3D effects) rewriting varying & inverse()', () => {
    const cube2 = registry.getEffect('com.alightcreative.effects.cube2')!;
    const frag = cube2.shaders.find((s) => s.type === 'fragment')!;
    const out = transpileAmShaderToWebGL2(cube2, frag);
    expect(out.usesCustomVertexShader).toBe(true);
    expect(out.vertexSource).toContain('out mat4 invOrient;');
    expect(out.fragmentSource).toContain('in mat4 invOrient;');
    expect(out.vertexSource).toContain('mat4 ac_fn_inverse(');
  });

  it('flattens texture structs and guards pow/smoothstep in exposure, offset, lumakey3, lift, and circularripple2', () => {
    for (const id of [
      'com.alightcreative.effects.exposure',
      'com.alightcreative.effects.offset',
      'com.alightcreative.effects.lumakey3',
      'com.alightcreative.effects.lift',
      'com.alightcreative.effects.circularripple2',
    ]) {
      const entry = registry.getEffect(id)!;
      const frag = entry.shaders.find((s) => s.type === 'fragment')!;
      const out = transpileAmShaderToWebGL2(entry, frag);
      expect(out.fragmentSource).toContain('uniform sampler2D ac_tex_inputImg;');
      expect(out.fragmentSource).toContain('ac_tex_inputImg');
      expect(out.fragmentSource).not.toContain('struct AC_ImageInfo');
      expect(out.fragmentSource).not.toContain('inputImg.tex');
    }

    const exp = registry.getEffect('com.alightcreative.effects.exposure')!;
    const expOut = transpileAmShaderToWebGL2(exp, exp.shaders[0]!);
    expect(expOut.fragmentSource).toContain('ac_safe_pow(');

    const offset = registry.getEffect('com.alightcreative.effects.offset')!;
    const offsetOut = transpileAmShaderToWebGL2(offset, offset.shaders[0]!);
    expect(offsetOut.fragmentSource).toContain('ac_safe_smoothstep(');

    const lift = registry.getEffect('com.alightcreative.effects.lift')!;
    const liftOut = transpileAmShaderToWebGL2(lift, lift.shaders[0]!);
    expect(liftOut.fragmentSource).toContain('uniform sampler2D ac_tex_comp;');
    expect(liftOut.fragmentSource).toContain('ac_tex_comp');
  });

  it('transpiles all 315 catalog effects without crashing or leaving invalid syntax', () => {
    let totalShaders = 0;
    for (const entry of catalog.effects) {
      if (!entry.hasShader) continue;
      assertValidTranspiledShader(entry.id);
      totalShaders += entry.shaders.filter((s) => s.type === 'fragment').length;
    }
    expect(catalog.effects.length).toBe(315);
    expect(totalShaders).toBeGreaterThanOrEqual(280);
  });

  it('executes oscillate3, swing, swing2, randomdisplace, shake2, gaussianblur, and motionblur4 scripts', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const scene = makeDummyScene();
      const layer = makeDummyLayer();

      const makeCtx = (params: Record<string, number | boolean> = {}) => ({
        scene,
        layer,
        transform: makeDummyTransform(),
        timeMs: 1250,
        prevTimeMs: 1233,
        fractionalTime: 0.3125,
        prevFractionalTime: 0.3083,
        params,
        prevParams: params,
      });

      const osc = registry.getEffect('com.alightcreative.effects.oscillate3')!;
      const oscOut = sandbox.runEffectScript(
        osc,
        makeCtx({ angle: 45, freq: 2, mag: 80, phase: 0.1, type: 0, direction: 0 }),
      );
      expect(
        Math.hypot(oscOut.transform.location.x - 540, oscOut.transform.location.y - 960),
      ).toBeGreaterThan(1);

      for (const swingId of ['com.alightcreative.effects.swing', 'com.alightcreative.effects.swing2']) {
        const swing = registry.getEffect(swingId)!;
        const swingOut = sandbox.runEffectScript(
          swing,
          makeCtx({ freq: 1.5, a1: -30, a2: 30, phase: 0.2, type: 0 }),
        );
        expect(Math.abs(swingOut.transform.rotation)).toBeGreaterThan(0.1);
      }

      const randDisp = registry.getEffect('com.alightcreative.effects.randomdisplace')!;
      const randOut = sandbox.runEffectScript(
        randDisp,
        makeCtx({ mag: 100, evol: 1.5, seed: 3, scatter: 0.5 }),
      );
      expect(
        Math.hypot(randOut.transform.location.x - 540, randOut.transform.location.y - 960),
      ).toBeGreaterThan(0.01);

      const gblur = registry.getEffect('com.alightcreative.effects.gaussianblur')!;
      expect(sandbox.runEffectScript(gblur, makeCtx({ strength: 0 })).shaderGroups).toEqual([]);
      expect(sandbox.runEffectScript(gblur, makeCtx({ strength: 0.5 })).shaderGroups).toEqual([0]);

      const mblur = registry.getEffect('com.alightcreative.effects.motionblur4')!;
      expect(
        Array.isArray(
          sandbox.runEffectScript(
            mblur,
            makeCtx({ tune: 1.0, usePos: true, useScale: true, useAngle: true }),
          ).shaderGroups,
        ),
      ).toBe(true);

      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('executes every non-external effect script in the catalog with zero errors', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const scene = makeDummyScene();
      const layer = makeDummyLayer();
      let executed = 0;

      for (const entry of catalog.effects) {
        const hasInlineScript = (entry.scripts ?? []).some(
          (s) => !s.external && s.source.trim().length > 0,
        );
        if (!hasInlineScript) continue;

        const out = sandbox.runEffectScript(entry, {
          scene,
          layer,
          transform: makeDummyTransform(),
          timeMs: 1000,
          prevTimeMs: 983,
          fractionalTime: 0.25,
          prevFractionalTime: 0.2458,
          params: {},
          prevParams: {},
        });
        expect(Number.isFinite(out.transform.location.x)).toBe(true);
        expect(Number.isFinite(out.transform.location.y)).toBe(true);
        expect(Number.isFinite(out.transform.rotation)).toBe(true);
        executed++;
      }
      expect(executed).toBeGreaterThanOrEqual(38);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('evaluates .rect, .circle, .star, .poly, .roundrect and all 20 live shapes with zero errors', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const requiredShapes = ['.rect', '.circle', '.star', '.poly', '.roundrect'];
      for (const shortId of requiredShapes) {
        const shape = registry.getShape(shortId);
        expect(shape, `Missing shape ${shortId}`).toBeDefined();
        const out = sandbox.evaluateLiveShape(shape!, {});
        expect(out, `Null contour output for ${shortId}`).not.toBeNull();
        expect(out!.contours.length).toBeGreaterThan(0);
        expect(out!.contours[0]!.knots.length).toBeGreaterThanOrEqual(3);
        expect(out!.contours[0]!.closed).toBe(true);
      }

      const circleOut = sandbox.evaluateLiveShape(registry.getShape('.circle')!, {
        size: { x: 150, y: 80 },
      });
      expect(circleOut!.contours[0]!.knots).toHaveLength(4);
      expect(circleOut!.contours[0]!.knots[0]!.curveIn).toBeDefined();
      expect(circleOut!.contours[0]!.knots[0]!.curveOut).toBeDefined();
      expect(circleOut!.contours[0]!.knots[0]!.p.y).toBeCloseTo(-80, 6);

      expect(catalog.shapes.length).toBe(20);
      for (const shape of catalog.shapes) {
        const out = sandbox.evaluateLiveShape(shape, {});
        expect(out, `Live shape failed: ${shape.id}`).not.toBeNull();
        expect(out!.contours.length).toBeGreaterThan(0);
        for (const contour of out!.contours) {
          expect(contour.knots.length).toBeGreaterThanOrEqual(2);
          for (const knot of contour.knots) {
            expect(Number.isFinite(knot.p.x) && Number.isFinite(knot.p.y)).toBe(true);
          }
        }
      }
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
