import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  isZipBytes,
  normalizeZipEntryPath,
  parseManifestTxt,
  unpackProjectPayload,
} from './projectPackage.js';

const SAMPLE_SCENE_XML = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<scene title="Alight Package Demo" width="1080" height="1920" fps="60" totalTime="4000" bgcolor="#ff000000">
  <media uri="amproj:photo1.png" filename="photo1.png" type="image/png" width="512" height="512" sig="deadbeef1234" />
  <media uri="am-docs:audio1.mp3" filename="beat.mp3" type="audio/mpeg" duration="4000" sig="cafebabe5678" />
  <shape id="1" label="Photo" startTime="0" endTime="4000" fillType="media" fillImage="amproj:photo1.png">
    <transform />
  </shape>
  <audio id="2" label="Music" startTime="0" endTime="4000" src="am-docs:audio1.mp3" />
</scene>`;

describe('projectPackage ZIP / .amproj unpacker', () => {
  it('parses Alight Motion manifest.txt 2-column and 3-column entries', () => {
    const map = parseManifestTxt(
      'deadbeef1234:proxy111:media_a.png\ncafebabe5678:track_b.mp3\ninvalid_line\n',
    );
    expect(map.get('deadbeef1234')).toBe('media_a.png');
    expect(map.get('proxy111')).toBe('media_a.png');
    expect(map.get('cafebabe5678')).toBe('track_b.mp3');
  });

  it('rejects zip-slip path traversal entries', () => {
    expect(normalizeZipEntryPath('../evil.xml')).toBeNull();
    expect(normalizeZipEntryPath('folder/../../evil.png')).toBeNull();
    expect(normalizeZipEntryPath('/safe/sub/file.xml')).toBe('safe/sub/file.xml');
  });

  it('unpacks a raw XML payload cleanly', () => {
    const bytes = strToU8(SAMPLE_SCENE_XML);
    expect(isZipBytes(bytes)).toBe(false);
    const pkg = unpackProjectPayload(bytes, 'demo.xml');
    expect(pkg.kind).toBe('xml');
    expect(pkg.scenes).toHaveLength(1);
    expect(pkg.scenes[0]!.title).toBe('Alight Package Demo');
    expect(pkg.scenes[0]!.mediaCount).toBe(2);
    expect(pkg.scenes[0]!.linkedMedia).toHaveLength(0);
  });

  it('unpacks an Alight Motion .amproj / projectfiles.zip and auto-resolves media via manifest.txt sigs', () => {
    const archive = zipSync({
      'manifest.txt': strToU8(
        'deadbeef1234:proxy_img:hashed_001.png\ncafebabe5678:hashed_002.mp3\n',
      ),
      'project.xml': strToU8(SAMPLE_SCENE_XML),
      'hashed_001.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      'hashed_002.mp3': new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00]),
    });

    expect(isZipBytes(archive)).toBe(true);
    const pkg = unpackProjectPayload(archive, 'projectfiles.zip');
    expect(pkg.kind).toBe('package');
    expect(pkg.scenes).toHaveLength(1);

    const scene = pkg.scenes[0]!;
    expect(scene.title).toBe('Alight Package Demo');
    expect(scene.layerCount).toBe(2);
    expect(scene.missingMediaUris).toEqual([]);
    expect(scene.linkedMedia).toHaveLength(2);

    const photo = scene.linkedMedia.find((m) => m.uri === 'amproj:photo1.png');
    expect(photo?.fileName).toBe('photo1.png');
    expect(photo?.mimeType).toBe('image/png');
    expect(photo?.blob.size).toBe(8);

    const audio = scene.linkedMedia.find((m) => m.uri === 'am-docs:audio1.mp3');
    expect(audio?.fileName).toBe('beat.mp3');
    expect(audio?.mimeType).toBe('audio/mpeg');
    expect(audio?.blob.size).toBe(5);
  });

  it('unpacks an AbsentMotion-style manifest.json package with bundled fonts', () => {
    const manifestJson = JSON.stringify({
      format: 'absentmotion-package',
      project: 'scene.xml',
      media: [{ uri: 'amproj:photo1.png', entry: 'media/hero.png' }],
      fonts: [{ font: 'imported?name=Custom.ttf', entry: 'fonts/Custom.ttf' }],
    });
    const archive = zipSync({
      'manifest.json': strToU8(manifestJson),
      'scene.xml': strToU8(SAMPLE_SCENE_XML),
      'media/hero.png': new Uint8Array([1, 2, 3, 4]),
      'fonts/Custom.ttf': new Uint8Array([0, 1, 0, 0, 9, 9]),
    });

    const pkg = unpackProjectPayload(archive, 'demo.absproj');
    expect(pkg.scenes).toHaveLength(1);
    expect(pkg.scenes[0]!.linkedMedia.map((m) => m.uri)).toContain('amproj:photo1.png');
    expect(pkg.fonts).toHaveLength(1);
    expect(pkg.fonts[0]!.fileName).toBe('Custom.ttf');
  });
});
