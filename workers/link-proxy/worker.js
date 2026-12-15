/**
 * Overshoot Link Proxy — Cloudflare Worker
 *
 * Provides CORS-enabled `/api/link-preview` and `/api/link-download` endpoints
 * so static deployments (e.g. GitHub Pages) can preview & download Alight Motion
 * share packages (`alightcreative.com/am/share/...`, `alight.link/...`) and
 * non-CORS direct HTTPS `.xml` / `.amproj` / `.zip` links safely.
 *
 * URL mapping rules informed by AbsentMotion (Apache-2.0,
 * https://github.com/Comett1225/AbsentMotion).
 */

const ALIGHT_STORAGE_HOST = 'firebasestorage.googleapis.com';
const ALIGHT_STORAGE_ROOT = '/v0/b/alight-creative.appspot.com/o/';
const ALIGHT_ID_SRC = '[A-Za-z0-9_-]{1,128}';
const ALIGHT_SHARE_PATH_RE = new RegExp(`^/am/(share/u/${ALIGHT_ID_SRC}/p/${ALIGHT_ID_SRC})/?$`);
const ALIGHT_SHORT_PATH_RE = /^\/[A-Za-z0-9_-]{1,256}\/?$/;
const ALIGHT_ARCHIVE_PATH_RE = new RegExp(
  `^${ALIGHT_STORAGE_ROOT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}share%2Fu%2F${ALIGHT_ID_SRC}%2Fp%2F${ALIGHT_ID_SRC}%2Fprojectfiles\\.zip$`,
);
const ALIGHT_THUMB_NAME_RE = /^thumb-(?:tiny|small|med|large)\.(?:jpg|jpeg|png|webp)$/i;
const ALIGHT_THUMB_TOKEN_RE = /^token=[a-fA-F0-9-]{36}$/;

const META_TAG_RE = /<meta\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
const ATTR_RE = /([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const ENTITY_RE = /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|amp|quot|apos|lt|gt|nbsp);/gi;
const AM_COMMENT_RE = /amVersionString=([^\s>]+)|maxFFVer=(\d+)/g;

const MAX_SHARE_HTML_BYTES = 128 * 1024;
const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;
const MAX_REDIRECTS = 6;

function corsHeaders(request, env) {
  const allowed = (env?.ALLOWED_ORIGINS || '*').trim();
  const origin = request.headers.get('Origin') || '';
  let allowOrigin = '*';
  if (allowed !== '*') {
    const list = allowed.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = list.includes(origin) ? origin : list[0] || '';
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Disposition, X-Resolved-Url',
    'Vary': 'Origin',
  };
}

function jsonResponse(payload, status, request, env) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request, env),
    },
  });
}

function isPrivateOrLocalHostname(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

function isStandardPublicHttps(url) {
  return (
    url.protocol === 'https:' &&
    (url.port === '' || url.port === '443') &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !isPrivateOrLocalHostname(url.hostname)
  );
}

function isAlightShareUrl(url) {
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') return true;
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return url.pathname.startsWith('/am/share/');
  }
  return false;
}

function isAlightSharePage(url) {
  if (!isStandardPublicHttps(url)) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'alight.link' || host === 'alight.page.link') {
    return ALIGHT_SHORT_PATH_RE.test(url.pathname) || (url.pathname === '/' && url.search.length > 1);
  }
  if (host === 'alightcreative.com' || host === 'www.alightcreative.com') {
    return ALIGHT_SHARE_PATH_RE.test(url.pathname);
  }
  return false;
}

function isAlightArchiveUrl(url) {
  return (
    isStandardPublicHttps(url) &&
    url.hostname.toLowerCase() === ALIGHT_STORAGE_HOST &&
    ALIGHT_ARCHIVE_PATH_RE.test(url.pathname) &&
    url.search === '?alt=media'
  );
}

function buildAlightPackageUrl(shareUrl) {
  if (!isAlightSharePage(shareUrl)) return null;
  const match = ALIGHT_SHARE_PATH_RE.exec(shareUrl.pathname);
  const objectPath = match?.[1];
  if (!objectPath) return null;
  return new URL(
    `https://${ALIGHT_STORAGE_HOST}${ALIGHT_STORAGE_ROOT}${objectPath.replace(/\//g, '%2F')}%2Fprojectfiles.zip?alt=media`,
  );
}

