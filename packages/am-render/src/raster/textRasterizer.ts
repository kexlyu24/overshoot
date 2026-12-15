import type {
  AmFillType,
  AmGradientValue,
  AmPathStroke,
  AmTextData,
  Rect,
  SolidColor,
  Vec2,
} from '@web-motion/am-core';

export interface ParsedAmFontUri {
  source: 'googlefonts' | 'imported' | 'systemfonts' | 'default';
  family: string;
  weight: number;
  italic: boolean;
  raw: string;
}

export interface TextTransformParams {
  start?: number;
  end?: number;
  phase?: number;
  /** 0 = contour, 1 = letter, 2 = word, 3 = line */
  component?: number;
  /** 0 = layer anchor, 1 = component anchor */
  anchor?: number;
  offset?: Vec2;
  /** Degrees */
  angle?: number;
  scale?: number;
  stretch?: number;
  alpha?: number;
  useFillColor?: boolean;
  fillColor?: SolidColor;
  easeIn?: number;
  easeOut?: number;
  overlap?: number;
  /** 0 = square/ramp, 1 = smooth Gaussian, 2 = triangle */
  shape?: number;
  randomOrder?: boolean;
  seed?: number;
}

export interface TextRasterOptions {
  text: AmTextData;
  fillType?: AmFillType;
  fillColor?: SolidColor;
  fillGradient?: AmGradientValue;
  stroke?: AmPathStroke;
  strokeColor?: SolidColor;
  strokeWidth?: number;
  /** `com.alightcreative.effects.textspacing` letterspacing (em, default 0) */
  letterSpacing?: number;
  /** `com.alightcreative.effects.textspacing` linespacing (multiplier, default 1) */
  lineSpacing?: number;
  /** `com.alightcreative.effects.texttransform` evaluated parameters */
  textTransform?: TextTransformParams | null;
  /** Base layer opacity [0..1] (default 1) */
  opacity?: number;
  /** Render solid white alpha mask for MEDIA fill clipping */
  maskOnly?: boolean;
  /** Optional resolution multiplier (e.g. when layer scale > 1) */
  resolutionScale?: number;
  maxTextureSize?: number;
  cacheKey?: string;
}

export interface TextRasterCanvasResult {
  canvas: HTMLCanvasElement;
  bounds: Rect;
}

export interface TextRasterTextureResult {
  texture: WebGLTexture;
  bounds: Rect;
  pixelWidth: number;
  pixelHeight: number;
}

export interface TextMeasureContextLike {
  measureText(text: string): { width: number };
  font?: string;
}

// ---------------------------------------------------------------------------
// Font URI Parser & Google Fonts Loader
// ---------------------------------------------------------------------------

const googleFontLoadCache = new Map<string, Promise<boolean>>();

function safeDecode(val: string): string {
  try {
    return decodeURIComponent(val.replace(/\+/g, ' '));
  } catch {
    return val.replace(/\+/g, ' ');
  }
}

/**
 * Parses Alight Motion `<text font="...">` URIs matching `com/alightcreative/app/motion/fonts/cv.java`.
 *
 * Examples:
 * - `googlefonts?name=Montserrat&weight=700&italic=1`
 * - `com.google.android.gms.fonts?name=Roboto`
 * - `imported?name=Custom.ttf`
 * - `systemfonts?name=sans-serif`
 * - `""` -> default Roboto 400
 */
