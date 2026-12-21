import { describe, expect, it } from 'vitest';
import type { AmProject } from '@web-motion/am-core';
import type { MediaAssetEntry } from '@web-motion/am-render';
import { effectiveVisibilityOverrides, usesLinkedVideo } from './usePreviewCache.js';

const project = {
  layers: [
    { id: 'shown', hidden: false },
    { id: 'hiddenInFile', hidden: true },
    { id: 'group', nestedScene: { layers: [{ id: 'nested' }] } },
  ],
} as unknown as AmProject;

describe('effectiveVisibilityOverrides', () => {
  it('keeps only overrides that change what the composition shows', () => {
    expect(
      effectiveVisibilityOverrides(project, {
        shown: false, // hide, then show again: same frames as no override
        hiddenInFile: false, // revealed
        nested: true, // hidden inside the pre-comp
        elsewhere: true, // layer of another composition
      }),
    ).toEqual({ hiddenInFile: false, nested: true });
    expect(effectiveVisibilityOverrides(null, { shown: true })).toEqual({});
  });
});

describe('usesLinkedVideo', () => {
  const media = [
    { uri: 'v', kind: 'video', status: 'linked' },
    { uri: 'missing', kind: 'video', status: 'missing' },
    { uri: 'img', kind: 'image', status: 'linked' },
  ] as MediaAssetEntry[];
  const comp = (layers: object[]) => ({ layers }) as unknown as AmProject;

  it('finds visible linked video layers, also inside pre-comps', () => {
    expect(usesLinkedVideo(comp([{ tag: 'shape', fillVideo: 'v' }]), media)).toBe(true);
    expect(usesLinkedVideo(comp([{ tag: 'embedScene', nestedScene: comp([{ tag: 'video', src: 'v' }]) }]), media)).toBe(true);
  });

  it('ignores audio, hidden, missing and image media', () => {
    expect(usesLinkedVideo(comp([{ tag: 'audio', src: 'v' }]), media)).toBe(false);
    expect(usesLinkedVideo(comp([{ tag: 'video', src: 'v', hidden: true }]), media)).toBe(false);
    expect(usesLinkedVideo(comp([{ tag: 'video', src: 'missing' }, { tag: 'shape', fillImage: 'img' }]), media)).toBe(false);
  });
});
