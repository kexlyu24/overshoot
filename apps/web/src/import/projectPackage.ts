/**
 * Unpacker for Alight Motion `.amproj` / `projectfiles.zip`, AbsentMotion `.absproj`,
 * bare `.zip` archives containing scene XML + media, and plain `.xml` files.
 *
 * Package manifest (`manifest.txt` hash:proxyHash:filename) and URI remapping rules
 * match Alight Motion's package format (`uZ/M.java`) and AbsentMotion's `Importer.kt`
 * (Apache-2.0, https://github.com/Comett1225/AbsentMotion).
 */
import { unzipSync } from 'fflate';
import { parseProject, type AmLayer, type AmMediaItem, type AmProject } from '@web-motion/am-core';

const MAX_ZIP_ENTRIES = 2000;
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024; // 512 MiB
const MAX_XML_BYTES = 32 * 1024 * 1024; // 32 MiB
const MAX_FONT_BYTES = 32 * 1024 * 1024; // 32 MiB

const FONT_EXT_RE = /\.(ttf|otf|woff2?|ttc)$/i;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  '3gp': 'video/3gpp',
  '3gpp': 'video/3gpp',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/opus',
  weba: 'audio/webm',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

export interface ResolvedPackageMedia {
  uri: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  entryPath: string;
}

export interface ExtractedPackageFont {
  fileName: string;
  data: ArrayBuffer;
  entryPath: string;
  declaredFontKey?: string;
}

export interface UnpackedSceneEntry {
  xml: string;
  fileName: string;
  title: string;
  width: number;
  height: number;
  fps: number;
  totalTime: number;
  layerCount: number;
  mediaCount: number;
  linkedMedia: ResolvedPackageMedia[];
  missingMediaUris: string[];
}

export interface UnpackedProjectPackage {
  kind: 'xml' | 'package';
  sourceName: string;
  scenes: UnpackedSceneEntry[];
  fonts: ExtractedPackageFont[];
  totalEntries: number;
}

export function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

export function normalizeZipEntryPath(rawPath: string): string | null {
  const cleaned = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.endsWith('/')) return null;
  const parts = cleaned.split('/');
  const safeParts: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') return null; // Reject path traversal
    safeParts.push(part);
  }
  return safeParts.length > 0 ? safeParts.join('/') : null;
}

function entryLeaf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

function inferMimeType(fileName: string, declaredType?: string): string {
  if (declaredType && declaredType.includes('/')) return declaredType;
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/**
 * Parses Alight Motion `manifest.txt`.
 * Each line is either:
 *   `<hash>:<proxyHash>:<filename>`
 * or:
 *   `<hash>:<filename>`
 * Maps both `<hash>` and `<proxyHash>` to `<filename>` for reliable lookup.
 */
export function parseManifestTxt(text: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes(':')) continue;
    const firstColon = line.indexOf(':');
    const hash = line.slice(0, firstColon).trim();
    const rest = line.slice(firstColon + 1);
    const secondColon = rest.indexOf(':');
    if (secondColon >= 0) {
      const proxyHash = rest.slice(0, secondColon).trim();
      const filename = rest.slice(secondColon + 1).trim();
      if (hash && filename) map.set(hash, filename);
      if (proxyHash && filename && !map.has(proxyHash)) map.set(proxyHash, filename);
    } else {
      const filename = rest.trim();
      if (hash && filename) map.set(hash, filename);
    }
  }
  return map;
}

interface ParsedManifestJson {
  projectEntry?: string;
  mediaByUri: Map<string, string>;
  fontsByEntry: Map<string, string>;
}