function parseTarget(raw) {
  if (!raw || raw.length > 8192) return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol === 'http:' && isAlightShareUrl(url)) {
    url.protocol = 'https:';
  }
  return isStandardPublicHttps(url) ? url : null;
}

async function fetchSafe(initialUrl, allowHop) {
  let current = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allowHop(current)) {
      throw new Error('Disallowed redirect destination.');
    }
    const response = await fetch(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Overshoot-LinkProxy/1.0',
      },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return { response, finalUrl: current };
      current = new URL(location, current);
      continue;
    }
    return { response, finalUrl: current };
  }
  throw new Error('Too many redirects.');
}

function decodeEntities(input) {
  return input.replace(ENTITY_RE, (full, entity) => {
    const lower = entity.toLowerCase();
    if (lower === 'amp') return '&';
    if (lower === 'quot') return '"';
    if (lower === 'apos') return "'";
    if (lower === 'lt') return '<';
    if (lower === 'gt') return '>';
    if (lower === 'nbsp') return ' ';
    const cp = lower.startsWith('#x')
      ? Number.parseInt(lower.slice(2), 16)
      : Number.parseInt(lower.slice(1), 10);
    if (Number.isFinite(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
      return String.fromCodePoint(cp);
    }
    return full;
  });
}

function parsePreviewHtml(html, resolvedUrl) {
  const fields = {};
  META_TAG_RE.lastIndex = 0;
  let tagMatch;
  while ((tagMatch = META_TAG_RE.exec(html)) !== null) {
    const attrs = {};
    ATTR_RE.lastIndex = 0;
    let attrMatch;
    while ((attrMatch = ATTR_RE.exec(tagMatch[0])) !== null) {
      const k = (attrMatch[1] || '').toLowerCase();
      const v = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';
      if (k) attrs[k] = v;
    }
    const prop = (attrs.property || attrs.name || '').toLowerCase();
    if (prop && attrs.content !== undefined && attrs.content.length <= 2048) {
      fields[prop] = decodeEntities(attrs.content).trim();
    }
  }

  const title = (fields['og:title'] || '').slice(0, 160).trim();
  if (!title) return null;
  const description = (fields['og:description'] || '').slice(0, 400).trim() || undefined;

  let thumbnailUrl;
  const pkgUrl = buildAlightPackageUrl(resolvedUrl);
  if (fields['og:image'] && pkgUrl) {
    try {
      const imgUrl = new URL(fields['og:image']);
      const expectedPrefix = pkgUrl.pathname.slice(0, pkgUrl.pathname.lastIndexOf('%2F'));
      const lastSep = imgUrl.pathname.lastIndexOf('%2F');
      if (
        isStandardPublicHttps(imgUrl) &&
        imgUrl.hostname.toLowerCase() === ALIGHT_STORAGE_HOST &&
        lastSep >= 0 &&
        imgUrl.pathname.slice(0, lastSep) === expectedPrefix &&
        ALIGHT_THUMB_NAME_RE.test(imgUrl.pathname.slice(lastSep + 3))
      ) {
        const qp = imgUrl.search.replace(/^\?/, '').split('&').filter(Boolean);
        if (qp.includes('alt=media') && qp.every((p) => p === 'alt=media' || ALIGHT_THUMB_TOKEN_RE.test(p))) {
          thumbnailUrl = imgUrl.toString();
        }
      }
    } catch {
      // ignore invalid thumbnail URL
    }
  }

  let amVersion;
  let maxFFVer;
  AM_COMMENT_RE.lastIndex = 0;
  let commentMatch;
  while ((commentMatch = AM_COMMENT_RE.exec(html)) !== null) {
    if (commentMatch[1]) amVersion = commentMatch[1];
    if (commentMatch[2]) {
      const n = Number.parseInt(commentMatch[2], 10);
      if (Number.isFinite(n)) maxFFVer = n;
    }
  }

  return {
    title,
    description,
    thumbnailUrl,
    resolvedUrl: resolvedUrl.toString(),
    amVersion,
    maxFFVer,
  };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed.' }, 405, request, env);
    }

    const reqUrl = new URL(request.url);
    if (reqUrl.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'overshoot-link-proxy' }, 200, request, env);
    }

    const target = parseTarget(reqUrl.searchParams.get('url'));
    if (!target) {
      return jsonResponse({ error: 'Invalid or disallowed URL.' }, 400, request, env);
    }

    if (reqUrl.pathname === '/api/link-preview') {
      if (!isAlightSharePage(target)) {
        return jsonResponse({ error: 'Invalid Alight Motion share link.' }, 400, request, env);
      }
      try {
        const { response, finalUrl } = await fetchSafe(target, isAlightSharePage);
        if (!response.ok || !buildAlightPackageUrl(finalUrl)) {
          return jsonResponse({ error: 'Share link unavailable.' }, 404, request, env);
        }
        const buf = new Uint8Array(await response.arrayBuffer());
        if (buf.byteLength > MAX_SHARE_HTML_BYTES) {
          return jsonResponse({ error: 'Share page too large.' }, 413, request, env);
        }
        const preview = parsePreviewHtml(new TextDecoder('utf-8').decode(buf), finalUrl);
        if (!preview) {
          return jsonResponse({ error: 'Preview metadata not found.' }, 404, request, env);
        }
        return jsonResponse(preview, 200, request, env);
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Preview lookup failed.' }, 502, request, env);
      }
    }

    if (reqUrl.pathname === '/api/link-download') {
      const alight = isAlightShareUrl(target);
      try {
        let downloadTarget = target;
        let resolvedLabelUrl = target.toString();

        if (alight) {
          if (!isAlightSharePage(target)) {
            return jsonResponse(
              { code: 'ALIGHT_UNAVAILABLE', error: 'Unrecognized Alight Motion link.' },
              400,
              request,
              env,
            );
          }
          let canonical = target;
          if (!buildAlightPackageUrl(canonical)) {
            const resolved = await fetchSafe(target, isAlightSharePage);
            if (!resolved.response.ok || !buildAlightPackageUrl(resolved.finalUrl)) {
              return jsonResponse(
                { code: 'ALIGHT_UNAVAILABLE', error: 'Could not resolve Alight Motion link.' },
                404,
                request,
                env,
              );
            }
            canonical = resolved.finalUrl;
          }
          const pkgUrl = buildAlightPackageUrl(canonical);
          if (!pkgUrl) {
            return jsonResponse(
              { code: 'ALIGHT_UNAVAILABLE', error: 'Package URL unavailable.' },
              404,
              request,
              env,
            );
          }
          downloadTarget = pkgUrl;
          resolvedLabelUrl = canonical.toString();
        }

        const allowHop = alight ? isAlightArchiveUrl : isStandardPublicHttps;
        const { response, finalUrl } = await fetchSafe(downloadTarget, allowHop);
        if (!response.ok) {
          return jsonResponse(
            {
              code: alight && response.status >= 400 && response.status < 500 ? 'ALIGHT_UNAVAILABLE' : 'NETWORK',
              error: alight
                ? 'This Alight Motion package is unavailable or private.'
                : `Upstream returned HTTP ${response.status}.`,
            },
            response.status,
            request,
            env,
          );
        }

        const ct = response.headers.get('content-type') || 'application/octet-stream';
        if (ct.toLowerCase().includes('text/html') || ct.toLowerCase().includes('application/xhtml+xml')) {
          return jsonResponse(
            {
              code: 'HTML_PAGE',
              error: 'The URL returned a web page instead of an XML or .amproj/.zip file.',
            },
            415,
            request,
            env,
          );
        }

        const cl = Number.parseInt(response.headers.get('content-length') || '-1', 10);
        if (Number.isFinite(cl) && cl > MAX_DOWNLOAD_BYTES) {
          return jsonResponse(
            { code: 'TOO_LARGE', error: 'Archive exceeds 256 MB size limit.' },
            413,
            request,
            env,
          );
        }

        const headers = new Headers({
          'Content-Type': ct,
          'Cache-Control': 'no-store',
          'X-Resolved-Url': alight ? resolvedLabelUrl : finalUrl.toString(),
          ...corsHeaders(request, env),
        });
        if (Number.isFinite(cl) && cl > 0) headers.set('Content-Length', String(cl));
        const disp = response.headers.get('content-disposition');
        if (disp) headers.set('Content-Disposition', disp);

        return new Response(response.body, { status: 200, headers });
      } catch (err) {
        return jsonResponse({ error: err?.message || 'Download proxy error.' }, 502, request, env);
      }
    }

    return jsonResponse({ error: 'Not found.' }, 404, request, env);
  },
};
