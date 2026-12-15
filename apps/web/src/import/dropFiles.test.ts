import { describe, expect, it } from 'vitest';
import { sortDroppedFiles, unlinkedMediaNames } from './dropFiles.js';

const file = (name: string, type = '') => ({ name, type });

describe('dropped files', () => {
  const names = unlinkedMediaNames([
    { uri: 'am://media/Missing%20Clip.mp4', status: 'missing' },
    { uri: 'am://media/placeholder.png', status: 'synthetic', fileName: 'Logo.PNG' },
    { uri: 'local://x/clip.mp4', status: 'linked', fileName: 'clip.mp4' },
  ]);

  it('collects names of media that still need a file', () => {
    expect([...names].sort()).toEqual(['logo.png', 'missing clip.mp4', 'placeholder.png']);
  });

  it('opens projects, relinks unlinked media, imports the rest, ignores other files', () => {
    const sorted = sortDroppedFiles(
      [
        file('Missing Clip.mp4', 'video/mp4'),
        file('clip.mp4', 'video/mp4'), // already linked: a second layer, not a relink
        file('new song.mp3'),
        file('logo.png', 'image/png'),
        file('project.amproj'),
        file('other.xml', 'text/xml'),
        file('notes.txt', 'text/plain'),
      ],
      names,
    );
    expect(sorted.project?.name).toBe('project.amproj');
    expect(sorted.relink.map((f) => f.name)).toEqual(['Missing Clip.mp4', 'logo.png']);
    expect(sorted.importAsLayers.map((f) => f.name)).toEqual(['clip.mp4', 'new song.mp3']);
    expect(sorted.ignored.map((f) => f.name)).toEqual(['other.xml', 'notes.txt']);
  });
});