export function parseManifestJson(text: string): ParsedManifestJson {
  const mediaByUri = new Map<string, string>();
  const fontsByEntry = new Map<string, string>();
  let projectEntry: string | undefined;

  try {
    const parsed = JSON.parse(text) as {
      project?: unknown;
      media?: Array<{ uri?: unknown; entry?: unknown }>;
      fonts?: Array<{ font?: unknown; entry?: unknown }>;
    };
    if (typeof parsed.project === 'string' && parsed.project.trim()) {
      projectEntry = parsed.project.trim();
    }
    if (Array.isArray(parsed.media)) {
      for (const item of parsed.media) {
        if (typeof item?.uri === 'string' && typeof item?.entry === 'string') {
          mediaByUri.set(item.uri, item.entry);
        }
      }
    }
    if (Array.isArray(parsed.fonts)) {
      for (const item of parsed.fonts) {
        if (typeof item?.entry === 'string' && typeof item?.font === 'string') {
          fontsByEntry.set(item.entry, item.font);
        }
      }
    }
  } catch {
    // Ignore malformed manifest.json; fall back to scanning XML entries
  }

  return { projectEntry, mediaByUri, fontsByEntry };
}

function findZipEntryKey(reference: string, allKeys: string[]): string | null {
  const normalized = normalizeZipEntryPath(reference);
  if (!normalized) return null;
  const exact = allKeys.find((k) => k === normalized);
  if (exact) return exact;

  const lowerNorm = normalized.toLowerCase();
  const ciExact = allKeys.find((k) => k.toLowerCase() === lowerNorm);
  if (ciExact) return ciExact;

  const suffix = `/${lowerNorm}`;
  const suffixMatch = allKeys.find((k) => k.toLowerCase().endsWith(suffix));
  if (suffixMatch) return suffixMatch;

  const targetLeaf = entryLeaf(normalized).toLowerCase();
  return allKeys.find((k) => entryLeaf(k).toLowerCase() === targetLeaf) ?? null;
}

function collectProjectMediaRefs(
  project: AmProject,
  mediaMap: Map<string, AmMediaItem>,
  referencedUris: Set<string>,
): void {
  for (const item of project.media) {
    if (!item.uri) continue;
    if (!mediaMap.has(item.uri)) {
      mediaMap.set(item.uri, item);
    }
    referencedUris.add(item.uri);
  }

  const walkLayers = (layers: AmLayer[]) => {
    for (const layer of layers) {
      if (layer.fillImage) referencedUris.add(layer.fillImage);
      if (layer.fillVideo) referencedUris.add(layer.fillVideo);
      if (layer.src) referencedUris.add(layer.src);
      if (layer.nestedScene) {
        collectProjectMediaRefs(layer.nestedScene, mediaMap, referencedUris);
      }
    }
  };

  walkLayers(project.layers);
}

function stripXmlBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function uint8ToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Unpacks a project payload (raw `.xml` or ZIP archive `.amproj` / `.absproj` / `.zip`).
 * Returns all parsed scenes plus auto-resolved media blobs and bundled fonts.
 */