export function parseAmFontUri(fontUri: string): ParsedAmFontUri {
  const raw = fontUri ?? '';
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      source: 'default',
      family: 'Roboto',
      weight: 400,
      italic: false,
      raw,
    };
  }

  // Matches cv.java: substringAfter(':')
  const colonIdx = trimmed.indexOf(':');
  const afterScheme = colonIdx >= 0 ? trimmed.slice(colonIdx + 1) : trimmed;

  const qIdx = afterScheme.indexOf('?');
  const authority = (qIdx >= 0 ? afterScheme.slice(0, qIdx) : afterScheme).trim();
  const queryStr = qIdx >= 0 ? afterScheme.slice(qIdx + 1) : '';

  const params = new Map<string, string>();
  if (queryStr.length > 0) {
    for (const part of queryStr.split('&')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = part.slice(0, eqIdx).trim();
      const val = part.slice(eqIdx + 1).trim();
      if (key.length > 0 && val.length > 0) {
        params.set(key, safeDecode(val));
      }
    }
  }

  const name = params.get('name')?.trim();
  const weightRaw = params.get('weight');
  let weight = 400;
  if (weightRaw !== undefined) {
    const parsedWeight = Number.parseInt(weightRaw, 10);
    if (Number.isFinite(parsedWeight) && parsedWeight >= 100 && parsedWeight <= 1000) {
      weight = parsedWeight;
    }
  }
  const italicRaw = params.get('italic');
  const italic = italicRaw === '1' || italicRaw?.toLowerCase() === 'true';

  if (
    authority === 'googlefonts' ||
    authority === 'com.google.android.gms.fonts'
  ) {
    if (name && name.length > 0) {
      return { source: 'googlefonts', family: name, weight, italic, raw };
    }
    return { source: 'default', family: 'Roboto', weight, italic, raw };
  }

  if (authority === 'imported') {
    return {
      source: 'imported',
      family: name && name.length > 0 ? name : trimmed,
      weight,
      italic,
      raw,
    };
  }

  if (authority === 'systemfonts') {
    return {
      source: 'systemfonts',
      family: name && name.length > 0 ? name : trimmed,
      weight,
      italic,
      raw,
    };
  }

  // Fallback for plain font names or unknown authorities
  return {
    source: 'default',
    family: name && name.length > 0 ? name : trimmed || 'Roboto',
    weight,
    italic,
    raw,
  };
}

/**
 * Loads a Google Font via CSS2 stylesheet + `document.fonts.load(...)`,
 * deduplicated by `(family, weight, italic)`. Safe no-op in Node/non-DOM environments.
 */
export function loadGoogleFont(
  family: string,
  weight: number,
  italic: boolean,
): Promise<boolean> {
  if (typeof document === 'undefined' || !document.head) {
    return Promise.resolve(false);
  }
  const cleanFamily = family.trim();
  if (!cleanFamily) return Promise.resolve(false);

  const clampedWeight = Math.max(100, Math.min(900, Math.round(weight / 100) * 100 || 400));
  const key = `${cleanFamily}|${clampedWeight}|${italic ? 1 : 0}`;
  const existing = googleFontLoadCache.get(key);
  if (existing) return existing;

  const promise = new Promise<boolean>((resolve) => {
    const encodedFamily = encodeURIComponent(cleanFamily).replace(/%20/g, '+');
    const axis = italic ? `ital,wght@1,${clampedWeight}` : `wght@${clampedWeight}`;
    const href = `https://fonts.googleapis.com/css2?family=${encodedFamily}:${axis}&display=swap`;

    const finishWithFontsApi = (): void => {
      if (document.fonts && typeof document.fonts.load === 'function') {
        const fontSpec = `${italic ? 'italic ' : ''}${clampedWeight} 48px "${cleanFamily}"`;
        document.fonts
          .load(fontSpec)
          .then((faces) => resolve(faces.length > 0))
          .catch(() => resolve(false));
      } else {
        resolve(true);
      }
    };

    const existingLink = document.querySelector<HTMLLinkElement>(
      `link[rel="stylesheet"][data-am-font-key="${CSS.escape ? CSS.escape(key) : key}"]`,
    );
    if (existingLink) {
      finishWithFontsApi();
      return;
    }

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.amFontKey = key;
    link.onload = () => finishWithFontsApi();
    link.onerror = () => resolve(false);
    document.head.appendChild(link);
  });

  googleFontLoadCache.set(key, promise);
  return promise;
}

// ---------------------------------------------------------------------------
// Text Wrapping (StaticLayout-compatible)
// ---------------------------------------------------------------------------

