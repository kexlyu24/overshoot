import { describe, expect, it } from 'vitest';
import type { AmProject } from '@web-motion/am-core';
import { effectiveVisibilityOverrides } from './usePreviewCache.js';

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