export function unpackProjectPayload(
  bytes: Uint8Array,
  sourceName: string,
): UnpackedProjectPackage {
  const decoder = new TextDecoder('utf-8');

  if (!isZipBytes(bytes)) {
    if (bytes.byteLength > MAX_XML_BYTES) {
      throw new Error('XML file exceeds the 32 MB safety limit.');
    }
    const xml = stripXmlBom(decoder.decode(bytes));
    if (!xml.trimStart().startsWith('<')) {
      throw new Error('Unsupported file format: expected Alight Motion XML or .amproj/.zip package.');
    }
    const parsed = parseProject(xml);
    const mediaMap = new Map<string, AmMediaItem>();
    const uris = new Set<string>();
    collectProjectMediaRefs(parsed, mediaMap, uris);
    return {
      kind: 'xml',
      sourceName,
      totalEntries: 1,
      fonts: [],
      scenes: [
        {
          xml,
          fileName: sourceName.endsWith('.xml') ? sourceName : `${sourceName}.xml`,
          title: parsed.scene.title || sourceName.replace(/\.xml$/i, ''),
          width: parsed.scene.width,
          height: parsed.scene.height,
          fps: parsed.scene.fps,
          totalTime: parsed.scene.totalTime,
          layerCount: parsed.layers.length,
          mediaCount: uris.size,
          linkedMedia: [],
          missingMediaUris: Array.from(uris),
        },
      ],
    };
  }

  let entryCount = 0;
  let totalUnpacked = 0;
  const rawEntries = unzipSync(bytes, {
    filter(file) {
      entryCount += 1;
      if (entryCount > MAX_ZIP_ENTRIES) {
        throw new Error(`Package contains too many files (limit: ${MAX_ZIP_ENTRIES}).`);
      }
      totalUnpacked += file.originalSize;
      if (totalUnpacked > MAX_UNPACKED_BYTES) {
        throw new Error(
          `Unpacked package exceeds the ${Math.round(MAX_UNPACKED_BYTES / (1024 * 1024))} MB safety limit.`,
        );
      }
      return true;
    },
  });

  const filesByPath = new Map<string, Uint8Array>();
  for (const [rawKey, data] of Object.entries(rawEntries)) {
    const safePath = normalizeZipEntryPath(rawKey);
    if (!safePath) continue;
    // Ignore macOS AppleDouble junk files
    if (safePath.startsWith('__MACOSX/') || entryLeaf(safePath).startsWith('._')) continue;
    filesByPath.set(safePath, data);
  }

  const allKeys = Array.from(filesByPath.keys());
  let sigToFilename = new Map<string, string>();
  let jsonManifest: ParsedManifestJson = {
    mediaByUri: new Map(),
    fontsByEntry: new Map(),
  };

  for (const key of allKeys) {
    const leaf = entryLeaf(key).toLowerCase();
    const data = filesByPath.get(key)!;
    if (leaf === 'manifest.txt' && data.byteLength <= MAX_XML_BYTES) {
      sigToFilename = parseManifestTxt(decoder.decode(data));
    } else if (leaf === 'manifest.json' && data.byteLength <= MAX_XML_BYTES) {
      jsonManifest = parseManifestJson(decoder.decode(data));
    }
  }

  const declaredProjectKey = jsonManifest.projectEntry
    ? findZipEntryKey(jsonManifest.projectEntry, allKeys)
    : null;

  const manifestMediaKeys = new Set<string>();
  for (const ref of [...sigToFilename.values(), ...jsonManifest.mediaByUri.values()]) {
    const found = findZipEntryKey(ref, allKeys);
    if (found) manifestMediaKeys.add(found);
  }

  const xmlCandidates = declaredProjectKey
    ? [declaredProjectKey]
    : allKeys.filter((k) => k.toLowerCase().endsWith('.xml') && !manifestMediaKeys.has(k));

  const scenes: UnpackedSceneEntry[] = [];
  for (const xmlKey of xmlCandidates) {
    const data = filesByPath.get(xmlKey);
    if (!data || data.byteLength > MAX_XML_BYTES) continue;
    const xml = stripXmlBom(decoder.decode(data));
    if (!xml.trimStart().startsWith('<')) continue;

    let parsed: AmProject;
    try {
      parsed = parseProject(xml);
    } catch {
      // Skip non-scene XML files inside the archive
      continue;
    }

    const mediaMap = new Map<string, AmMediaItem>();
    const referencedUris = new Set<string>();
    collectProjectMediaRefs(parsed, mediaMap, referencedUris);

    const linkedMedia: ResolvedPackageMedia[] = [];
    const missingMediaUris: string[] = [];

    for (const uri of referencedUris) {
      const meta = mediaMap.get(uri);
      let entryKey: string | null = null;

      // 1. Explicit manifest.json URI map (.absproj)
      const jsonRef = jsonManifest.mediaByUri.get(uri);
      if (jsonRef) {
        entryKey = findZipEntryKey(jsonRef, allKeys);
      }

      // 2. Alight Motion manifest.txt `sig` -> filename map (.amproj / projectfiles.zip)
      if (!entryKey && meta?.sig) {
        const sigRef = sigToFilename.get(meta.sig);
        if (sigRef) {
          entryKey = findZipEntryKey(sigRef, allKeys);
        }
      }

      // 3. Direct URI scheme reference (amproj:<file>, am-docs:<file>, am:<file>)
      if (!entryKey && /^(?:amproj|am-docs|am):/i.test(uri)) {
        const afterScheme = uri.replace(/^(?:amproj|am-docs|am):\/?\/?/i, '');
        if (afterScheme) {
          entryKey = findZipEntryKey(afterScheme, allKeys);
          if (!entryKey && sigToFilename.has(afterScheme)) {
            entryKey = findZipEntryKey(sigToFilename.get(afterScheme)!, allKeys);
          }
        }
      }

      // 4. Fallback: match by declared filename or URI basename
      if (!entryKey && meta?.filename) {
        entryKey = findZipEntryKey(meta.filename, allKeys);
      }
      if (!entryKey) {
        const uriLeaf = uri.replace(/^[a-z0-9+.-]+:\/?\/?/i, '').split(/[\\/]/).pop();
        if (uriLeaf && uriLeaf.includes('.')) {
          entryKey = findZipEntryKey(uriLeaf, allKeys);
        }
      }

      if (entryKey) {
        const mediaBytes = filesByPath.get(entryKey);
        if (mediaBytes) {
          const displayFileName = meta?.filename || entryLeaf(entryKey);
          const mimeType = inferMimeType(entryLeaf(entryKey), meta?.type);
          const blob = new Blob([uint8ToArrayBuffer(mediaBytes)], { type: mimeType });
          linkedMedia.push({
            uri,
            fileName: displayFileName,
            mimeType,
            blob,
            entryPath: entryKey,
          });
          continue;
        }
      }

      missingMediaUris.push(uri);
    }

    scenes.push({
      xml,
      fileName: entryLeaf(xmlKey),
      title: parsed.scene.title || entryLeaf(xmlKey).replace(/\.xml$/i, '') || sourceName,
      width: parsed.scene.width,
      height: parsed.scene.height,
      fps: parsed.scene.fps,
      totalTime: parsed.scene.totalTime,
      layerCount: parsed.layers.length,
      mediaCount: referencedUris.size,
      linkedMedia,
      missingMediaUris,
    });
  }

  if (scenes.length === 0) {
    throw new Error('No valid Alight Motion <scene> XML was found inside this package.');
  }

  // Extract bundled fonts (either listed in manifest.json or font files in the archive)
  const fonts: ExtractedPackageFont[] = [];
  const seenFontEntries = new Set<string>();
  for (const [entryRef, fontKey] of jsonManifest.fontsByEntry.entries()) {
    const resolved = findZipEntryKey(entryRef, allKeys);
    if (!resolved || seenFontEntries.has(resolved)) continue;
    const data = filesByPath.get(resolved);
    if (!data || data.byteLength === 0 || data.byteLength > MAX_FONT_BYTES) continue;
    seenFontEntries.add(resolved);
    fonts.push({
      fileName: entryLeaf(resolved),
      data: uint8ToArrayBuffer(data),
      entryPath: resolved,
      declaredFontKey: fontKey,
    });
  }
  for (const key of allKeys) {
    if (seenFontEntries.has(key) || !FONT_EXT_RE.test(key)) continue;
    const data = filesByPath.get(key);
    if (!data || data.byteLength === 0 || data.byteLength > MAX_FONT_BYTES) continue;
    seenFontEntries.add(key);
    fonts.push({
      fileName: entryLeaf(key),
      data: uint8ToArrayBuffer(data),
      entryPath: key,
    });
  }

  return {
    kind: 'package',
    sourceName,
    scenes,
    fonts,
    totalEntries: allKeys.length,
  };
}