function extractFontSizePx(ctx: TextMeasureContextLike, explicitSizePx?: number): number {
  if (explicitSizePx !== undefined && explicitSizePx > 0) return explicitSizePx;
  if (typeof ctx.font === 'string') {
    const match = /(\d+(?:\.\d+)?)px/.exec(ctx.font);
    if (match && match[1]) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return 54;
}

function measureRunWidth(
  ctx: TextMeasureContextLike,
  text: string,
  extraPerCharPx: number,
): number {
  if (text.length === 0) return 0;
  const base = ctx.measureText(text).width;
  if (extraPerCharPx === 0) return base;
  const charCount = [...text].length;
  return base + Math.max(0, charCount - 1) * extraPerCharPx;
}

/**
 * Wraps text into lines honoring explicit `\n` newlines, word boundaries,
 * character-level overflow fallback, and `letterSpacingEm`.
 */
export function wrapTextLines(
  ctx: TextMeasureContextLike,
  text: string,
  wrapWidth: number,
  letterSpacingEm: number,
  fontSizePx?: number,
): string[] {
  const px = extractFontSizePx(ctx, fontSizePx);
  const extraPerCharPx = letterSpacingEm * px;
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    if (wrapWidth <= 0 || measureRunWidth(ctx, para, extraPerCharPx) <= wrapWidth) {
      lines.push(para);
      continue;
    }

    // Tokenize into alternating non-space words and whitespace runs
    const tokens = para.match(/\S+|\s+/g) ?? [para];
    let currentLine = '';

    const pushLine = (line: string): void => {
      // Matches TextElementKt.getTextPath trimming 1 trailing whitespace char
      const trimmed = line.length > 0 && /\s$/.test(line) ? line.slice(0, -1) : line;
      lines.push(trimmed);
    };

    for (const token of tokens) {
      const candidate = currentLine + token;
      if (measureRunWidth(ctx, candidate, extraPerCharPx) <= wrapWidth) {
        currentLine = candidate;
        continue;
      }

      // If token is pure whitespace that overflows line end, drop it and wrap
      if (/^\s+$/.test(token)) {
        if (currentLine.length > 0) {
          pushLine(currentLine);
          currentLine = '';
        }
        continue;
      }

      // Flush accumulated line first
      if (currentLine.length > 0) {
        pushLine(currentLine);
        currentLine = '';
      }

      // Check if token fits on its own fresh line
      if (measureRunWidth(ctx, token, extraPerCharPx) <= wrapWidth) {
        currentLine = token;
        continue;
      }

      // Break overlong word at character boundaries
      const chars = [...token];
      let chunk = '';
      for (const ch of chars) {
        const nextChunk = chunk + ch;
        if (chunk.length > 0 && measureRunWidth(ctx, nextChunk, extraPerCharPx) > wrapWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk = nextChunk;
        }
      }
      currentLine = chunk;
    }

    if (currentLine.length > 0) {
      pushLine(currentLine);
    }
  }

  return lines.length > 0 ? lines : [''];
}

// ---------------------------------------------------------------------------
// TextTransform Math (Exact AM CubicBezierEasing + Java Random + Shape Curve)
// ---------------------------------------------------------------------------

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixColor(a: SolidColor, b: SolidColor, t: number): SolidColor {
  const u = clamp(t, 0, 1);
  return {
    r: lerp(a.r, b.r, u),
    g: lerp(a.g, b.g, u),
    b: lerp(a.b, b.b, u),
    a: lerp(a.a, b.a, u),
  };
}

