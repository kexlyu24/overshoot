import type {
  AmCBKnot,
  AmDrawingStroke,
  AmEvaluatedContour,
  AmFillType,
  AmGradientValue,
  AmPathStroke,
  AmPropertyValue,
  AmStrokeEnd,
  Rect,
  SolidColor,
  Vec2,
} from '@web-motion/am-core';

const CIRCLE_BEZIER_C = 0.551915024494;
const STROKE_TEARDROP_C = 0.55191505;
const ROUNDRECT_BEZIER_C = 0.552228474;
const ARC_LENGTH_SUBDIVISIONS = 64;

export interface CenteredBorderOptions {
  color: SolidColor;
  size: number;
  alpha?: number;
}

export interface ShapeRasterOptions {
  contours: AmEvaluatedContour[];
  fillType?: AmFillType;
  fillColor?: SolidColor;
  fillGradient?: AmGradientValue;
  stroke?: AmPathStroke;
  strokeColor?: SolidColor;
  strokeWidth?: number;
  centeredBorder?: CenteredBorderOptions;
  /** Render solid white alpha mask (used for MEDIA fill clipping/masking). */
  maskOnly?: boolean;
  opacity?: number;
  progressStart?: number;
  progressEnd?: number;
  /** Resolution multiplier for supersampled vector rasterization (default 1). */
  resolutionScale?: number;
  maxTextureSize?: number;
  cacheKey?: string;
}

export interface RasterizedCanvasResult {
  canvas: HTMLCanvasElement;
  bounds: Rect;
}

export interface RasterizedTextureResult {
  texture: WebGLTexture;
  bounds: Rect;
  pixelWidth: number;
  pixelHeight: number;
}

export interface DrawingTaperOptions {
  start: number;
  end: number;
  squeeze: number;
}

