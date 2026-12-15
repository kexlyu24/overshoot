import { describe, expect, it } from 'vitest';
import {
  buildAlightPackageUrl,
  extractProjectLinkFromText,
  isAlightSharePage,
  isAlightShareUrl,
  isValidAlightThumbnailUrl,
  parseAlightPreviewHtml,
  parseProjectLink,
} from './projectLink.js';

describe('projectLink URL parsing and Alight Motion package mapping', () => {
  const sampleShare =
    'https://alightcreative.com/am/share/u/byhkuZo051ffrGeIctxt2MeGu6C2/p/8gct4R38q2-02035021106af594';

  it('parses canonical Alight Motion share links and maps to Firebase Storage projectfiles.zip', () => {
    const parsed = parseProjectLink(sampleShare);
    expect(parsed).not.toBeNull();
    expect(isAlightShareUrl(parsed!)).toBe(true);
    expect(isAlightSharePage(parsed!)).toBe(true);

    const pkgUrl = buildAlightPackageUrl(parsed!);
    expect(pkgUrl?.toString()).toBe(
      'https://firebasestorage.googleapis.com/v0/b/alight-creative.appspot.com/o/share%2Fu%2FbyhkuZo051ffrGeIctxt2MeGu6C2%2Fp%2F8gct4R38q2-02035021106af594%2Fprojectfiles.zip?alt=media',
    );
  });

  it('accepts Alight links without scheme or with http:// and upgrades to https://', () => {
    const bare = parseProjectLink('alightcreative.com/am/share/u/abc123/p/def456');
    expect(bare?.toString()).toBe('https://alightcreative.com/am/share/u/abc123/p/def456');

    const httpShort = parseProjectLink('http://alight.link/Xyz12345');
    expect(httpShort?.toString()).toBe('https://alight.link/Xyz12345');
    expect(isAlightSharePage(httpShort!)).toBe(true);
  });

  it('extracts Alight share links from free-form captions with punctuation', () => {
    const caption = `Preset 5MB free nih! (${sampleShare}). Enjoy editing!`;
    expect(extractProjectLinkFromText(caption)).toBe(sampleShare);
  });

  it('accepts direct HTTPS URLs and rejects unsafe schemes, credentials, and fragments', () => {
    expect(parseProjectLink('https://example.com/presets/demo.xml')?.toString()).toBe(
      'https://example.com/presets/demo.xml',
    );
    expect(parseProjectLink('javascript:alert(1)')).toBeNull();
    expect(parseProjectLink('file:///C:/secret.xml')).toBeNull();
    expect(parseProjectLink('https://user:pass@example.com/a.xml')).toBeNull();
    expect(parseProjectLink('https://example.com/a.xml#hash')).toBeNull();
    expect(parseProjectLink('https://alightcreative.com/not-a-share')).toBeNull();
  });

  it('parses OpenGraph preview metadata and validates Firebase Storage thumbnail URL', () => {
    const shareUrl = parseProjectLink(sampleShare)!;
    const validThumb =
      'https://firebasestorage.googleapis.com/v0/b/alight-creative.appspot.com/o/share%2Fu%2FbyhkuZo051ffrGeIctxt2MeGu6C2%2Fp%2F8gct4R38q2-02035021106af594%2Fthumb-small.jpg?alt=media&token=b9c434a4-4b85-4b7f-b14d-3bc3a478aebf';
    const html = `<!doctype html><html><head>
      <meta property="og:title" content="oh adek sayang &amp; prstcuyz" />
      <meta property="og:description" content="This Alight Motion package contains 1 project, total 5.3 MB." />
      <meta property="og:image" content="${validThumb}" />
      <!-- amVersionCode=1028425 amVersionString=5.0.273.1028425 maxFFVer=106 -->
    </head></html>`;

    const preview = parseAlightPreviewHtml(html, shareUrl);
    expect(preview).toEqual({
      title: 'oh adek sayang & prstcuyz',
      description: 'This Alight Motion package contains 1 project, total 5.3 MB.',
      thumbnailUrl: validThumb,
      resolvedUrl: sampleShare,
      amVersion: '5.0.273.1028425',
      maxFFVer: 106,
    });

    const evilThumb = new URL('https://evil.example.com/thumb-small.jpg?alt=media');
    expect(isValidAlightThumbnailUrl(shareUrl, evilThumb)).toBe(false);
  });
});