function rgbaCss(color: SolidColor, opacityMultiplier = 1): string {
  const r = Math.round(clamp(color.r, 0, 1) * 255);
  const g = Math.round(clamp(color.g, 0, 1) * 255);
  const b = Math.round(clamp(color.b, 0, 1) * 255);
  const a = clamp(color.a * opacityMultiplier, 0, 1);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** Exact CubicBezierEasing from re/notes/03-keyframes.md */
function evaluateAmCubicBezier(
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  t: number,
): number {
  if (p1x === p1y && p2x === p2y) return t;

  const calc = (s: number, a1: number, a2: number): number => {
    const A = 1 - 3 * a2 + 3 * a1;
    const B = 3 * a2 - 6 * a1;
    const C = 3 * a1;
    return ((A * s + B) * s + C) * s;
  };
  const slope = (s: number, a1: number, a2: number): number => {
    const A = 1 - 3 * a2 + 3 * a1;
    const B = 3 * a2 - 6 * a1;
    const C = 3 * a1;
    return 3 * A * s * s + 2 * B * s + C;
  };

  const x1 = Math.min(p1x, 0.95);
  const x2 = Math.max(p2x, 0.05);

  const getTForX = (x: number): number => {
    const mult = x < 0.05 || x > 0.95 ? 3 : 1;
    const maxIter = mult * 8;
    let s = x;
    let prevSlope = 1000;
    for (let i = 0; i <= maxIter; i++) {
      const sl = slope(s, x1, x2);
      if (sl === 0 || (i > 2 && Math.abs(sl - prevSlope) < 0.01 / mult)) {
        break;
      }
      prevSlope = sl;
      s -= (calc(s, x1, x2) - x) / sl;
    }
    return s;
  };

  if (t >= 0) {
    return calc(getTForX(t), p1y, p2y);
  }
  const y0 = calc(getTForX(0), p1y, p2y);
  const y01 = calc(getTForX(0.01), p1y, p2y);
  return (t * (y01 - y0)) / 0.01;
}

/** Deterministic Java `java.util.Random` 48-bit LCG for `randomOrder` shuffle */
class JavaRandom {
  private seed: bigint;
  private static readonly MULTIPLIER = 0x5deece66dn;
  private static readonly ADDEND = 0xbn;
  private static readonly MASK = (1n << 48n) - 1n;

  constructor(seed: bigint) {
    this.seed = (seed ^ JavaRandom.MULTIPLIER) & JavaRandom.MASK;
  }

  private next(bits: number): number {
    this.seed = (this.seed * JavaRandom.MULTIPLIER + JavaRandom.ADDEND) & JavaRandom.MASK;
    return Number(this.seed >> BigInt(48 - bits));
  }

  nextInt(bound: number): number {
    if (bound <= 0) return 0;
    if ((bound & -bound) === bound) {
      return Number((BigInt(bound) * BigInt(this.next(31))) >> 31n);
    }
    let bits: number;
    let val: number;
    do {
      bits = this.next(31);
      val = bits % bound;
    } while (bits - val + (bound - 1) < 0);
    return val;
  }
}

function shuffleWithAmSeed(count: number, seed: number): number[] {
  const arr = Array.from({ length: count }, (_, i) => i);
  const javaSeed = BigInt(Math.trunc(15234322 + 35432883143 * seed));
  const rng = new JavaRandom(javaSeed);
  // Matches java.util.Collections.shuffle (Fisher-Yates from back)
  for (let i = arr.length; i > 1; i--) {
    const j = rng.nextInt(i);
    const tmp = arr[i - 1]!;
    arr[i - 1] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function evaluateTextTransformProgress(
  orderIndex: number,
  totalCount: number,
  params: TextTransformParams,
): number {
  const start = params.start ?? 0;
  const end = params.end ?? 1;
  const phase = params.phase ?? 0;
  const ov = (params.overlap ?? 0) + 1;
  const shape = params.shape ?? 0;
  const easeIn = params.easeIn ?? 0;
  const easeOut = params.easeOut ?? 0;

  const denom = Math.max(1e-6, totalCount + 2 * ov - 1);
  const invDenom = 1 / denom;
  const window = invDenom * ov;
  const pos = (orderIndex + ov) / denom + phase;
  const center = pos + window * 0.5;

  let p = 0;
  if (shape === 0) {
    // Square / Ramp window (matches TextElementTypeImpl.java lines 681-690)
    const c1 = clamp((pos - start) / window, 0, 1);
    const c2 = clamp((end - pos) / window, 0, 1);
    p = start < end ? Math.min(c1, c2) : 1 - Math.max(c1, c2);
  } else if (shape === 1) {
    // Smooth Gaussian bell (lines 903-906)
    const span = end - start;
    if (center >= start && center <= end && Math.abs(span) > 1e-6) {
      const u = (center - start) / span - 0.5;
      p = Math.pow(2.71828, -Math.pow(u * 2 * Math.PI, 2) / 2);
    } else {
      p = 0;
    }
  } else {
    // Triangle (shape === 2, lines 698-705)
    const span = end - start;
    if (center >= start && center <= end && Math.abs(span) > 1e-6) {
      const u = (center - start) / span;
      p = u < 0.5 ? u * 2 : (1 - u) * 2;
    } else {
      p = 0;
    }
  }

  if (easeIn !== 0 || easeOut !== 0) {
    p = evaluateAmCubicBezier(
      Math.max(easeIn / 2, 0),
      Math.max(-easeIn / 2, 0),
      1 - Math.max(0, easeOut / 2),
      1 - Math.max(0, -easeOut / 2),
      p,
    );
  }

  return clamp(p, 0, 1);
}

// ---------------------------------------------------------------------------
// TextRasterizer Class
// ---------------------------------------------------------------------------

interface CachedTextTexture {
  texture: WebGLTexture;
  bounds: Rect;
  pixelWidth: number;
  pixelHeight: number;
}

const MAX_TEXT_CACHE_BYTES = 128 * 1024 * 1024;

interface TextComponentRun {
  text: string;
  x: number;
  baselineY: number;
  width: number;
  ascent: number;
  descent: number;
}

function buildTextGradient(
  ctx: CanvasRenderingContext2D,
  gradient: AmGradientValue,
  box: Rect,
  opacity: number,
): CanvasGradient {
  const bw = Math.max(1e-4, box.right - box.left);
  const bh = Math.max(1e-4, box.bottom - box.top);
  const sx = box.left + gradient.startPoint.x * bw;
  const sy = box.top + gradient.startPoint.y * bh;
  const ex = box.left + gradient.endPoint.x * bw;
  const ey = box.top + gradient.endPoint.y * bh;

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

function drawTextRun(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  extraPerCharPx: number,
  mode: 'fill' | 'stroke',
): void {
  if (extraPerCharPx === 0) {
    if (mode === 'fill') ctx.fillText(text, x, y);
    else ctx.strokeText(text, x, y);
    return;
  }

  let cursorX = x;
  for (const ch of [...text]) {
    if (mode === 'fill') ctx.fillText(ch, cursorX, y);
    else ctx.strokeText(ch, cursorX, y);
    cursorX += ctx.measureText(ch).width + extraPerCharPx;
  }
}

export class TextRasterizer {
  private gl: WebGL2RenderingContext | null;
  private maxCacheEntries: number;
  private maxTextureSize: number;
  private onFontLoaded?: () => void;
  private fontRevision = 0;
  private requestedFonts = new Set<string>();
  private importedFontAliases = new Map<string, string>();
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchTexture: WebGLTexture | null = null;
  private cache = new Map<string, CachedTextTexture>();
  private cacheBytes = 0;

  constructor(
    glOrOptions?:
      | WebGL2RenderingContext
      | {
          maxCacheEntries?: number;
          maxTextureSize?: number;
          onFontLoaded?: () => void;
        },
    options?: {
      maxCacheEntries?: number;
      maxTextureSize?: number;
      onFontLoaded?: () => void;
    },
  ) {
    if (glOrOptions && 'createTexture' in glOrOptions) {
      this.gl = glOrOptions;
      this.maxCacheEntries = options?.maxCacheEntries ?? 48;
      this.maxTextureSize = options?.maxTextureSize ?? 4096;
      this.onFontLoaded = options?.onFontLoaded;
    } else {
      this.gl = null;
      this.maxCacheEntries = glOrOptions?.maxCacheEntries ?? 48;
      this.maxTextureSize = glOrOptions?.maxTextureSize ?? 4096;
      this.onFontLoaded = glOrOptions?.onFontLoaded;
    }
  }

  setOnFontLoaded(callback: (() => void) | undefined): void {
    this.onFontLoaded = callback;
  }

  /**
   * Registers a user-uploaded font (for `imported?name=...`) via the CSS FontFace API.
   */
  async registerImportedFont(
    name: string,
    source: ArrayBuffer | Uint8Array,
  ): Promise<boolean> {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined') {
      return false;
    }
    const cleanAlias = name.replace(/\.(ttf|otf|woff2?|ttc)$/i, '').trim() || name;
    try {
      const bufferSource: BufferSource =
        source instanceof Uint8Array ? new Uint8Array(source) : source;
      const face = new FontFace(cleanAlias, bufferSource);
      const loaded = await face.load();
      document.fonts.add(loaded);
      this.importedFontAliases.set(name, cleanAlias);
      this.importedFontAliases.set(cleanAlias, cleanAlias);
      this.invalidateForFontChange();
      return true;
    } catch {
      return false;
    }
  }

  private invalidateForFontChange(): void {
    this.fontRevision++;
    this.clearCache();
    this.onFontLoaded?.();
  }

  private resolveCssFont(fontUri: string, pixelFontSize: number): string {
    const parsed = parseAmFontUri(fontUri);
    let cssFamily = parsed.family;

    if (parsed.source === 'googlefonts') {
      const key = `${parsed.family}|${parsed.weight}|${parsed.italic ? 1 : 0}`;
      if (!this.requestedFonts.has(key)) {
        this.requestedFonts.add(key);
        void loadGoogleFont(parsed.family, parsed.weight, parsed.italic).then((loaded) => {
          if (loaded) {
            this.invalidateForFontChange();
          }
        });
      }
    } else if (parsed.source === 'imported') {
      const mapped = this.importedFontAliases.get(parsed.family);
      cssFamily =
        mapped ??
        (parsed.family.replace(/\.(ttf|otf|woff2?|ttc)$/i, '').trim() || 'Roboto');
    }

    const style = parsed.italic ? 'italic ' : '';
    const genericKeywords = new Set([
      'sans-serif',
      'serif',
      'monospace',
      'cursive',
      'fantasy',
      'system-ui',
    ]);
    const quotedFamily = genericKeywords.has(cssFamily.toLowerCase())
      ? cssFamily
      : `"${cssFamily.replace(/"/g, '\\"')}", Roboto, sans-serif`;

    return `${style}${parsed.weight} ${pixelFontSize}px ${quotedFamily}`;
  }

  /**
   * Rasterizes an Alight Motion `<text>` layer into a Canvas2D surface and returns
   * layer-local bounds centered at `(0, 0)`.
   */
  rasterizeToCanvas(options: TextRasterOptions): TextRasterCanvasResult | null {
    if (typeof document === 'undefined') return null;
    const content = options.text.content;
    if (!content || content.trim().length === 0) return null;

    const fillType = options.fillType ?? 'color';
    const strokeEnabled = Boolean(
      options.stroke?.enabled && (options.strokeWidth ?? 0) > 0,
    );
    if (!options.maskOnly && fillType === 'none' && !strokeEnabled) {
      return null;
    }

    // EXACT Alight Motion scale factor: TextElementKt.java lines 109, 138, 181, 241
    const pixelFontSize = Math.max(1, (options.text.fontSize || 18) * 3.0);
    const wrapWidth = Math.max(1, options.text.wrapWidth || 512);
    const letterSpacingEm = options.letterSpacing ?? 0;
    const lineSpacing = Math.max(0.1, options.lineSpacing ?? 1.0);
    const extraPerCharPx = letterSpacingEm * pixelFontSize;
    const cssFont = this.resolveCssFont(options.text.font, pixelFontSize);

    const canvas = this.scratchCanvas ?? document.createElement('canvas');
    this.scratchCanvas = canvas;
    const measureCtx = canvas.getContext('2d');
    if (!measureCtx) return null;

    measureCtx.font = cssFont;
    const lines = wrapTextLines(
      measureCtx,
      content,
      wrapWidth,
      letterSpacingEm,
      pixelFontSize,
    );

    const sampleMetrics = measureCtx.measureText('Mg');
    const ascent =
      sampleMetrics.fontBoundingBoxAscent && sampleMetrics.fontBoundingBoxAscent > 0
        ? sampleMetrics.fontBoundingBoxAscent
        : pixelFontSize * 0.9;
    const descent =
      sampleMetrics.fontBoundingBoxDescent && sampleMetrics.fontBoundingBoxDescent > 0
        ? sampleMetrics.fontBoundingBoxDescent
        : pixelFontSize * 0.28;
    const baseLineHeight = ascent + descent;
    const lineAdvance = baseLineHeight * lineSpacing;
    const totalHeight = Math.max(
      baseLineHeight,
      (lines.length - 1) * lineAdvance + baseLineHeight,
    );

    // Base StaticLayout centered box: [-wrapWidth/2, -height/2, +wrapWidth/2, +height/2]
    const baseBox: Rect = {
      left: -wrapWidth / 2,
      top: -totalHeight / 2,
      right: wrapWidth / 2,
      bottom: totalHeight / 2,
    };

    const strokeWidth = strokeEnabled ? (options.strokeWidth ?? 0) : 0;
    const tfx = options.textTransform ?? null;

    // Expand canvas padding when stroke or texttransform can push glyphs outside baseBox
    let padX = strokeEnabled ? Math.ceil(strokeWidth) + 2 : 2;
    let padY = strokeEnabled ? Math.ceil(strokeWidth) + 2 : 2;
    if (tfx) {
      const offX = Math.abs(tfx.offset?.x ?? 0);
      const offY = Math.abs(tfx.offset?.y ?? 0);
      const extraScale = Math.max(
        0,
        Math.abs(tfx.scale ?? 0) + Math.abs(tfx.stretch ?? 0),
      );
      const scalePad = Math.max(wrapWidth, totalHeight) * 0.5 * extraScale;
      const rotPad =
        Math.abs(tfx.angle ?? 0) > 1e-3 ? Math.hypot(wrapWidth, totalHeight) * 0.25 : 0;
      padX = Math.ceil(padX + offX + scalePad + rotPad + pixelFontSize * 0.5);
      padY = Math.ceil(padY + offY + scalePad + rotPad + pixelFontSize * 0.5);
    }

    const bounds: Rect =
      !strokeEnabled && !tfx
        ? baseBox
        : {
            left: baseBox.left - padX,
            top: baseBox.top - padY,
            right: baseBox.right + padX,
            bottom: baseBox.bottom + padY,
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
    ctx.font = cssFont;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    const align = options.text.align ?? 'left';
    const baseOpacity = clamp(options.opacity ?? 1, 0, 1);
    const baseFillColor: SolidColor = options.fillColor ?? { r: 1, g: 1, b: 1, a: 1 };

    const lineStartX = (lineWidth: number): number => {
      if (align === 'center') return -lineWidth / 2;
      if (align === 'right') return wrapWidth / 2 - lineWidth;
      return -wrapWidth / 2;
    };

    const applyStrokeState = (opacity: number): void => {
      if (!options.stroke || !options.strokeColor) return;
      ctx.strokeStyle = rgbaCss(options.strokeColor, opacity);
      ctx.lineWidth = strokeWidth;
      ctx.lineCap = options.stroke.cap ?? 'butt';
      ctx.lineJoin = options.stroke.join ?? 'miter';
      ctx.miterLimit = 10;
    };

    const drawStyledRun = (
      runText: string,
      x: number,
      y: number,
      runFillColor: SolidColor,
      runOpacity: number,
    ): void => {
      if (runOpacity <= 1e-4) return;
      if (options.maskOnly) {
        ctx.fillStyle = `rgba(255, 255, 255, ${runOpacity})`;
        drawTextRun(ctx, runText, x, y, extraPerCharPx, 'fill');
        return;
      }

      if (fillType === 'color') {
        ctx.fillStyle = rgbaCss(runFillColor, runOpacity);
        drawTextRun(ctx, runText, x, y, extraPerCharPx, 'fill');
      } else if (fillType === 'gradient' && options.fillGradient) {
        ctx.fillStyle = buildTextGradient(ctx, options.fillGradient, baseBox, runOpacity);
        drawTextRun(ctx, runText, x, y, extraPerCharPx, 'fill');
      }

      if (strokeEnabled && options.stroke && options.strokeColor) {
        applyStrokeState(runOpacity);
        drawTextRun(ctx, runText, x, y, extraPerCharPx, 'stroke');
      }
    };

    if (!tfx) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (line.length === 0) continue;
        const w = measureRunWidth(ctx, line, extraPerCharPx);
        const x = lineStartX(w);
        const y = baseBox.top + ascent + i * lineAdvance;
        drawStyledRun(line, x, y, baseFillColor, baseOpacity);
      }
    } else {
      // Split lines into components per `component` (0/1=letter, 2=word, 3=line)
      const compMode = tfx.component ?? 1;
      const runs: TextComponentRun[] = [];

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? '';
        if (line.length === 0) continue;
        const lineW = measureRunWidth(ctx, line, extraPerCharPx);
        const startX = lineStartX(lineW);
        const baselineY = baseBox.top + ascent + i * lineAdvance;

        if (compMode === 3) {
          runs.push({
            text: line,
            x: startX,
            baselineY,
            width: lineW,
            ascent,
            descent,
          });
        } else if (compMode === 2) {
          const parts = line.match(/\S+|\s+/g) ?? [];
          let cursorX = startX;
          for (const part of parts) {
            const w = measureRunWidth(ctx, part, extraPerCharPx);
            if (!/^\s+$/.test(part)) {
              runs.push({
                text: part,
                x: cursorX,
                baselineY,
                width: w,
                ascent,
                descent,
              });
            }
            cursorX += w + (extraPerCharPx !== 0 ? extraPerCharPx : 0);
          }
        } else {
          // 0 (contour) or 1 (letter): per-character runs
          let cursorX = startX;
          for (const ch of [...line]) {
            const cw = ctx.measureText(ch).width;
            if (!/^\s$/.test(ch)) {
              runs.push({
                text: ch,
                x: cursorX,
                baselineY,
                width: cw,
                ascent,
                descent,
              });
            }
            cursorX += cw + extraPerCharPx;
          }
        }
      }

      const count = runs.length;
      if (count > 0) {
        const order = tfx.randomOrder
          ? shuffleWithAmSeed(count, tfx.seed ?? 0)
          : Array.from({ length: count }, (_, idx) => idx);
        const anchorMode = tfx.anchor ?? 0;
        const off = tfx.offset ?? { x: 0, y: 0 };
        const angleDeg = tfx.angle ?? 0;
        const scaleParam = tfx.scale ?? 0;
        const stretchParam = tfx.stretch ?? 0;
        const alphaParam = tfx.alpha ?? 0;
        const useFillColor = Boolean(tfx.useFillColor);
        const targetFillColor: SolidColor = tfx.fillColor ?? { r: 0, g: 1, b: 0, a: 1 };

        for (let i = 0; i < count; i++) {
          const run = runs[i]!;
          const orderIdx = order[i] ?? i;
          const p = evaluateTextTransformProgress(orderIdx, count, tfx);

          const compOpacity =
            alphaParam < 0
              ? clamp(baseOpacity + alphaParam * p, 0, 1)
              : clamp(baseOpacity - (1 - p) * alphaParam, 0, 1);

          if (compOpacity <= 1e-4) continue;

          const runColor = useFillColor
            ? mixColor(baseFillColor, targetFillColor, p)
            : baseFillColor;

          const sx = 1 + scaleParam * p;
          const sy = 1 + (scaleParam + stretchParam) * p;
          const rotRad = (angleDeg * p * Math.PI) / 180;

          ctx.save();
          if (anchorMode === 1) {
            // Component anchor: translate by offset*p, then scale+rotate around component center
            const cx = run.x + run.width * 0.5;
            const cy = run.baselineY - (run.ascent - run.descent) * 0.5;
            ctx.translate(off.x * p + cx, off.y * p + cy);
            ctx.rotate(rotRad);
            ctx.scale(sx, sy);
            ctx.translate(-cx, -cy);
          } else {
            // Layer anchor: transform around text layer origin (0, 0)
            ctx.translate(off.x * p, off.y * p);
            ctx.rotate(rotRad);
            ctx.scale(sx, sy);
          }

          drawStyledRun(run.text, run.x, run.baselineY, runColor, compOpacity);
          ctx.restore();
        }
      }
    }

    ctx.restore();
    return { canvas, bounds };
  }

  /**
   * Uploads a rasterized text canvas to a premultiplied WebGL2 texture.
   */
  uploadCanvasToTexture(
    gl: WebGL2RenderingContext,
    canvas: HTMLCanvasElement,
    existingTexture?: WebGLTexture | null,
  ): WebGLTexture {
    const tex = existingTexture ?? gl.createTexture();
    if (!tex) {
      throw new Error('Failed to allocate WebGLTexture in TextRasterizer.');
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
   * Rasterizes `<text>` and uploads it to a premultiplied WebGL2 texture with LRU caching.
   */
  rasterizeToTexture(
    options: TextRasterOptions,
    glOverride?: WebGL2RenderingContext,
  ): TextRasterTextureResult | null {
    const gl = glOverride ?? this.gl;
    if (!gl) return null;
    this.gl = gl;

    const fullKey = options.cacheKey
      ? `f${this.fontRevision}|${options.cacheKey}`
      : undefined;

    if (fullKey) {
      const hit = this.cache.get(fullKey);
      if (hit) {
        this.cache.delete(fullKey);
        this.cache.set(fullKey, hit);
        return hit;
      }
    }

    const rendered = this.rasterizeToCanvas(options);
    if (!rendered) return null;

    if (fullKey) {
      const texture = this.uploadCanvasToTexture(gl, rendered.canvas, null);
      const entry: CachedTextTexture = {
        texture,
        bounds: rendered.bounds,
        pixelWidth: rendered.canvas.width,
        pixelHeight: rendered.canvas.height,
      };
      this.cache.set(fullKey, entry);
      this.cacheBytes += entry.pixelWidth * entry.pixelHeight * 4;
      // Keys include the resolution scale, so an animated scale adds a new entry per step: bound by bytes too.
      while (
        this.cache.size > 1 &&
        (this.cache.size > this.maxCacheEntries || this.cacheBytes > MAX_TEXT_CACHE_BYTES)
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

  getFontRevision(): number {
    return this.fontRevision;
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