// ---------------------------------------------------------------------------
// Vector & Cubic Bezier Math Helpers
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec2(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

function addVec2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

function subVec2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

function scaleVec2(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

function normalizeVec2(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y);
  if (len <= 1e-8) return { x: 1, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

/** Matches GeometryKt.perpCw: (-y, x) */
function perpCw(v: Vec2): Vec2 {
  return { x: -v.y, y: v.x };
}

/** Matches GeometryKt.perpCCw: (y, -x) */
function perpCCw(v: Vec2): Vec2 {
  return { x: v.y, y: -v.x };
}

function evalCubic1D(a: number, b: number, c: number, d: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * a + 3 * mt * mt * t * b + 3 * mt * t * t * c + t * t * t * d;
}

function evalCubic2D(p0: Vec2, c1: Vec2, c2: Vec2, p1: Vec2, t: number): Vec2 {
  return {
    x: evalCubic1D(p0.x, c1.x, c2.x, p1.x, t),
    y: evalCubic1D(p0.y, c1.y, c2.y, p1.y, t),
  };
}

/** Returns t values in (0, 1) where dB/dt == 0 for 1D cubic Bezier (a, b, c, d). */
function cubicExtremaT(a: number, b: number, c: number, d: number): number[] {
  const qa = 3 * (-a + 3 * b - 3 * c + d);
  const qb = 6 * (a - 2 * b + c);
  const qc = 3 * (b - a);
  const roots: number[] = [];

  if (Math.abs(qa) < 1e-10) {
    if (Math.abs(qb) > 1e-10) {
      const t = -qc / qb;
      if (t > 0 && t < 1) roots.push(t);
    }
    return roots;
  }

  const disc = qb * qb - 4 * qa * qc;
  if (disc < 0) return roots;
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-qb + sqrtDisc) / (2 * qa);
  const t2 = (-qb - sqrtDisc) / (2 * qa);
  if (t1 > 0 && t1 < 1) roots.push(t1);
  if (t2 > 0 && t2 < 1 && Math.abs(t2 - t1) > 1e-10) roots.push(t2);
  return roots;
}

/** Exact de Casteljau subdivision at t in [0, 1]. */
function splitCubicAt(
  p0: Vec2,
  c1: Vec2,
  c2: Vec2,
  p1: Vec2,
  t: number,
): [[Vec2, Vec2, Vec2, Vec2], [Vec2, Vec2, Vec2, Vec2]] {
  const q0 = lerpVec2(p0, c1, t);
  const q1 = lerpVec2(c1, c2, t);
  const q2 = lerpVec2(c2, p1, t);
  const r0 = lerpVec2(q0, q1, t);
  const r1 = lerpVec2(q1, q2, t);
  const s0 = lerpVec2(r0, r1, t);
  return [
    [p0, q0, r0, s0],
    [s0, r1, q2, p1],
  ];
}

/** Extracts the exact sub-curve on [t0, t1] ⊆ [0, 1] via de Casteljau. */
function sliceCubic(
  p0: Vec2,
  c1: Vec2,
  c2: Vec2,
  p1: Vec2,
  t0: number,
  t1: number,
): [Vec2, Vec2, Vec2, Vec2] {
  const clamped0 = clamp(t0, 0, 1);
  const clamped1 = clamp(t1, clamped0, 1);
  if (clamped0 <= 1e-7 && clamped1 >= 1 - 1e-7) {
    return [p0, c1, c2, p1];
  }
  const [left] = splitCubicAt(p0, c1, c2, p1, clamped1);
  if (clamped0 <= 1e-7 || clamped1 <= 1e-7) {
    return left;
  }
  const u = clamp(clamped0 / clamped1, 0, 1);
  const [, sub] = splitCubicAt(left[0], left[1], left[2], left[3], u);
  return sub;
}

interface MeasuredSegment {
  isCubic: boolean;
  p0: Vec2;
  c1: Vec2;
  c2: Vec2;
  p1: Vec2;
  length: number;
  lut: Float64Array | null;
}

function measureSegment(k0: AmCBKnot, k1: AmCBKnot): MeasuredSegment {
  const isCubic = Boolean(k0.curveOut || k1.curveIn);
  const p0 = k0.p;
  const p1 = k1.p;
  if (!isCubic) {
    const length = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    return { isCubic: false, p0, c1: p0, c2: p1, p1, length, lut: null };
  }
  const c1 = k0.curveOut ?? p0;
  const c2 = k1.curveIn ?? p1;
  const lut = new Float64Array(ARC_LENGTH_SUBDIVISIONS + 1);
  let prev = p0;
  let accum = 0;
  lut[0] = 0;
  for (let i = 1; i <= ARC_LENGTH_SUBDIVISIONS; i++) {
    const t = i / ARC_LENGTH_SUBDIVISIONS;
    const cur = evalCubic2D(p0, c1, c2, p1, t);
    accum += Math.hypot(cur.x - prev.x, cur.y - prev.y);
    lut[i] = accum;
    prev = cur;
  }
  return { isCubic: true, p0, c1, c2, p1, length: accum, lut };
}

function tAtDistance(seg: MeasuredSegment, dist: number): number {
  if (seg.length <= 1e-9) return 0;
  if (dist <= 0) return 0;
  if (dist >= seg.length) return 1;
  if (!seg.isCubic || !seg.lut) {
    return clamp(dist / seg.length, 0, 1);
  }
  const lut = seg.lut;
  let lo = 0;
  let hi = ARC_LENGTH_SUBDIVISIONS;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if ((lut[mid] ?? 0) < dist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const d0 = lut[lo] ?? 0;
  const d1 = lut[hi] ?? seg.length;
  const span = d1 - d0;
  const frac = span > 1e-9 ? (dist - d0) / span : 0;
  return clamp((lo + frac) / ARC_LENGTH_SUBDIVISIONS, 0, 1);
}

function rgbaCss(color: SolidColor, opacityMultiplier = 1): string {
  const r = Math.round(clamp(color.r, 0, 1) * 255);
  const g = Math.round(clamp(color.g, 0, 1) * 255);
  const b = Math.round(clamp(color.b, 0, 1) * 255);
  const a = clamp(color.a * opacityMultiplier, 0, 1);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// ---------------------------------------------------------------------------
// Public Geometry & Trimming Functions
// ---------------------------------------------------------------------------

/**
 * Computes tight axis-aligned bounds across all evaluated contours,
 * solving cubic Bezier extrema analytically where handles are present.
 */
export function computeContoursBounds(contours: AmEvaluatedContour[]): Rect {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  const include = (x: number, y: number): void => {
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  };

  for (const contour of contours) {
    const knots = contour.knots;
    const count = knots.length;
    if (count === 0) continue;

    for (let i = 0; i < count; i++) {
      const k = knots[i];
      if (k) include(k.p.x, k.p.y);
    }

    const segCount = contour.closed ? count : count - 1;
    for (let i = 0; i < segCount; i++) {
      const k0 = knots[i];
      const k1 = knots[(i + 1) % count];
      if (!k0 || !k1) continue;
      if (!k0.curveOut && !k1.curveIn) continue;

      const c1 = k0.curveOut ?? k0.p;
      const c2 = k1.curveIn ?? k1.p;

      for (const tx of cubicExtremaT(k0.p.x, c1.x, c2.x, k1.p.x)) {
        const pt = evalCubic2D(k0.p, c1, c2, k1.p, tx);
        include(pt.x, pt.y);
      }
      for (const ty of cubicExtremaT(k0.p.y, c1.y, c2.y, k1.p.y)) {
        const pt = evalCubic2D(k0.p, c1, c2, k1.p, ty);
        include(pt.x, pt.y);
      }
    }
  }

  if (!Number.isFinite(left)) {
    return { left: 0, top: 0, right: 0, bottom: 0 };
  }
  return { left, top, right, bottom };
}

/**
 * Approximates Android PathMeasure total arc length across all contours and
 * trims segments accurately to [startFrac, endFrac] for `drawing.progress`.
 */
export function trimContoursByProgress(
  contours: AmEvaluatedContour[],
  startFrac: number,
  endFrac: number,
): AmEvaluatedContour[] {
  const sFrac = clamp(startFrac, 0, 1);
  const eFrac = clamp(endFrac, 0, 1);
  if (contours.length === 0 || eFrac <= sFrac + 1e-7) {
    return [];
  }
  if (sFrac <= 1e-6 && eFrac >= 1 - 1e-6) {
    return contours.map((c) => ({
      closed: c.closed,
      exclude: c.exclude,
      knots: c.knots.map((k) => ({
        p: { ...k.p },
        curveIn: k.curveIn ? { ...k.curveIn } : undefined,
        curveOut: k.curveOut ? { ...k.curveOut } : undefined,
      })),
    }));
  }

  const measuredContours: Array<{
    contour: AmEvaluatedContour;
    segments: MeasuredSegment[];
    totalLength: number;
  }> = [];

  let grandTotalLength = 0;
  for (const contour of contours) {
    const knots = contour.knots;
    const count = knots.length;
    if (count < 2) continue;
    const segCount = contour.closed ? count : count - 1;
    const segments: MeasuredSegment[] = [];
    let cLen = 0;
    for (let i = 0; i < segCount; i++) {
      const k0 = knots[i];
      const k1 = knots[(i + 1) % count];
      if (!k0 || !k1) continue;
      const seg = measureSegment(k0, k1);
      segments.push(seg);
      cLen += seg.length;
    }
    if (cLen > 1e-9) {
      measuredContours.push({ contour, segments, totalLength: cLen });
      grandTotalLength += cLen;
    }
  }

  if (grandTotalLength <= 1e-9) {
    return [];
  }

  const startDist = sFrac * grandTotalLength;
  const endDist = eFrac * grandTotalLength;
  const out: AmEvaluatedContour[] = [];
  let cursor = 0;

  for (const mc of measuredContours) {
    const contourStart = cursor;
    const contourEnd = cursor + mc.totalLength;
    cursor = contourEnd;

    if (contourEnd <= startDist + 1e-7 || contourStart >= endDist - 1e-7) {
      continue;
    }

    // Entire contour is inside the trim window: preserve closed flag & exact knots
    if (contourStart >= startDist - 1e-6 && contourEnd <= endDist + 1e-6) {
      out.push({
        closed: mc.contour.closed,
        exclude: mc.contour.exclude,
        knots: mc.contour.knots.map((k) => ({
          p: { ...k.p },
          curveIn: k.curveIn ? { ...k.curveIn } : undefined,
          curveOut: k.curveOut ? { ...k.curveOut } : undefined,
        })),
      });
      continue;
    }

    // Partially trimmed contour -> emits open contour with exact sliced cubic Bezier segments
    const knots: AmCBKnot[] = [];
    let segCursor = contourStart;

    for (const seg of mc.segments) {
      const segStart = segCursor;
      const segEnd = segCursor + seg.length;
      segCursor = segEnd;

      if (seg.length <= 1e-9) continue;
      if (segEnd <= startDist + 1e-7 || segStart >= endDist - 1e-7) continue;

      const localStart = clamp(startDist - segStart, 0, seg.length);
      const localEnd = clamp(endDist - segStart, 0, seg.length);
      if (localEnd <= localStart + 1e-7) continue;

      const t0 = tAtDistance(seg, localStart);
      const t1 = tAtDistance(seg, localEnd);

      if (!seg.isCubic) {
        const a = lerpVec2(seg.p0, seg.p1, t0);
        const b = lerpVec2(seg.p0, seg.p1, t1);
        if (knots.length === 0) {
          knots.push({ p: a });
        }
        knots.push({ p: b });
      } else {
        const [sp0, sc1, sc2, sp1] = sliceCubic(seg.p0, seg.c1, seg.c2, seg.p1, t0, t1);
        if (knots.length === 0) {
          knots.push({ p: sp0, curveOut: sc1 });
        } else {
          const prev = knots[knots.length - 1];
          if (prev) {
            prev.curveOut = sc1;
          }
        }
        knots.push({ p: sp1, curveIn: sc2 });
      }
    }

    if (knots.length >= 2) {
      out.push({
        closed: false,
        exclude: mc.contour.exclude,
        knots,
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Builtin Live Shape Fallbacks (matching assets/shapes/*.xml)
// ---------------------------------------------------------------------------

function readNum(
  params: Record<string, AmPropertyValue>,
  key: string,
  fallback: number,
): number {
  const val = params[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function readBool(
  params: Record<string, AmPropertyValue>,
  key: string,
  fallback: boolean,
): boolean {
  const val = params[key];
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    if (val === 'true') return true;
    if (val === 'false') return false;
  }
  if (typeof val === 'number') return val !== 0;
  return fallback;
}

function readVec2(
  params: Record<string, AmPropertyValue>,
  key: string,
  fallback: Vec2,
): Vec2 {
  const val = params[key];
  if (val && typeof val === 'object' && 'x' in val && 'y' in val) {
    const vx = Number((val as Vec2).x);
    const vy = Number((val as Vec2).y);
    return {
      x: Number.isFinite(vx) ? vx : fallback.x,
      y: Number.isFinite(vy) ? vy : fallback.y,
    };
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return { x: val, y: val };
  }
  if (typeof val === 'string') {
    const parts = val.split(',').map((s) => Number(s.trim()));
    if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return { x: parts[0] as number, y: parts[1] as number };
    }
  }
  return fallback;
}

function normalizeShapeId(shapeType: string): string {
  const trimmed = shapeType.trim().toLowerCase();
  const withoutPkg = trimmed.startsWith('com.alightcreative.shapes.')
    ? trimmed.slice('com.alightcreative.shapes.'.length)
    : trimmed;
  return withoutPkg.startsWith('.') ? withoutPkg.slice(1) : withoutPkg;
}

/**
 * Deterministic TypeScript fallbacks for Alight Motion builtin live shapes
 * (matching the exact half-extent coordinate system of assets/shapes/*.xml)
 * used when catalog live-shape JS has not been loaded.
 */
export function buildBuiltinShapeContours(
  shapeType: string,
  params: Record<string, AmPropertyValue>,
): AmEvaluatedContour[] | null {
  const kind = normalizeShapeId(shapeType);

  switch (kind) {
    case 'rect': {
      const size = readVec2(params, 'size', { x: 100, y: 100 });
      const w = size.x;
      const h = size.y;
      return [
        {
          closed: true,
          knots: [
            { p: { x: -w, y: -h } },
            { p: { x: w, y: -h } },
            { p: { x: w, y: h } },
            { p: { x: -w, y: h } },
          ],
        },
      ];
    }

    case 'circle': {
      let w = 100;
      let h = 100;
      if (params.size !== undefined) {
        const size = readVec2(params, 'size', { x: 100, y: 100 });
        w = size.x;
        h = size.y;
      } else if (params.radius !== undefined) {
        const r = readNum(params, 'radius', 100);
        w = r;
        h = r;
      }
      const cw = CIRCLE_BEZIER_C * w;
      const ch = CIRCLE_BEZIER_C * h;
      return [
        {
          closed: true,
          knots: [
            {
              p: { x: 0, y: -h },
              curveIn: { x: -cw, y: -h },
              curveOut: { x: cw, y: -h },
            },
            {
              p: { x: w, y: 0 },
              curveIn: { x: w, y: -ch },
              curveOut: { x: w, y: ch },
            },
            {
              p: { x: 0, y: h },
              curveIn: { x: cw, y: h },
              curveOut: { x: -cw, y: h },
            },
            {
              p: { x: -w, y: 0 },
              curveIn: { x: -w, y: ch },
              curveOut: { x: -w, y: -ch },
            },
          ],
        },
      ];
    }

    case 'roundrect': {
      const size = readVec2(params, 'size', { x: 100, y: 100 });
      const w = Math.abs(size.x);
      const h = Math.abs(size.y);
      const rawR = readNum(params, 'cornerRadius', 25);
      const r = Math.min(Math.max(0, rawR), Math.min(w, h));
      const pointOffs = r * (1 - ROUNDRECT_BEZIER_C);
      return [
        {
          closed: true,
          knots: [
            { p: { x: -w + r, y: -h }, curveIn: { x: -w + pointOffs, y: -h } },
            { p: { x: w - r, y: -h }, curveOut: { x: w - pointOffs, y: -h } },
            { p: { x: w, y: -h + r }, curveIn: { x: w, y: -h + pointOffs } },
            { p: { x: w, y: h - r }, curveOut: { x: w, y: h - pointOffs } },
            { p: { x: w - r, y: h }, curveIn: { x: w - pointOffs, y: h } },
            { p: { x: -w + r, y: h }, curveOut: { x: -w + pointOffs, y: h } },
            { p: { x: -w, y: h - r }, curveIn: { x: -w, y: h - pointOffs } },
            { p: { x: -w, y: -h + r }, curveOut: { x: -w, y: -h + pointOffs } },
          ],
        },
      ];
    }

    case 'triangle': {
      const p1 = readVec2(params, 'p1', { x: -100, y: 100 });
      const p2 = readVec2(params, 'p2', { x: 0, y: -100 });
      const p3 = readVec2(params, 'p3', { x: 100, y: 100 });
      const closed = readBool(params, 'closed', true);
      return [
        {
          closed,
          knots: [{ p: p1 }, { p: p2 }, { p: p3 }],
        },
      ];
    }

    case 'quad': {
      const p1 = readVec2(params, 'p1', { x: -100, y: -100 });
      const p2 = readVec2(params, 'p2', { x: 50, y: -100 });
      const p3 = readVec2(params, 'p3', { x: 100, y: 100 });
      const p4 = readVec2(params, 'p4', { x: -100, y: 100 });
      const closed = readBool(params, 'closed', true);
      return [
        {
          closed,
          knots: [{ p: p1 }, { p: p2 }, { p: p3 }, { p: p4 }],
        },
      ];
    }

    case 'penta': {
      const p1 = readVec2(params, 'p1', { x: -100, y: -100 });
      const p2 = readVec2(params, 'p2', { x: 0, y: -100 });
      const p3 = readVec2(params, 'p3', { x: 0, y: 0 });
      const p4 = readVec2(params, 'p4', { x: 100, y: 100 });
      const p5 = readVec2(params, 'p5', { x: -100, y: 100 });
      const closed = readBool(params, 'closed', true);
      return [
        {
          closed,
          knots: [{ p: p1 }, { p: p2 }, { p: p3 }, { p: p4 }, { p: p5 }],
        },
      ];
    }

    case 'star': {
      const pointCount = Math.max(2, Math.round(readNum(params, 'pointCount', 5)));
      const outerRadius = readNum(params, 'outerRadius', 100);
      const innerRadius = readNum(params, 'innerRadius', 50);
      const offsetAngle = (readNum(params, 'offsetAngle', 0) * Math.PI) / 180;
      const radsPerPoint = (2 * Math.PI) / pointCount;
      const radsPerHalfPoint = radsPerPoint / 2;
      const knots: AmCBKnot[] = [];
      for (let i = 0; i < pointCount; i++) {
        let angle = radsPerPoint * i + Math.PI / 2 + offsetAngle;
        knots.push({
          p: {
            x: outerRadius * Math.cos(angle),
            y: outerRadius * -Math.sin(angle),
          },
        });
        angle += radsPerHalfPoint;
        knots.push({
          p: {
            x: innerRadius * Math.cos(angle),
            y: innerRadius * -Math.sin(angle),
          },
        });
      }
      return [{ closed: true, knots }];
    }

    case 'poly': {
      const sideCount = Math.max(3, Math.round(readNum(params, 'sideCount', 6)));
      const radius = readNum(params, 'radius', 100);
      const offsetAngle = (readNum(params, 'offsetAngle', 0) * Math.PI) / 180;
      const radsPerSide = (2 * Math.PI) / sideCount;
      const knots: AmCBKnot[] = [];
      for (let i = 0; i < sideCount; i++) {
        const angle = radsPerSide * i + Math.PI / 2 + offsetAngle;
        knots.push({
          p: {
            x: radius * Math.cos(angle),
            y: radius * -Math.sin(angle),
          },
        });
      }
      return [{ closed: true, knots }];
    }

    case 'line': {
      const p1 = readVec2(params, 'p1', { x: -100, y: 100 });
      const p2 = readVec2(params, 'p2', { x: 100, y: -100 });
      return [{ closed: false, knots: [{ p: p1 }, { p: p2 }] }];
    }

    case 'arrow': {
      const start = readVec2(params, 'start', { x: 0, y: 0 });
      const end = readVec2(params, 'end', { x: 250, y: -250 });
      const headWidth = readNum(params, 'headWidth', 120);
      const headLength = readNum(params, 'headLength', 130);
      const lineWidth = Math.min(headWidth, readNum(params, 'lineWidth', 40));
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const dlen = Math.hypot(dx, dy);
      if (dlen <= 1e-6) {
        return [{ closed: true, knots: [{ p: start }, { p: end }] }];
      }
      const nx = dx / dlen;
      const ny = dy / dlen;
      const tailLength = dlen - headLength;
      const cwX = -dy / dlen;
      const cwY = dx / dlen;
      const ccwX = dy / dlen;
      const ccwY = -dx / dlen;
      return [
        {
          closed: true,
          knots: [
            { p: { x: start.x + cwX * lineWidth, y: start.y + cwY * lineWidth } },
            { p: { x: start.x + ccwX * lineWidth, y: start.y + ccwY * lineWidth } },
            {
              p: {
                x: start.x + ccwX * lineWidth + nx * tailLength,
                y: start.y + ccwY * lineWidth + ny * tailLength,
              },
            },
            {
              p: {
                x: start.x + ccwX * headWidth + nx * tailLength,
                y: start.y + ccwY * headWidth + ny * tailLength,
              },
            },
            { p: { x: end.x, y: end.y } },
            {
              p: {
                x: start.x + cwX * headWidth + nx * tailLength,
                y: start.y + cwY * headWidth + ny * tailLength,
              },
            },
            {
              p: {
                x: start.x + cwX * lineWidth + nx * tailLength,
                y: start.y + cwY * lineWidth + ny * tailLength,
              },
            },
          ],
        },
      ];
    }

    case 'wideline': {
      const start = readVec2(params, 'start', { x: 0, y: 0 });
      const end = readVec2(params, 'end', { x: 250, y: -250 });
      const lineWidth = readNum(params, 'lineWidth', 40);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const dlen = Math.hypot(dx, dy);
      if (dlen <= 1e-6) return [{ closed: true, knots: [{ p: start }] }];
      const cwX = -dy / dlen;
      const cwY = dx / dlen;
      return [
        {
          closed: true,
          knots: [
            { p: { x: start.x + cwX * lineWidth, y: start.y + cwY * lineWidth } },
            { p: { x: start.x - cwX * lineWidth, y: start.y - cwY * lineWidth } },
            { p: { x: end.x - cwX * lineWidth, y: end.y - cwY * lineWidth } },
            { p: { x: end.x + cwX * lineWidth, y: end.y + cwY * lineWidth } },
          ],
        },
      ];
    }

    case 'plus': {
      const size = readVec2(params, 'size', { x: 100, y: 100 });
      const stem = clamp(readNum(params, 'stemSize', 50), 0, Math.min(Math.abs(size.x), Math.abs(size.y)));
      const w = size.x;
      const h = size.y;
      return [
        {
          closed: true,
          knots: [
            { p: { x: -stem, y: -h } },
            { p: { x: stem, y: -h } },
            { p: { x: stem, y: -stem } },
            { p: { x: w, y: -stem } },
            { p: { x: w, y: stem } },
            { p: { x: stem, y: stem } },
            { p: { x: stem, y: h } },
            { p: { x: -stem, y: h } },
            { p: { x: -stem, y: stem } },
            { p: { x: -w, y: stem } },
            { p: { x: -w, y: -stem } },
            { p: { x: -stem, y: -stem } },
          ],
        },
      ];
    }

    case 'arc':
    case 'pie': {
      const startDeg = readNum(params, 'startAngle', kind === 'pie' ? 45 : 0);
      const endDeg = readNum(params, 'endAngle', 90);
      const radius = readNum(params, 'radius', 100);
      const closed = kind === 'pie' ? true : readBool(params, 'closed', false);
      const startRad = ((startDeg - 90) * Math.PI) / 180;
      const endRad = ((endDeg - 90) * Math.PI) / 180;
      const sweep = endRad - startRad;
      const steps = Math.max(4, Math.ceil(Math.abs(sweep) / (Math.PI / 8)));
      const knots: AmCBKnot[] = [];
      if (kind === 'pie') {
        knots.push({ p: { x: 0, y: 0 } });
      }
      for (let i = 0; i <= steps; i++) {
        const a = startRad + (sweep * i) / steps;
        knots.push({ p: { x: Math.cos(a) * radius, y: Math.sin(a) * radius } });
      }
      return [{ closed, knots }];
    }

    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Canvas2D Contour Drawing & 13 StrokeEnd Markers
// ---------------------------------------------------------------------------

/** Returns 'evenodd' when any contour is marked as an exclusion hole. */
export function getContoursFillRule(contours: AmEvaluatedContour[]): CanvasFillRule {
  for (const c of contours) {
    if (c.exclude) return 'evenodd';
  }
  return 'nonzero';
}

/**
 * Traces all evaluated contours into a Canvas2D path, respecting absolute
 * `curveOut`/`curveIn` cubic Bezier control points and `closed` flags.
 */
export function drawContoursToContext(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  contours: AmEvaluatedContour[],
): void {
  ctx.beginPath();

  for (const contour of contours) {
    const knots = contour.knots;
    const count = knots.length;
    if (count === 0) continue;
    const first = knots[0];
    if (!first) continue;

    ctx.moveTo(first.p.x, first.p.y);

    const segCount = contour.closed ? count : count - 1;
    for (let i = 0; i < segCount; i++) {
      const k0 = knots[i];
      const k1 = knots[(i + 1) % count];
      if (!k0 || !k1) continue;

      if (!k0.curveOut && !k1.curveIn) {
        ctx.lineTo(k1.p.x, k1.p.y);
      } else {
        const c1 = k0.curveOut ?? k0.p;
        const c2 = k1.curveIn ?? k1.p;
        ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, k1.p.x, k1.p.y);
      }
    }

    if (contour.closed) {
      ctx.closePath();
    }
  }
}

function getContourStartPosTan(contour: AmEvaluatedContour): { pos: Vec2; tan: Vec2 } | null {
  const knots = contour.knots;
  if (knots.length < 2) return null;
  const k0 = knots[0];
  const k1 = knots[1];
  if (!k0 || !k1) return null;

  let dx = k1.p.x - k0.p.x;
  let dy = k1.p.y - k0.p.y;
  if (k0.curveOut || k1.curveIn) {
    const c1 = k0.curveOut ?? k0.p;
    const c2 = k1.curveIn ?? k1.p;
    dx = c1.x - k0.p.x;
    dy = c1.y - k0.p.y;
    if (Math.hypot(dx, dy) <= 1e-5) {
      dx = c2.x - k0.p.x;
      dy = c2.y - k0.p.y;
    }
    if (Math.hypot(dx, dy) <= 1e-5) {
      dx = k1.p.x - k0.p.x;
      dy = k1.p.y - k0.p.y;
    }
  }
  if (Math.hypot(dx, dy) <= 1e-7) return null;
  return { pos: k0.p, tan: normalizeVec2({ x: dx, y: dy }) };
}

function getContourEndPosTan(contour: AmEvaluatedContour): { pos: Vec2; tan: Vec2 } | null {
  const knots = contour.knots;
  if (knots.length < 2) return null;
  const k0 = knots[knots.length - 2];
  const k1 = knots[knots.length - 1];
  if (!k0 || !k1) return null;

  let dx = k1.p.x - k0.p.x;
  let dy = k1.p.y - k0.p.y;
  if (k0.curveOut || k1.curveIn) {
    const c1 = k0.curveOut ?? k0.p;
    const c2 = k1.curveIn ?? k1.p;
    dx = k1.p.x - c2.x;
    dy = k1.p.y - c2.y;
    if (Math.hypot(dx, dy) <= 1e-5) {
      dx = k1.p.x - c1.x;
      dy = k1.p.y - c1.y;
    }
    if (Math.hypot(dx, dy) <= 1e-5) {
      dx = k1.p.x - k0.p.x;
      dy = k1.p.y - k0.p.y;
    }
  }
  if (Math.hypot(dx, dy) <= 1e-7) return null;
  return { pos: k1.p, tan: normalizeVec2({ x: dx, y: dy }) };
}

/**
 * Draws one of the 13 Alight Motion `StrokeEnd` markers matching `StrokeKt.drawStrokeEnd`.
 */
function drawSingleStrokeEnd(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pos: Vec2,
  tan: Vec2,
  size: number,
  style: AmStrokeEnd,
): void {
  if (style === 'none' || size <= 1e-6) return;

  const t = scaleVec2(tan, size);
  const t2 = scaleVec2(t, 2);
  const t3 = scaleVec2(t, 3);
  const cw = scaleVec2(perpCw(tan), size);
  const ccw = scaleVec2(perpCCw(tan), size);

  ctx.beginPath();

  switch (style) {
    case 'arrow': {
      // Open chevron: (pos - tan*s - cw*s) -> pos -> (pos - tan*s - ccw*s)
      const pA = subVec2(subVec2(pos, t), cw);
      const pB = subVec2(subVec2(pos, t), ccw);
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pos.x, pos.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      return;
    }

    case 'tline': {
      const pA = subVec2(pos, cw);
      const pB = subVec2(pos, ccw);
      ctx.moveTo(pA.x, pA.y);
      ctx.lineTo(pB.x, pB.y);
      ctx.stroke();
      return;
    }

    case 'square':
    case 'filledSquare': {
      const p1 = addVec2(pos, cw);
      const p2 = addVec2(p1, t2);
      const p3 = addVec2(addVec2(pos, ccw), t2);
      const p4 = addVec2(pos, ccw);
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.lineTo(p4.x, p4.y);
      ctx.closePath();
      if (style === 'filledSquare') ctx.fill();
      else ctx.stroke();
      return;
    }

    case 'diamond':
    case 'filledDiamond': {
      const p1 = addVec2(addVec2(pos, cw), t);
      const p2 = addVec2(pos, t2);
      const p3 = addVec2(addVec2(pos, ccw), t);
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
      if (style === 'filledDiamond') ctx.fill();
      else ctx.stroke();
      return;
    }

    case 'hollowTeardrop':
    case 'filledTeardrop': {
      // Exact 4 cubic Bezier segments from StrokeKt.drawStrokeEnd using C = 0.55191505
      const pCw = addVec2(addVec2(pos, cw), t2);
      const pCCw = addVec2(addVec2(pos, ccw), t2);
      const pTip = addVec2(pos, t3);
      const tC = scaleVec2(t, STROKE_TEARDROP_C);
      const cwC = scaleVec2(cw, STROKE_TEARDROP_C);
      const ccwC = scaleVec2(ccw, STROKE_TEARDROP_C);

      const c1b = subVec2(pCw, tC);
      const c2a = addVec2(pCw, tC);
      const c2b = addVec2(pTip, cwC);
      const c3a = addVec2(pTip, ccwC);
      const c3b = addVec2(pCCw, tC);
      const c4a = subVec2(pCCw, tC);

      ctx.moveTo(pos.x, pos.y);
      ctx.bezierCurveTo(pos.x, pos.y, c1b.x, c1b.y, pCw.x, pCw.y);
      ctx.bezierCurveTo(c2a.x, c2a.y, c2b.x, c2b.y, pTip.x, pTip.y);
      ctx.bezierCurveTo(c3a.x, c3a.y, c3b.x, c3b.y, pCCw.x, pCCw.y);
      ctx.bezierCurveTo(c4a.x, c4a.y, pos.x, pos.y, pos.x, pos.y);
      ctx.closePath();
      if (style === 'filledTeardrop') ctx.fill();
      else ctx.stroke();
      return;
    }

    case 'hollowCircle':
    case 'filledCircle': {
      const center = addVec2(pos, t);
      ctx.arc(center.x, center.y, size, 0, Math.PI * 2);
      if (style === 'filledCircle') ctx.fill();
      else ctx.stroke();
      return;
    }

    case 'hollowArrow':
    case 'filledArrow': {
      const p1 = addVec2(pos, cw);
      const p2 = addVec2(pos, t2);
      const p3 = addVec2(pos, ccw);
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p3.x, p3.y);
      ctx.closePath();
      if (style === 'filledArrow') ctx.fill();
      else ctx.stroke();
      return;
    }
  }
}

/**
 * Draws a `<path-stroke>` with cap (`butt`/`round`/`square`), join (`miter`/`round`/`bevel`),
 * and all 13 `StrokeEnd` start/end markers on open contours.
 */
export function drawStrokeWithEnds(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  contours: AmEvaluatedContour[],
  stroke: AmPathStroke,
  strokeColor: SolidColor,
  strokeWidth: number,
  opacity: number,
): void {
  if (contours.length === 0 || strokeWidth <= 0 || opacity <= 0) return;

  ctx.save();
  const cssColor = rgbaCss(strokeColor, opacity);
  ctx.strokeStyle = cssColor;
  ctx.fillStyle = cssColor;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = stroke.cap ?? 'butt';
  ctx.lineJoin = stroke.join ?? 'miter';
  ctx.miterLimit = 10;

  drawContoursToContext(ctx, contours);
  ctx.stroke();

  const startStyle = stroke.startStyle ?? 'none';
  const endStyle = stroke.endStyle ?? 'none';
  const markerSize = strokeWidth * (Number.isFinite(stroke.endSize) ? stroke.endSize : 1);

  if (startStyle !== 'none') {
    const first = contours[0];
    if (first && !first.closed) {
      const pt = getContourStartPosTan(first);
      if (pt) {
        // Start marker tangent points outward (reversed direction of contour start)
        drawSingleStrokeEnd(
          ctx,
          pt.pos,
          { x: -pt.tan.x, y: -pt.tan.y },
          markerSize,
          startStyle,
        );
      }
    }
  }

  if (endStyle !== 'none') {
    const last = contours[contours.length - 1];
    if (last && !last.closed) {
      const pt = getContourEndPosTan(last);
      if (pt) {
        drawSingleStrokeEnd(ctx, pt.pos, pt.tan, markerSize, endStyle);
      }
    }
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Freehand <drawing> Layer Rasterizer
// ---------------------------------------------------------------------------

/**
 * Rasterizes an Alight Motion `<drawing>` layer supporting `pen`, `brush`,
 * `eraser` (`destination-out`), and `fill` strokes, with proportional
 * `drawing.progress` trimming and optional `stroketaper`.
 */
export function rasterizeDrawingLayer(
  strokes: AmDrawingStroke[],
  progressStart: number,
  progressEnd: number,
  strokeColorOverride?: SolidColor,
  taper?: DrawingTaperOptions,
  resolutionScale = 1,
): RasterizedCanvasResult | null {
  if (typeof document === 'undefined') return null;
  const sFrac = clamp(progressStart, 0, 1);
  const eFrac = clamp(progressEnd, 0, 1);
  if (strokes.length === 0 || eFrac <= sFrac + 1e-6) return null;

  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let totalPoints = 0;

  for (const st of strokes) {
    totalPoints += st.points.length;
    const half = Math.max(1, st.size * 0.5) + 4;
    for (const pt of st.points) {
      if (pt.x - half < left) left = pt.x - half;
      if (pt.x + half > right) right = pt.x + half;
      if (pt.y - half < top) top = pt.y - half;
      if (pt.y + half > bottom) bottom = pt.y + half;
    }
  }

  if (!Number.isFinite(left) || totalPoints === 0) return null;

  const bounds: Rect = {
    left: Math.floor(left),
    top: Math.floor(top),
    right: Math.ceil(right),
    bottom: Math.ceil(bottom),
  };
  const width = Math.max(1, bounds.right - bounds.left);
  const height = Math.max(1, bounds.bottom - bounds.top);

  const maxDim = 4096;
  const requestedScale =
    Number.isFinite(resolutionScale) && resolutionScale > 1
      ? Math.min(4, resolutionScale)
      : 1;
  const scale = Math.min(requestedScale, maxDim / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-bounds.left, -bounds.top);

  const startIdx = Math.floor(sFrac * totalPoints);
  const endIdx = Math.ceil(eFrac * totalPoints);
  let ptCursor = 0;

  for (const stroke of strokes) {
    const pts = stroke.points;
    const n = pts.length;
    const strokeStart = ptCursor;
    const strokeEnd = ptCursor + n;
    ptCursor = strokeEnd;

    if (n === 0 || strokeEnd <= startIdx || strokeStart >= endIdx) continue;

    const localStart = Math.max(0, startIdx - strokeStart);
    const localEnd = Math.min(n, endIdx - strokeStart);
    const slice = pts.slice(localStart, localEnd);
    if (slice.length === 0) continue;

    const baseColor = strokeColorOverride ?? stroke.color;

    if (stroke.brushType === 'fill') {
      if (slice.length < 3) continue;
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = rgbaCss(baseColor, 1);
      ctx.beginPath();
      const first = slice[0]!;
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < slice.length; i++) {
        const p = slice[i]!;
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      continue;
    }

    ctx.save();
    const isEraser = stroke.brushType === 'eraser';
    const isBrush = stroke.brushType === 'brush';
    ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over';
    const dabColor: SolidColor = isEraser ? { r: 0, g: 0, b: 0, a: 1 } : baseColor;

    const computeRadius = (idxInSlice: number, pressure: number): number => {
      let r = Math.max(0.5, stroke.size * 0.5 * pressure);
      if (taper && slice.length > 1) {
        const u = idxInSlice / (slice.length - 1);
        const startZone = clamp(taper.start, 0, 1);
        const endZone = clamp(taper.end, 0, 1);
        let mult = 1;
        if (startZone > 1e-4 && u < startZone) {
          mult = Math.min(mult, u / startZone);
        }
        if (endZone > 1e-4 && 1 - u < endZone) {
          mult = Math.min(mult, (1 - u) / endZone);
        }
        if (taper.squeeze > 0) {
          mult = Math.pow(clamp(mult, 0, 1), 1 + taper.squeeze * 2);
        }
        r *= mult;
      }
      return Math.max(0.25, r);
    };

    const stampDab = (x: number, y: number, r: number): void => {
      if (isBrush) {
        const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, rgbaCss(dabColor, 1));
        grad.addColorStop(0.55, rgbaCss(dabColor, 0.7));
        grad.addColorStop(1, rgbaCss(dabColor, 0));
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = rgbaCss(dabColor, 1);
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    };

    const first = slice[0]!;
    stampDab(first.x, first.y, computeRadius(0, first.pressure ?? 1));

    for (let i = 1; i < slice.length; i++) {
      const a = slice[i - 1]!;
      const b = slice[i]!;
      const ra = computeRadius(i - 1, a.pressure ?? 1);
      const rb = computeRadius(i, b.pressure ?? 1);
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const step = Math.max(0.5, Math.min(ra, rb) * 0.25);
      const steps = Math.max(1, Math.ceil(dist / step));
      for (let s = 1; s <= steps; s++) {
        const f = s / steps;
        stampDab(lerp(a.x, b.x, f), lerp(a.y, b.y, f), lerp(ra, rb, f));
      }
    }

    ctx.restore();
  }

  ctx.restore();
  return { canvas, bounds };
}

// ---------------------------------------------------------------------------
// ShapeRasterizer Class (Canvas2D -> Premultiplied WebGL2 Texture + LRU Cache)
// ---------------------------------------------------------------------------

function buildCanvasGradient(
  ctx: CanvasRenderingContext2D,
  gradient: AmGradientValue,
  shapeBounds: Rect,
  opacity: number,
): CanvasGradient {
  const bw = Math.max(1e-4, shapeBounds.right - shapeBounds.left);
  const bh = Math.max(1e-4, shapeBounds.bottom - shapeBounds.top);
  const sx = shapeBounds.left + gradient.startPoint.x * bw;
  const sy = shapeBounds.top + gradient.startPoint.y * bh;
  const ex = shapeBounds.left + gradient.endPoint.x * bw;
  const ey = shapeBounds.top + gradient.endPoint.y * bh;

  let grad: CanvasGradient;
  if (gradient.type === 'radial') {
    const r = Math.max(1e-4, Math.hypot(ex - sx, ey - sy));
    grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
  } else if (
    gradient.type === 'sweep' &&
    typeof ctx.createConicGradient === 'function'
  ) {
    const angle = Math.atan2(ey - sy, ex - sx);
    grad = ctx.createConicGradient(angle, sx, sy);
  } else {
    grad = ctx.createLinearGradient(sx, sy, ex, ey);
  }

  if (gradient.stops && gradient.stops.length > 0) {
    for (const stop of gradient.stops) {
      grad.addColorStop(clamp(stop.offset, 0, 1), rgbaCss(stop.color, opacity));
    }
  } else {
    grad.addColorStop(0, rgbaCss(gradient.startColor, opacity));
    grad.addColorStop(1, rgbaCss(gradient.endColor, opacity));
  }
  return grad;
}

interface CachedShapeTexture {
  texture: WebGLTexture;
  bounds: Rect;
  pixelWidth: number;
  pixelHeight: number;
}

const MAX_SHAPE_CACHE_BYTES = 256 * 1024 * 1024;

export class ShapeRasterizer {
  private gl: WebGL2RenderingContext | null;
  private maxCacheEntries: number;
  private maxTextureSize: number;
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchTexture: WebGLTexture | null = null;
  private cache = new Map<string, CachedShapeTexture>();
  private cacheBytes = 0;

  constructor(
    glOrOptions?:
      | WebGL2RenderingContext
      | { maxCacheEntries?: number; maxTextureSize?: number },
    maxCacheEntries = 64,
    maxTextureSize = 4096,
  ) {
    if (glOrOptions && 'createTexture' in glOrOptions) {
      this.gl = glOrOptions;
      this.maxCacheEntries = maxCacheEntries;
      this.maxTextureSize = maxTextureSize;
    } else {
      this.gl = null;
      this.maxCacheEntries = glOrOptions?.maxCacheEntries ?? maxCacheEntries;
      this.maxTextureSize = glOrOptions?.maxTextureSize ?? maxTextureSize;
    }
  }

  /**
   * Rasterizes a shape (fill color, gradient, path-stroke, centered border,
   * or alpha mask for MEDIA clipping) into a reusable HTMLCanvasElement + bounds.
   */
  rasterizeToCanvas(options: ShapeRasterOptions): RasterizedCanvasResult | null {
    if (typeof document === 'undefined') return null;

    const pStart = options.progressStart ?? 0;
    const pEnd = options.progressEnd ?? 1;
    const activeContours =
      pStart > 1e-6 || pEnd < 1 - 1e-6
        ? trimContoursByProgress(options.contours, pStart, pEnd)
        : options.contours;

    if (activeContours.length === 0) return null;

    const tightBounds = computeContoursBounds(activeContours);
    const strokeEnabled = Boolean(options.stroke?.enabled && (options.strokeWidth ?? 0) > 0);
    const strokeWidth = strokeEnabled ? (options.strokeWidth ?? 0) : 0;

    let pad = 2;
    if (strokeEnabled && options.stroke) {
      pad = Math.max(pad, strokeWidth * 1.5);
      const hasMarker =
        options.stroke.startStyle !== 'none' || options.stroke.endStyle !== 'none';
      if (hasMarker) {
        const endSize = Number.isFinite(options.stroke.endSize)
          ? options.stroke.endSize
          : 1;
        pad = Math.max(pad, strokeWidth * (endSize * 3.5 + 1));
      }
    }
    if (options.centeredBorder && options.centeredBorder.size > 0) {
      pad = Math.max(pad, options.centeredBorder.size * 0.75 + 2);
    }

    const paddedPad = Math.ceil(pad);
    const bounds: Rect = {
      left: Math.floor(tightBounds.left) - paddedPad,
      top: Math.floor(tightBounds.top) - paddedPad,
      right: Math.ceil(tightBounds.right) + paddedPad,
      bottom: Math.ceil(tightBounds.bottom) + paddedPad,
    };

    const sceneW = Math.max(1, bounds.right - bounds.left);
    const sceneH = Math.max(1, bounds.bottom - bounds.top);
    const requestedScale = Math.max(0.25, options.resolutionScale ?? 1);
    const maxDim = Math.min(options.maxTextureSize ?? this.maxTextureSize, 4096);
    const effectiveScale = Math.min(
      requestedScale,
      maxDim / Math.max(sceneW, sceneH),
    );

    const pixelW = Math.max(1, Math.ceil(sceneW * effectiveScale));
    const pixelH = Math.max(1, Math.ceil(sceneH * effectiveScale));

    const canvas = this.scratchCanvas ?? document.createElement('canvas');
    this.scratchCanvas = canvas;
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixelW, pixelH);
    ctx.scale(pixelW / sceneW, pixelH / sceneH);
    ctx.translate(-bounds.left, -bounds.top);

    const opacity = clamp(options.opacity ?? 1, 0, 1);
    const fillRule = getContoursFillRule(activeContours);

    if (options.maskOnly) {
      drawContoursToContext(ctx, activeContours);
      ctx.fillStyle = 'rgba(255, 255, 255, 1)';
      ctx.fill(fillRule);
    } else {
      const fillType = options.fillType ?? 'color';
      if (fillType === 'color' && options.fillColor) {
        drawContoursToContext(ctx, activeContours);
        ctx.fillStyle = rgbaCss(options.fillColor, opacity);
        ctx.fill(fillRule);
      } else if (fillType === 'gradient' && options.fillGradient) {
        drawContoursToContext(ctx, activeContours);
        ctx.fillStyle = buildCanvasGradient(
          ctx,
          options.fillGradient,
          tightBounds,
          opacity,
        );
        ctx.fill(fillRule);
      }

      if (strokeEnabled && options.stroke && options.strokeColor) {
        drawStrokeWithEnds(
          ctx,
          activeContours,
          options.stroke,
          options.strokeColor,
          strokeWidth,
          opacity,
        );
      }

      if (options.centeredBorder && options.centeredBorder.size > 0) {
        const borderAlpha = clamp(options.centeredBorder.alpha ?? 1, 0, 1);
        ctx.save();
        drawContoursToContext(ctx, activeContours);
        ctx.strokeStyle = rgbaCss(options.centeredBorder.color, opacity * borderAlpha);
        ctx.lineWidth = options.centeredBorder.size;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
    return { canvas, bounds };
  }

  /**
   * Uploads an HTMLCanvasElement to a premultiplied-alpha WebGL2 texture.
   */
  uploadCanvasToTexture(
    gl: WebGL2RenderingContext,
    canvas: HTMLCanvasElement,
    existingTexture?: WebGLTexture | null,
  ): WebGLTexture {
    const tex = existingTexture ?? gl.createTexture();
    if (!tex) {
      throw new Error('Failed to allocate WebGLTexture in ShapeRasterizer.');
    }
    const canMipmap = typeof gl.generateMipmap === 'function';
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
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    if (canMipmap) {
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  /**
   * Rasterizes a shape and uploads it to a premultiplied WebGL2 texture.
   * When `options.cacheKey` is supplied, results are stored in an LRU texture cache.
   */
  rasterizeToTexture(
    options: ShapeRasterOptions,
    glOverride?: WebGL2RenderingContext,
  ): RasterizedTextureResult | null {
    const gl = glOverride ?? this.gl;
    if (!gl) return null;
    this.gl = gl;

    if (options.cacheKey) {
      const hit = this.cache.get(options.cacheKey);
      if (hit) {
        this.cache.delete(options.cacheKey);
        this.cache.set(options.cacheKey, hit);
        return hit;
      }
    }

    const rendered = this.rasterizeToCanvas(options);
    if (!rendered) return null;

    const { canvas, bounds } = rendered;

    if (options.cacheKey) {
      const texture = this.uploadCanvasToTexture(gl, canvas, null);
      const entry: CachedShapeTexture = {
        texture,
        bounds,
        pixelWidth: canvas.width,
        pixelHeight: canvas.height,
      };
      this.insertCache(gl, options.cacheKey, entry);
      return entry;
    }

    this.scratchTexture = this.uploadCanvasToTexture(gl, canvas, this.scratchTexture);
    return {
      texture: this.scratchTexture,
      bounds,
      pixelWidth: canvas.width,
      pixelHeight: canvas.height,
    };
  }

  /**
   * Rasterizes a `<drawing>` layer and uploads it to a premultiplied WebGL2 texture.
   */
  rasterizeDrawingToTexture(
    strokes: AmDrawingStroke[],
    progressStart: number,
    progressEnd: number,
    strokeColorOverride?: SolidColor,
    glOverride?: WebGL2RenderingContext,
    cacheKey?: string,
    taper?: DrawingTaperOptions,
    resolutionScale = 1,
  ): RasterizedTextureResult | null {
    const gl = glOverride ?? this.gl;
    if (!gl) return null;
    this.gl = gl;

    if (cacheKey) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        this.cache.delete(cacheKey);
        this.cache.set(cacheKey, hit);
        return hit;
      }
    }

    const rendered = rasterizeDrawingLayer(
      strokes,
      progressStart,
      progressEnd,
      strokeColorOverride,
      taper,
      resolutionScale,
    );
    if (!rendered) return null;

    if (cacheKey) {
      const texture = this.uploadCanvasToTexture(gl, rendered.canvas, null);
      const entry: CachedShapeTexture = {
        texture,
        bounds: rendered.bounds,
        pixelWidth: rendered.canvas.width,
        pixelHeight: rendered.canvas.height,
      };
      this.insertCache(gl, cacheKey, entry);
      return entry;
    }

    this.scratchTexture = this.uploadCanvasToTexture(
      gl,
      rendered.canvas,
      this.scratchTexture,
    );
    return {
      texture: this.scratchTexture,
      bounds: rendered.bounds,
      pixelWidth: rendered.canvas.width,
      pixelHeight: rendered.canvas.height,
    };
  }

  private insertCache(
    gl: WebGL2RenderingContext,
    key: string,
    entry: CachedShapeTexture,
  ): void {
    this.cache.set(key, entry);
    this.cacheBytes += entry.pixelWidth * entry.pixelHeight * 4;
    // Keys include the resolution scale, so an animated scale adds a new entry per step: bound by bytes too.
    while (
      this.cache.size > 1 &&
      (this.cache.size > this.maxCacheEntries || this.cacheBytes > MAX_SHAPE_CACHE_BYTES)
    ) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      if (oldest) {
        this.cacheBytes -= oldest.pixelWidth * oldest.pixelHeight * 4;
        gl.deleteTexture(oldest.texture);
      }
    }
  }

  clearCache(glOverride?: WebGL2RenderingContext): void {
    const gl = glOverride ?? this.gl;
    if (gl) {
      for (const entry of this.cache.values()) {
        gl.deleteTexture(entry.texture);
      }
    }
    this.cache.clear();
    this.cacheBytes = 0;
  }

  dispose(glOverride?: WebGL2RenderingContext): void {
    const gl = glOverride ?? this.gl;
    this.clearCache(gl ?? undefined);
    if (gl && this.scratchTexture) {
      gl.deleteTexture(this.scratchTexture);
    }
    this.scratchTexture = null;
    this.scratchCanvas = null;
    this.gl = null;
  }
}
