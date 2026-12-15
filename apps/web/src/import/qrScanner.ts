/**
 * QR code image scanner for extracting Alight Motion share links and direct project URLs
 * from uploaded or pasted QR code images (e.g. presets shared on TikTok/Instagram).
 *
 * Uses native `BarcodeDetector` when available (supports multiple QR codes in one image)
 * and falls back to `jsQR` (with transparent-on-white flattening, polarity inversion,
 * and 2x upscaling for small QR images) so scanning works across all browsers.
 */
import jsQR from 'jsqr';
import { extractProjectLinkFromText, isAlightShareUrl, parseProjectLink } from './projectLink.js';

const MAX_SCAN_SIDE = 2000;
const SMALL_QR_SIDE = 320;

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorCtor {
  new (opts?: { formats?: string[] }): NativeBarcodeDetector;
}

function getNativeQrDetector(): NativeBarcodeDetector | null {
  const g = globalThis as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor };
  if (typeof g.BarcodeDetector !== 'function') return null;
  try {
    return new g.BarcodeDetector({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

async function decodeImageSource(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode QR image.'));
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function renderToOpaqueCanvas(
  source: CanvasImageSource,
  targetW: number,
  targetH: number,
): { canvas: HTMLCanvasElement; imageData: ImageData } {
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('2D canvas context unavailable for QR scanning.');
  }
  // Composite transparent PNGs onto white background so QR contrast stays intact
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = targetW < 640 ? false : true;
  ctx.drawImage(source, 0, 0, targetW, targetH);
  return { canvas, imageData: ctx.getImageData(0, 0, targetW, targetH) };
}

function collectValidLinks(rawValues: string[]): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawValues) {
    const direct = parseProjectLink(raw);
    const candidate = direct ? direct.toString() : extractProjectLinkFromText(raw);
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    found.push(candidate);
  }

  // If the image contains Alight Motion share links alongside unrelated website links,
  // prioritize Alight share links and explicit project file URLs (matches AbsentMotion ProjectQr.kt)
  const parsed = found.map((link) => ({ link, url: parseProjectLink(link) }));
  if (parsed.some((p) => p.url && isAlightShareUrl(p.url))) {
    return parsed
      .filter((p) => {
        if (!p.url) return false;
        if (isAlightShareUrl(p.url)) return true;
        const leaf = p.url.pathname.split('/').pop() ?? '';
        return leaf.includes('.');
      })
      .map((p) => p.link);
  }

  return found;
}

export async function scanQrLinksFromImage(blob: Blob): Promise<string[]> {
  const decoded = await decodeImageSource(blob);
  try {
    const longest = Math.max(decoded.width, decoded.height);
    if (longest <= 0) return [];

    const scale = longest > MAX_SCAN_SIDE ? MAX_SCAN_SIDE / longest : 1;
    const scanW = Math.max(1, Math.round(decoded.width * scale));
    const scanH = Math.max(1, Math.round(decoded.height * scale));

    const rawPayloads: string[] = [];
    const detector = getNativeQrDetector();

    const scanCanvasPass = async (w: number, h: number) => {
      const { canvas, imageData } = renderToOpaqueCanvas(decoded.source, w, h);

      if (detector) {
        try {
          const results = await detector.detect(canvas);
          for (const r of results) {
            if (r.rawValue) rawPayloads.push(r.rawValue);
          }
        } catch {
          // Fall through to jsQR
        }
      }

      const jsQrRes = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (jsQrRes?.data) {
        rawPayloads.push(jsQrRes.data);
      }
    };

    await scanCanvasPass(scanW, scanH);

    // Upscale tiny QR codes (<= 320px) 2x if nothing was detected on the first pass
    if (rawPayloads.length === 0 && longest <= SMALL_QR_SIDE) {
      await scanCanvasPass(scanW * 2, scanH * 2);
    }

    return collectValidLinks(rawPayloads);
  } finally {
    decoded.cleanup();
  }
}
