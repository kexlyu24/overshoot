/**
 * Link resolution, preview metadata parsing, and download client for:
 * - Alight Motion share links (`alightcreative.com/am/share/u/<uid>/p/<pid>`,
 *   `alight.link/...`, `alight.page.link/...`)
 * - Direct HTTPS `.xml`, `.amproj`, `.absproj`, and `.zip` project URLs.
 *
 * URL mapping and share-page preview rules informed by AbsentMotion (Apache-2.0,
 * https://github.com/Comett1225/AbsentMotion).
 */

export const ALIGHT_STORAGE_HOST = 'firebasestorage.googleapis.com';
export const ALIGHT_STORAGE_ROOT = '/v0/b/alight-creative.appspot.com/o/';
export const MAX_PROJECT_DOWNLOAD_BYTES = 256 * 1024 * 1024; // 256 MiB
export const LINK_PROXY_STORAGE_KEY = 'overshoot:link-proxy-url:v1';

const ALIGHT_ID_SRC = '[A-Za-z0-9_-]{1,128}';
const ALIGHT_SHARE_PATH_RE = new RegExp(`^/am/(share/u/${ALIGHT_ID_SRC}/p/${ALIGHT_ID_SRC})/?$`);
const ALIGHT_SHORT_PATH_RE = /^\/[A-Za-z0-9_-]{1,256}\/?$/;
const ALIGHT_THUMB_NAME_RE = /^thumb-(?:tiny|small|med|large)\.(?:jpg|jpeg|png|webp)$/i;
const ALIGHT_THUMB_TOKEN_RE = /^token=[a-fA-F0-9-]{36}$/;

const META_TAG_RE = /<meta\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
const ATTR_RE = /([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const ENTITY_RE = /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|amp|quot|apos|lt|gt|nbsp);/gi;
const AM_COMMENT_RE = /amVersionString=([^\s>]+)|maxFFVer=(\d+)/g;

export interface AlightLinkPreview {
  title: string;
  description?: string;
  thumbnailUrl?: string;
  resolvedUrl: string;
  amVersion?: string;
  maxFFVer?: number;
}

export interface LinkDownloadProgress {
  loaded: number;
  total: number;
}

export interface LinkDownloadResult {
  bytes: Uint8Array;
  fileName: string;
  contentType: string;
  resolvedUrl: string;
}

export class ProjectLinkError extends Error {
  readonly code:
    | 'INVALID_URL'
    | 'PROXY_REQUIRED'
    | 'ALIGHT_UNAVAILABLE'
    | 'CORS_BLOCKED'
    | 'HTML_PAGE'
    | 'TOO_LARGE'
    | 'NETWORK'
    | 'ABORTED';

  constructor(code: ProjectLinkError['code'], message: string) {
    super(message);
    this.name = 'ProjectLinkError';
    this.code = code;
  }
}

export function isAlightShareHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'alight.link' ||
    lower === 'alight.page.link' ||
    lower === 'alightcreative.com' ||
    lower === 'www.alightcreative.com'
  );
}

export function isAlightShareUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') return true;
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return url.pathname.startsWith('/am/share/');
  }
  return false;
}

export function isStandardHttpsUrl(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    (url.port === '' || url.port === '443') &&
    !url.username &&
    !url.password &&
    !url.hash
  );
}

export function upgradeAlightHttps(url: URL): URL {
  if (url.protocol === 'http:' && isAlightShareUrl(url)) {
    const upgraded = new URL(url.toString());
    upgraded.protocol = 'https:';
    return upgraded;
  }
  return url;
}

export function isAlightSharePage(url: URL): boolean {
  if (!isStandardHttpsUrl(url)) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') {
    return ALIGHT_SHORT_PATH_RE.test(url.pathname) || (url.pathname === '/' && url.search.length > 1);
  }
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return ALIGHT_SHARE_PATH_RE.test(url.pathname);
  }
  return false;
}

/**
 * Maps a canonical Alight Motion share page URL:
 *   https://alightcreative.com/am/share/u/<uid>/p/<pid>
 * to its public Firebase Storage package archive URL:
 *   https://firebasestorage.googleapis.com/v0/b/alight-creative.appspot.com/o/share%2Fu%2F<uid>%2Fp%2F<pid>%2Fprojectfiles.zip?alt=media
 */
export function buildAlightPackageUrl(shareUrl: URL): URL | null {
  const httpsUrl = upgradeAlightHttps(shareUrl);
  if (!isAlightSharePage(httpsUrl)) return null;
  const match = ALIGHT_SHARE_PATH_RE.exec(httpsUrl.pathname);
  const objectPath = match?.[1];
  if (!objectPath) return null;
  const encodedPath = objectPath.replace(/\//g, '%2F');
  return new URL(
    `https://${ALIGHT_STORAGE_HOST}${ALIGHT_STORAGE_ROOT}${encodedPath}%2Fprojectfiles.zip?alt=media`,
  );
}

/**
 * Validates and parses user-entered link text into a safe URL.
 * Supports Alight Motion share URLs (with or without https:// prefix) and
 * arbitrary direct HTTPS URLs (e.g. GitHub raw, R2/S3, Dropbox direct, etc.).
 */
export function parseProjectLink(rawText: string): URL | null {
  const trimmed = rawText.replace(/^[\s\u200B-\u200D\uFEFF]+|[\s\u200B-\u200D\uFEFF]+$/g, '');
  if (!trimmed || trimmed.length > 8192) return null;
  // Reject backslashes and ASCII control characters
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (trimmed[i] === '\\' || code < 0x20 || code === 0x7f) return null;
  }

  let parsed: URL | null = null;
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  try {
    parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  if (!hasScheme) {
    // Only auto-prepend https:// for recognized Alight share links or explicit host.tld/path links
    if (isAlightSharePage(parsed)) return parsed;
    if (/^[a-z0-9.-]+\.[a-z]{2,}\/.+/i.test(trimmed) && !parsed.username && !parsed.password && !parsed.hash) {
      return parsed;
    }
    return null;
  }

  if (!parsed.hostname || parsed.username || parsed.password || parsed.hash) return null;
  if (parsed.protocol === 'https:') {
    if (isAlightShareHost(parsed.hostname) && !isAlightSharePage(parsed)) return null;
    return parsed;
  }
  if (parsed.protocol === 'http:' && isAlightShareUrl(parsed)) {
    const upgraded = upgradeAlightHttps(parsed);
    return isAlightSharePage(upgraded) ? upgraded : null;
  }
  return null;
}

/**
 * Extracts the first recognizable project link from free-form text (e.g., clipboard,
 * social media captions, or QR payload). Prefers Alight share links first.
 */
export function extractProjectLinkFromText(text: string): string | null {
  const tokens = text.match(/[^\s"'<>]+/g);
  if (!tokens) return null;

  let firstDirect: string | null = null;
  for (const rawToken of tokens) {
    const cleaned = rawToken
      .replace(/^[(\[{<"'«]+/g, '')
      .replace(/[.,)\]}!?;:"'»]+$/g, '');
    const parsed = parseProjectLink(cleaned);
    if (!parsed) continue;
    if (isAlightShareUrl(parsed)) return parsed.toString();
    if (!firstDirect) firstDirect = parsed.toString();
  }
  return firstDirect;
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(ENTITY_RE, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'nbsp') return ' ';
    const codePoint = lower.startsWith('#x')
      ? Number.parseInt(lower.slice(2), 16)
      : Number.parseInt(lower.slice(1), 10);
    if (
      Number.isFinite(codePoint) &&
      codePoint >= 0x20 &&
      codePoint <= 0x10ffff &&
      (codePoint < 0xd800 || codePoint > 0xdfff)
    ) {
      return String.fromCodePoint(codePoint);
    }
    return full;
  });
}

export function isValidAlightThumbnailUrl(sharePageUrl: URL, imageUrl: URL): boolean {
  if (!isStandardHttpsUrl(imageUrl)) return false;
  if (imageUrl.hostname.toLowerCase() !== ALIGHT_STORAGE_HOST) return false;
  const pkgUrl = buildAlightPackageUrl(sharePageUrl);
  if (!pkgUrl) return false;
  // Compare encoded directory prefix (everything before %2Fprojectfiles.zip)
  const expectedPrefix = pkgUrl.pathname.slice(0, pkgUrl.pathname.lastIndexOf('%2F'));
  const lastSep = imageUrl.pathname.lastIndexOf('%2F');
  if (lastSep < 0) return false;
  const imgPrefix = imageUrl.pathname.slice(0, lastSep);
  const imgName = imageUrl.pathname.slice(lastSep + 3);
  if (imgPrefix !== expectedPrefix || !ALIGHT_THUMB_NAME_RE.test(imgName)) return false;

  const queryParts = imageUrl.search.replace(/^\?/, '').split('&').filter(Boolean);
  if (!queryParts.includes('alt=media')) return false;
  return queryParts.every((part) => part === 'alt=media' || ALIGHT_THUMB_TOKEN_RE.test(part));
}

export function parseAlightPreviewHtml(
  html: string,
  resolvedShareUrl: URL,
): AlightLinkPreview | null {
  const fields: Record<string, string> = {};
  let tagMatch: RegExpExecArray | null;
  META_TAG_RE.lastIndex = 0;
  while ((tagMatch = META_TAG_RE.exec(html)) !== null) {
    const attrs: Record<string, string> = {};
    let attrMatch: RegExpExecArray | null;
    ATTR_RE.lastIndex = 0;
    while ((attrMatch = ATTR_RE.exec(tagMatch[0])) !== null) {
      const key = (attrMatch[1] ?? '').toLowerCase();
      const val = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (key) attrs[key] = val;
    }
    const prop = (attrs.property || attrs.name || '').toLowerCase();
    const content = attrs.content;
    if (prop && content !== undefined && content.length <= 2048) {
      fields[prop] = decodeHtmlEntities(content).trim();
    }
  }

  const title = (fields['og:title'] ?? '').slice(0, 160).trim();
  if (!title) return null;

  const description = (fields['og:description'] ?? '').slice(0, 400).trim() || undefined;
  let thumbnailUrl: string | undefined;
  if (fields['og:image']) {
    try {
      const imgUrl = new URL(fields['og:image']);
      if (isValidAlightThumbnailUrl(resolvedShareUrl, imgUrl)) {
        thumbnailUrl = imgUrl.toString();
      }
    } catch {
      // ignore invalid thumbnail URL
    }
  }

  let amVersion: string | undefined;
  let maxFFVer: number | undefined;
  let commentMatch: RegExpExecArray | null;
  AM_COMMENT_RE.lastIndex = 0;
  while ((commentMatch = AM_COMMENT_RE.exec(html)) !== null) {
    if (commentMatch[1]) amVersion = commentMatch[1];
    if (commentMatch[2]) {
      const parsedVer = Number.parseInt(commentMatch[2], 10);
      if (Number.isFinite(parsedVer)) maxFFVer = parsedVer;
    }
  }

  return {
    title,
    description,
    thumbnailUrl,
    resolvedUrl: resolvedShareUrl.toString(),
    amVersion,
    maxFFVer,
  };
}

export function normalizeProxyBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getSavedCustomProxyUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeProxyBaseUrl(window.localStorage.getItem(LINK_PROXY_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

export function setSavedCustomProxyUrl(url: string): string {
  const normalized = normalizeProxyBaseUrl(url);
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        window.localStorage.setItem(LINK_PROXY_STORAGE_KEY, normalized);
      } else {
        window.localStorage.removeItem(LINK_PROXY_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }
  return normalized;
}

export interface LinkProxyConfig {
  mode: 'vite-dev' | 'custom' | 'env' | 'none';
  previewEndpoint: string | null;
  downloadEndpoint: string | null;
  baseUrl: string;
}

export function resolveLinkProxyConfig(): LinkProxyConfig {
  const custom = getSavedCustomProxyUrl();
  if (custom) {
    return {
      mode: 'custom',
      baseUrl: custom,
      previewEndpoint: `${custom}/api/link-preview`,
      downloadEndpoint: `${custom}/api/link-download`,
    };
  }

  const envProxy = normalizeProxyBaseUrl(
    (import.meta.env?.VITE_LINK_PROXY_URL as string | undefined) ?? '',
  );
  if (envProxy) {
    return {
      mode: 'env',
      baseUrl: envProxy,
      previewEndpoint: `${envProxy}/api/link-preview`,
      downloadEndpoint: `${envProxy}/api/link-download`,
    };
  }

  if (import.meta.env?.DEV) {
    return {
      mode: 'vite-dev',
      baseUrl: 'Vite Dev Proxy (localhost)',
      previewEndpoint: '/__local/link-preview',
      downloadEndpoint: '/__local/link-download',
    };
  }

  return {
    mode: 'none',
    baseUrl: '',
    previewEndpoint: null,
    downloadEndpoint: null,
  };
}

function inferFileNameFromResponse(urlStr: string, contentDisposition: string | null, contentType: string): string {
  if (contentDisposition) {
    const utf8Match = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(contentDisposition);
    if (utf8Match?.[1]) {
      try {
        return decodeURIComponent(utf8Match[1].trim());
      } catch {
        // fallback below
      }
    }
    const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(contentDisposition);
    if (plainMatch?.[1]) return plainMatch[1].trim();
  }

  try {
    const u = new URL(urlStr);
    const decodedPath = decodeURIComponent(u.pathname);
    const leaf = decodedPath.split('/').filter(Boolean).pop();
    if (leaf && leaf.includes('.')) return leaf;
  } catch {
    // ignore
  }

  if (contentType.includes('zip') || contentType.includes('octet-stream')) {
    return 'project.amproj';
  }
  return 'project.xml';
}

async function readResponseWithProgress(
  res: Response,
  onProgress?: (progress: LinkDownloadProgress) => void,
): Promise<Uint8Array> {
  const contentLengthHeader = res.headers.get('content-length');
  const total = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : -1;
  if (Number.isFinite(total) && total > MAX_PROJECT_DOWNLOAD_BYTES) {
    throw new ProjectLinkError(
      'TOO_LARGE',
      `Project file exceeds the ${Math.round(MAX_PROJECT_DOWNLOAD_BYTES / (1024 * 1024))} MB safety limit.`,
    );
  }

  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > MAX_PROJECT_DOWNLOAD_BYTES) {
      throw new ProjectLinkError(
        'TOO_LARGE',
        `Project file exceeds the ${Math.round(MAX_PROJECT_DOWNLOAD_BYTES / (1024 * 1024))} MB safety limit.`,
      );
    }
    onProgress?.({ loaded: buf.byteLength, total: buf.byteLength });
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  onProgress?.({ loaded: 0, total: Number.isFinite(total) && total > 0 ? total : -1 });

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    loaded += value.byteLength;
    if (loaded > MAX_PROJECT_DOWNLOAD_BYTES) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      throw new ProjectLinkError(
        'TOO_LARGE',
        `Project file exceeds the ${Math.round(MAX_PROJECT_DOWNLOAD_BYTES / (1024 * 1024))} MB safety limit.`,
      );
    }
    chunks.push(value);
    onProgress?.({ loaded, total: Number.isFinite(total) && total > 0 ? total : -1 });
  }

  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  onProgress?.({ loaded, total: loaded });
  return merged;
}

export async function fetchAlightLinkPreview(
  url: URL,
  signal?: AbortSignal,
): Promise<AlightLinkPreview | null> {
  if (!isAlightShareUrl(url)) return null;
  const proxy = resolveLinkProxyConfig();
  if (!proxy.previewEndpoint) return null;

  const endpoint = `${proxy.previewEndpoint}?url=${encodeURIComponent(url.toString())}`;
  const res = await fetch(endpoint, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) return null;
  const data = (await res.json()) as Partial<AlightLinkPreview> | null;
  if (!data || typeof data.title !== 'string' || !data.title.trim()) return null;
  return {
    title: data.title,
    description: typeof data.description === 'string' ? data.description : undefined,
    thumbnailUrl: typeof data.thumbnailUrl === 'string' ? data.thumbnailUrl : undefined,
    resolvedUrl: typeof data.resolvedUrl === 'string' ? data.resolvedUrl : url.toString(),
    amVersion: typeof data.amVersion === 'string' ? data.amVersion : undefined,
    maxFFVer: typeof data.maxFFVer === 'number' ? data.maxFFVer : undefined,
  };
}

/**
 * Downloads a project file (`.xml`, `.amproj`, `.absproj`, `.zip`, or Alight Motion share package)
 * from a URL, streaming download progress.
 */
export async function downloadProjectFromLink(
  rawUrl: URL,
  opts?: {
    onProgress?: (progress: LinkDownloadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<LinkDownloadResult> {
  const url = upgradeAlightHttps(rawUrl);
  const alight = isAlightShareUrl(url);
  const proxy = resolveLinkProxyConfig();

  const handleProxyResponse = async (res: Response): Promise<LinkDownloadResult> => {
    if (!res.ok) {
      let detail = `Download failed (HTTP ${res.status})`;
      let code: ProjectLinkError['code'] = alight && res.status >= 400 && res.status < 500
        ? 'ALIGHT_UNAVAILABLE'
        : 'NETWORK';
      try {
        const errJson = (await res.json()) as { error?: string; code?: string };
        if (errJson.error) detail = errJson.error;
        if (errJson.code === 'HTML_PAGE') code = 'HTML_PAGE';
        else if (errJson.code === 'TOO_LARGE') code = 'TOO_LARGE';
        else if (errJson.code === 'ALIGHT_UNAVAILABLE') code = 'ALIGHT_UNAVAILABLE';
      } catch {
        // non-JSON error body
      }
      throw new ProjectLinkError(code, detail);
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      throw new ProjectLinkError(
        'HTML_PAGE',
        'That link returned a web page instead of an XML or project package file.',
      );
    }

    const bytes = await readResponseWithProgress(res, opts?.onProgress);
    const resolvedUrl = res.headers.get('x-resolved-url') || url.toString();
    const fileName = inferFileNameFromResponse(
      resolvedUrl,
      res.headers.get('content-disposition'),
      contentType,
    );
    return { bytes, fileName, contentType, resolvedUrl };
  };

  try {
    if (alight) {
      if (!proxy.downloadEndpoint) {
        throw new ProjectLinkError(
          'PROXY_REQUIRED',
          'Alight Motion share links require a CORS relay proxy when running from static hosting. Configure a Cloudflare Worker proxy URL in Link Proxy Settings, or run Overshoot locally with Vite dev server.',
        );
      }
      const endpoint = `${proxy.downloadEndpoint}?url=${encodeURIComponent(url.toString())}`;
      const res = await fetch(endpoint, { method: 'GET', cache: 'no-store', signal: opts?.signal });
      return await handleProxyResponse(res);
    }

    // For direct HTTPS links (GitHub Raw, R2, S3, etc.): try direct browser fetch first!
    try {
      const directRes = await fetch(url.toString(), {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        signal: opts?.signal,
      });
      if (directRes.ok) {
        const contentType = (directRes.headers.get('content-type') ?? '').toLowerCase();
        if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
          throw new ProjectLinkError(
            'HTML_PAGE',
            'That link returned an HTML web page instead of a direct .xml, .amproj, or .zip file.',
          );
        }
        const bytes = await readResponseWithProgress(directRes, opts?.onProgress);
        const fileName = inferFileNameFromResponse(
          directRes.url || url.toString(),
          directRes.headers.get('content-disposition'),
          contentType,
        );
        return {
          bytes,
          fileName,
          contentType,
          resolvedUrl: directRes.url || url.toString(),
        };
      }
      if (!proxy.downloadEndpoint) {
        throw new ProjectLinkError('NETWORK', `Server returned HTTP ${directRes.status}.`);
      }
    } catch (directErr) {
      if (directErr instanceof ProjectLinkError) throw directErr;
      if (directErr instanceof DOMException && directErr.name === 'AbortError') {
        throw new ProjectLinkError('ABORTED', 'Download cancelled.');
      }
      // Likely CORS failure — fall through to proxy if available
      if (!proxy.downloadEndpoint) {
        throw new ProjectLinkError(
          'CORS_BLOCKED',
          'The host blocked browser downloads (CORS). Use a CORS-enabled direct link (like GitHub Raw or R2) or configure a Link Proxy URL.',
        );
      }
    }

    const endpoint = `${proxy.downloadEndpoint}?url=${encodeURIComponent(url.toString())}`;
    const proxyRes = await fetch(endpoint, { method: 'GET', cache: 'no-store', signal: opts?.signal });
    return await handleProxyResponse(proxyRes);
  } catch (err) {
    if (err instanceof ProjectLinkError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ProjectLinkError('ABORTED', 'Download cancelled.');
    }
    throw new ProjectLinkError(
      'NETWORK',
      err instanceof Error ? err.message : 'Network error while downloading project link.',
    );
  }
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
