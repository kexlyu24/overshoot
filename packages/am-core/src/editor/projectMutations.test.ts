import { afterEach, describe, expect, it, vi } from 'vitest';
import { colorToHex, parseAmColor, SOLID_WHITE } from '../color.js';
import { calcCameraZoom } from '../eval/camera.js';
import {
  evaluateKeyable,
  evaluateProperty,
  evaluateTransform,
  fractionalTime,
} from '../eval/keyable.js';
import type {
  AmEffect,
  AmLayer,
  AmProject,
  AmProperty,
  SolidColor,
  Vec2,
  Vec3,
} from '../types.js';
import { parseProject } from '../xml/parseProject.js';
import { serializeProject } from '../xml/serializeProject.js';
import {
  addMediaLayer as indexAddMediaLayer,
  createEmbedSceneGroup as indexCreateEmbedSceneGroup,
  getSceneAtPath as indexGetSceneAtPath,
  importProjectAsEmbedScene as indexImportProjectAsEmbedScene,
  pasteEffectToLayer as indexPasteEffectToLayer,
  ungroupEmbedScene as indexUngroupEmbedScene,
  updateSceneAtPath as indexUpdateSceneAtPath,
} from '../index.js';
import { EditorHistory } from './history.js';
import {
  addEffectToLayer,
  addLayer,
  addMediaLayer,
  collectReferencedMediaUris,
  createBlankProject,
  createEmbedSceneGroup,
  deleteEffectPropertyKeyframe,
  deleteKeyframeFromKeyable,
  deleteLayer,
  deleteTransformKeyframe,
  duplicateLayer,
  findKeyframeIndexNear,
  generateUniqueLayerId,
  getSceneAtPath,
  importProjectAsEmbedScene,
  pasteEffectToLayer,
  relinkAudioDuration,
  removeEffectFromLayer,
  reorderEffectOnLayer,
  reorderLayer,
  setKeyableValueAtTime,
  setKeyframeEasing,
  setMediaFillMode,
  splitLayerAtTime,
  toggleBookmark,
  toggleEffectHidden,
  toggleEffectPropertyKeyframeAtTime,
  toggleFillColorKeyframeAtTime,
  toggleKeyableKeyframeAtTime,
  toggleTransformKeyframeAtTime,
  ungroupEmbedScene,
  updateEffectPropertyAtTime,
  updateEffectPropertyEasing,
  updateFillColorAtTime,
  updateLayerMeta,
  updateLayerText,
  updateLayerTiming,
  updateSceneAtPath,
  updateSceneSettings,
  updateTransformEasing,
  updateTransformPropertyAtTime,
} from './projectMutations.js';

function getLayer(project: AmProject, id: string): AmLayer {
  const found = project.layers.find((l) => l.id === id);
  if (!found) {
    throw new Error(`Expected layer ${id} to exist`);
  }
  return found;
}

describe('EditorHistory', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks push, undo, redo, counts, and clears future on new push', () => {
    const history = new EditorHistory('s0');
    expect(history.present).toBe('s0');
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.undoCount).toBe(0);
    expect(history.redoCount).toBe(0);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();

    expect(history.push('s1')).toBe('s1');
    expect(history.push('s2')).toBe('s2');
    expect(history.present).toBe('s2');
    expect(history.canUndo).toBe(true);
    expect(history.undoCount).toBe(2);
    expect(history.redoCount).toBe(0);

    expect(history.undo()).toBe('s1');
    expect(history.present).toBe('s1');
    expect(history.undoCount).toBe(1);
    expect(history.redoCount).toBe(1);
    expect(history.canRedo).toBe(true);

    expect(history.redo()).toBe('s2');
    expect(history.present).toBe('s2');
    expect(history.undoCount).toBe(2);
    expect(history.redoCount).toBe(0);

    expect(history.undo()).toBe('s1');
    // Pushing after undo discards redo stack
    history.push('s3');
    expect(history.present).toBe('s3');
    expect(history.canRedo).toBe(false);
    expect(history.redoCount).toBe(0);
    expect(history.undoCount).toBe(2);
    expect(history.undo()).toBe('s1');
    expect(history.undo()).toBe('s0');
    expect(history.undo()).toBeNull();
  });

  it('enforces maxStates cap on past snapshots', () => {
    const history = new EditorHistory(0, 3);
    history.push(1);
    history.push(2);
    history.push(3);
    history.push(4);

    expect(history.present).toBe(4);
    expect(history.undoCount).toBe(3);
    expect(history.undo()).toBe(3);
    expect(history.undo()).toBe(2);
    expect(history.undo()).toBe(1);
    expect(history.undo()).toBeNull();
  });

  it('coalesces rapid pushes with the same txKey within 750ms and respects commitTransaction & timeout', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const history = new EditorHistory({ x: 0 });

    // Rapid drag with same txKey coalesces into 1 undo step
    history.push({ x: 10 }, 'drag-loc');
    vi.advanceTimersByTime(100);
    history.push({ x: 25 }, 'drag-loc');
    vi.advanceTimersByTime(200);
    history.push({ x: 50 }, 'drag-loc');

    expect(history.present).toEqual({ x: 50 });
    expect(history.undoCount).toBe(1);

    // Different txKey opens a new undo step
    vi.advanceTimersByTime(100);
    history.push({ x: 55 }, 'drag-rot');
    expect(history.undoCount).toBe(2);

    // Same txKey after > 750ms starts a new undo step
    vi.advanceTimersByTime(800);
    history.push({ x: 60 }, 'drag-rot');
    expect(history.undoCount).toBe(3);

    // Explicit commitTransaction forces next push with same txKey to create a new snapshot
    history.commitTransaction();
    vi.advanceTimersByTime(50);
    history.push({ x: 70 }, 'drag-rot');
    expect(history.undoCount).toBe(4);

    // Undo steps back cleanly through coalesced checkpoints
    expect(history.undo()).toEqual({ x: 60 });
    expect(history.undo()).toEqual({ x: 55 });
    expect(history.undo()).toEqual({ x: 50 });
    expect(history.undo()).toEqual({ x: 0 });
  });

  it('clears future when coalescing and clears all state on reset', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));

    const history = new EditorHistory('a');
    history.push('b');
    history.undo();
    expect(history.canRedo).toBe(true);

    history.push('c1', 'slider');
    expect(history.canRedo).toBe(false);
    vi.advanceTimersByTime(100);
    history.push('c2', 'slider');
    expect(history.undoCount).toBe(1);
    expect(history.present).toBe('c2');

    history.reset('fresh');
    expect(history.present).toBe('fresh');
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.undoCount).toBe(0);
    expect(history.redoCount).toBe(0);
  });
});

describe('createBlankProject and generateUniqueLayerId', () => {
  it('creates a valid blank project with default and custom options', () => {
    const def = createBlankProject();
    expect(def.scene.title).toBe('Untitled Project');
    expect(def.scene.width).toBeGreaterThan(0);
    expect(def.scene.height).toBeGreaterThan(0);
    expect(def.scene.fphs).toBe(Math.round(def.scene.fps * 100));
    expect(def.scene.bgcolorRgba).toEqual(parseAmColor(def.scene.bgcolor));
    expect(def.layers).toEqual([]);
    expect(def.media).toEqual([]);
    expect(def.bookmarks).toEqual([]);

    const custom = createBlankProject({
      title: 'Promo Reel',
      width: 1080,
      height: 1920,
      fps: 29.97,
      totalTime: 8000,
      bgcolor: '#ff123456',
    });
    expect(custom.scene.title).toBe('Promo Reel');
    expect(custom.scene.width).toBe(1080);
    expect(custom.scene.height).toBe(1920);
    expect(custom.scene.fps).toBe(29.97);
    expect(custom.scene.fphs).toBe(2997);
    expect(custom.scene.totalTime).toBe(8000);
    expect(custom.scene.bgcolor).toBe('#ff123456');
    expect(custom.scene.bgcolorRgba).toEqual(parseAmColor('#ff123456'));
  });

  it('generates numeric string IDs that never collide with root or nested scene layers', () => {
    const nested = createBlankProject({ title: 'Nested' });
    const nowId = String(Date.now());
    const nextId = String(Date.now() + 1);
    nested.layers.push({
      tag: 'nullobj',
      id: nowId,
      startTime: 0,
      endTime: 1000,
      transform: addLayer(createBlankProject(), 'nullobj', 0).project.layers[0]!.transform,
      effects: [],
      effectIds: [],
      edgeDecorations: [],
      shapeProperties: {},
    });

    const root = createBlankProject({ title: 'Root' });
    root.layers.push({
      tag: 'embedScene',
      id: nextId,
      startTime: 0,
      endTime: 2000,
      transform: addLayer(createBlankProject(), 'nullobj', 0).project.layers[0]!.transform,
      effects: [],
      effectIds: [],
      edgeDecorations: [],
      shapeProperties: {},
      nestedScene: nested,
    });

    const generated = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const id = generateUniqueLayerId(root);
      expect(id).toMatch(/^\d+$/);
      expect(id).not.toBe(nowId);
      expect(id).not.toBe(nextId);
      expect(generated.has(id)).toBe(false);
      generated.add(id);
    }
  });
});

describe('Layer CRUD, metadata, text, timing, and z-order', () => {
  it('adds all 5 presets with exact defaults and preserves immutability', () => {
    const base = createBlankProject({ width: 1000, height: 800, totalTime: 6000 });
    const r1 = addLayer(base, 'rect', 1000);
    const r2 = addLayer(r1.project, 'circle', 500);
    const r3 = addLayer(r2.project, 'text', 0);
    const r4 = addLayer(r3.project, 'nullobj', 2000);
    const r5 = addLayer(r4.project, 'camera', 1500);

    // Original untouched
    expect(base.layers).toHaveLength(0);
    expect(r5.project.layers).toHaveLength(5);

    const rect = getLayer(r5.project, r1.layerId);
    expect(rect.tag).toBe('shape');
    expect(rect.shapeType).toBe('.rect');
    expect(rect.fillType).toBe('color');
    expect(colorToHex(rect.fillColor!.value)).toBe('#ff14d8a3');
    expect(rect.shapeProperties.size?.value).toEqual({ x: 200, y: 200 });
    expect(rect.transform.hasExplicitLocation).toBe(true);
    expect(rect.transform.location.value).toEqual({ x: 500, y: 400, z: 0 });
    expect(rect.startTime).toBe(1000);
    expect(rect.endTime).toBe(4000);

    const circle = getLayer(r5.project, r2.layerId);
    expect(circle.tag).toBe('shape');
    expect(circle.shapeType).toBe('.circle');
    expect(circle.fillType).toBe('color');
    expect(colorToHex(circle.fillColor!.value)).toBe('#ff38bdf8');
    expect(circle.shapeProperties.size?.value).toEqual({ x: 180, y: 180 });
    expect(circle.startTime).toBe(500);
    expect(circle.endTime).toBe(3500);

    const text = getLayer(r5.project, r3.layerId);
    expect(text.tag).toBe('text');
    expect(text.fillType).toBe('color');
    expect(colorToHex(text.fillColor!.value)).toBe('#ffffffff');
    expect(text.text).toEqual({
      content: 'New Text',
      fontSize: 24,
      font: 'googlefonts?name=Montserrat&weight=700',
      wrapWidth: 800,
      align: 'center',
    });

    const nullObj = getLayer(r5.project, r4.layerId);
    expect(nullObj.tag).toBe('nullobj');
    expect(nullObj.transform.location.value).toEqual({ x: 500, y: 400, z: 0 });

    const camera = getLayer(r5.project, r5.layerId);
    expect(camera.tag).toBe('camera');
    expect(camera.transform.location.value.x).toBe(500);
    expect(camera.transform.location.value.y).toBe(400);
    expect(camera.transform.location.value.z).toBeCloseTo(-calcCameraZoom(base.scene, 60), 6);
    expect(camera.camera?.type).toBe('perspective');
    expect(camera.camera?.fov.value).toBe(60);

    // Small totalTime uses [0, max(totalTime, 3000)]
    const smallProj = createBlankProject({ totalTime: 1000 });
    const smallAdd = addLayer(smallProj, 'rect', 500);
    const smallRect = getLayer(smallAdd.project, smallAdd.layerId);
    expect(smallRect.startTime).toBe(0);
    expect(smallRect.endTime).toBe(3000);
  });

  it('duplicates a layer directly above the original with a fresh ID and deep clone', () => {
    let proj = createBlankProject();
    const a = addLayer(proj, 'rect', 0);
    proj = updateLayerMeta(a.project, a.layerId, { label: 'Hero Box' });
    const b = addLayer(proj, 'circle', 0);
    proj = b.project;

    const dup = duplicateLayer(proj, a.layerId);
    expect(dup).not.toBeNull();
    expect(dup!.layerId).not.toBe(a.layerId);
    expect(dup!.project.layers.map((l) => l.id)).toEqual([a.layerId, dup!.layerId, b.layerId]);

    const dupLayer = getLayer(dup!.project, dup!.layerId);
    expect(dupLayer.label).toBe('Hero Box Copy');

    // Deep clone verification
    const mutatedDup = updateTransformPropertyAtTime(
      dup!.project,
      dup!.layerId,
      'location',
      0,
      { x: 99, y: 88, z: 0 },
    );
    expect(getLayer(mutatedDup, a.layerId).transform.location.value).toEqual({
      x: 640,
      y: 360,
      z: 0,
    });
    expect(getLayer(mutatedDup, dup!.layerId).transform.location.value).toEqual({
      x: 99,
      y: 88,
      z: 0,
    });

    expect(duplicateLayer(proj, 'missing')).toBeNull();
  });

  it('deletes a layer and clears parent references on child layers', () => {
    let proj = createBlankProject();
    const parentRes = addLayer(proj, 'nullobj', 0);
    const childRes = addLayer(parentRes.project, 'rect', 0);
    const otherRes = addLayer(childRes.project, 'circle', 0);
    proj = updateLayerMeta(otherRes.project, childRes.layerId, { parent: parentRes.layerId });
    proj = updateLayerMeta(proj, otherRes.layerId, { parent: childRes.layerId });

    const afterDelete = deleteLayer(proj, parentRes.layerId);
    expect(afterDelete.layers.map((l) => l.id)).toEqual([childRes.layerId, otherRes.layerId]);
    expect(getLayer(afterDelete, childRes.layerId).parent).toBeUndefined();
    expect(getLayer(afterDelete, otherRes.layerId).parent).toBe(childRes.layerId);

    // Input untouched
    expect(proj.layers).toHaveLength(3);
    expect(getLayer(proj, childRes.layerId).parent).toBe(parentRes.layerId);

    // Deleting missing layer returns same reference
    expect(deleteLayer(afterDelete, 'does-not-exist')).toBe(afterDelete);
  });

  it('reorders layers respecting AM bottom-to-top XML z-order', () => {
    let proj = createBlankProject();
    const a = addLayer(proj, 'rect', 0);
    const b = addLayer(a.project, 'circle', 0);
    const c = addLayer(b.project, 'text', 0);
    proj = c.project;
    // Bottom-to-top: [A (bottom=0), B (1), C (top=2)]
    expect(proj.layers.map((l) => l.id)).toEqual([a.layerId, b.layerId, c.layerId]);

    // 'up' increases index (+1)
    const p1 = reorderLayer(proj, a.layerId, 'up');
    expect(p1.layers.map((l) => l.id)).toEqual([b.layerId, a.layerId, c.layerId]);

    // 'down' decreases index (-1)
    const p2 = reorderLayer(p1, c.layerId, 'down');
    expect(p2.layers.map((l) => l.id)).toEqual([b.layerId, c.layerId, a.layerId]);

    // 'top' moves to length - 1
    const p3 = reorderLayer(p2, b.layerId, 'top');
    expect(p3.layers.map((l) => l.id)).toEqual([c.layerId, a.layerId, b.layerId]);

    // 'bottom' moves to 0
    const p4 = reorderLayer(p3, b.layerId, 'bottom');
    expect(p4.layers.map((l) => l.id)).toEqual([b.layerId, c.layerId, a.layerId]);

    // Numeric target index with clamping
    const p5 = reorderLayer(p4, b.layerId, 1);
    expect(p5.layers.map((l) => l.id)).toEqual([c.layerId, b.layerId, a.layerId]);

    const p6 = reorderLayer(p5, c.layerId, 999);
    expect(p6.layers.map((l) => l.id)).toEqual([b.layerId, a.layerId, c.layerId]);

    const p7 = reorderLayer(p6, c.layerId, -50);
    expect(p7.layers.map((l) => l.id)).toEqual([c.layerId, b.layerId, a.layerId]);
  });

  it('updates layer metadata, prevents parent cycles, and updates text data', () => {
    let proj = createBlankProject();
    const n1 = addLayer(proj, 'nullobj', 0);
    const t1 = addLayer(n1.project, 'text', 0);
    proj = t1.project;

    proj = updateLayerMeta(proj, t1.layerId, {
      label: 'Headline',
      hidden: true,
      locked: true,
      blending: 'screen',
      clippingMask: true,
      parent: n1.layerId,
      fillType: 'color',
      mediaFillMode: 'fill',
    });

    const metaLayer = getLayer(proj, t1.layerId);
    expect(metaLayer.label).toBe('Headline');
    expect(metaLayer.hidden).toBe(true);
    expect(metaLayer.locked).toBe(true);
    expect(metaLayer.blending).toBe('screen');
    expect(metaLayer.clippingMask).toBe(true);
    expect(metaLayer.parent).toBe(n1.layerId);
    expect(metaLayer.mediaFillMode).toBe('fill');

    // Attempt cyclic parent: n1 -> t1 (when t1 already has parent n1)
    const cyclicAttempt = updateLayerMeta(proj, n1.layerId, { parent: t1.layerId });
    expect(getLayer(cyclicAttempt, n1.layerId).parent).toBeUndefined();

    // Clearing parent
    const cleared = updateLayerMeta(proj, t1.layerId, { parent: undefined });
    expect(getLayer(cleared, t1.layerId).parent).toBeUndefined();

    // Text update
    const updatedText = updateLayerText(proj, t1.layerId, {
      content: 'Hello Web Motion',
      fontSize: 48,
      font: 'googlefonts?name=Inter&weight=800',
      wrapWidth: 900,
      align: 'left',
    });
    expect(getLayer(updatedText, t1.layerId).text).toEqual({
      content: 'Hello Web Motion',
      fontSize: 48,
      font: 'googlefonts?name=Inter&weight=800',
      wrapWidth: 900,
      align: 'left',
    });
    // Non-text layer unaffected
    expect(updateLayerText(proj, n1.layerId, { content: 'ignored' })).toBe(proj);
  });

  it('updates layer timing enforcing minimum 16ms and remapping keyframes in scene time', () => {
    let proj = createBlankProject({ totalTime: 6000 });
    const res = addLayer(proj, 'rect', 1000); // [1000, 4000]
    proj = res.project;

    // Add keyframes at scene times 1500ms (t = 1/6) and 3500ms (t = 5/6)
    proj = toggleTransformKeyframeAtTime(proj, res.layerId, 'rotation', 1 / 6, 0);
    proj = toggleTransformKeyframeAtTime(proj, res.layerId, 'rotation', 5 / 6, 180);

    // Minimum duration enforcement: endTime < startTime + 16 -> clamped to startTime + 16
    const clamped = updateLayerTiming(proj, res.layerId, 1200, 1205, false);
    expect(getLayer(clamped, res.layerId).startTime).toBe(1200);
    expect(getLayer(clamped, res.layerId).endTime).toBe(1216);

    // Trim to [1500, 5500] with preserveKeyframesInSceneTime = true
    const preserved = updateLayerTiming(proj, res.layerId, 1500, 5500, true);
    const origLayer = getLayer(proj, res.layerId);
    const newLayer = getLayer(preserved, res.layerId);
    expect(newLayer.startTime).toBe(1500);
    expect(newLayer.endTime).toBe(5500);

    // Keyframes stay locked to exact same scene timestamps (1500ms -> t=0, 3500ms -> t=0.5)
    expect(newLayer.transform.rotation.keyframes[0]!.t).toBeCloseTo(0, 6);
    expect(newLayer.transform.rotation.keyframes[1]!.t).toBeCloseTo(0.5, 6);

    for (const ms of [1500, 2000, 2500, 3000, 3500, 4000]) {
      const oldEval = evaluateTransform(
        origLayer.transform,
        fractionalTime(origLayer, ms),
        proj.scene,
      );
      const newEval = evaluateTransform(
        newLayer.transform,
        fractionalTime(newLayer, ms),
        preserved.scene,
      );
      expect(newEval.rotation).toBeCloseTo(oldEval.rotation, 6);
    }
  });
});

describe('splitLayerAtTime', () => {
  it('returns null when split point is too close to bounds or layer is missing', () => {
    const base = addLayer(createBlankProject(), 'rect', 1000); // [1000, 4000]
    expect(splitLayerAtTime(base.project, 'missing', 2000)).toBeNull();
    expect(splitLayerAtTime(base.project, base.layerId, 1000)).toBeNull();
    expect(splitLayerAtTime(base.project, base.layerId, 1016)).toBeNull();
    expect(splitLayerAtTime(base.project, base.layerId, 3984)).toBeNull();
    expect(splitLayerAtTime(base.project, base.layerId, 4000)).toBeNull();
  });

  it('splits a heavily animated layer and preserves EXACT evaluated continuity across both halves', () => {
    let proj = createBlankProject({ width: 1280, height: 720, totalTime: 5000 });
    const rectRes = addLayer(proj, 'rect', 500); // [500, 3500]
    const camRes = addLayer(rectRes.project, 'camera', 500); // [500, 3500]
    proj = camRes.project;
    const id = rectRes.layerId;

    // Keyframe location with cubicBezier easing
    proj = toggleTransformKeyframeAtTime(proj, id, 'location', 0, { x: 100, y: 200, z: 0 });
    proj = toggleTransformKeyframeAtTime(proj, id, 'location', 1, { x: 900, y: 600, z: 120 });
    proj = updateTransformEasing(proj, id, 'location', 1, 'cubicBezier 0.42 0 0.58 1');

    // Keyframe rotation with 3 keyframes + auto smoothing
    proj = toggleTransformKeyframeAtTime(proj, id, 'rotation', 0, 0);
    proj = toggleTransformKeyframeAtTime(proj, id, 'rotation', 0.4, 90);
    proj = toggleTransformKeyframeAtTime(proj, id, 'rotation', 1, 270);
    // Enable smoothing: 'auto' immutably on rotation
    proj = {
      ...proj,
      layers: proj.layers.map((l) =>
        l.id === id
          ? {
              ...l,
              transform: {
                ...l.transform,
                rotation: { ...l.transform.rotation, smoothing: 'auto' },
              },
              edgeDecorations: [
                {
                  kind: 'border',
                  enabled: true,
                  direction: 'centered',
                  size: {
                    value: 4,
                    keyed: true,
                    keyframes: [
                      { t: 0, value: 4 },
                      { t: 1, value: 20, easing: 'cubicBezier 0.2 0.8 0.2 1' },
                    ],
                  },
                  color: {
                    value: { r: 1, g: 0, b: 0, a: 1 },
                    keyed: true,
                    keyframes: [
                      { t: 0, value: { r: 1, g: 0, b: 0, a: 1 } },
                      { t: 1, value: { r: 0, g: 0, b: 1, a: 1 } },
                    ],
                  },
                  alpha: { value: 1, keyed: false, keyframes: [] },
                  offset: { value: { x: 0, y: 0 }, keyed: false, keyframes: [] },
                },
              ],
              stroke: {
                enabled: true,
                cap: 'round',
                join: 'bevel',
                size: {
                  value: 2,
                  keyed: true,
                  keyframes: [
                    { t: 0, value: 2 },
                    { t: 1, value: 18 },
                  ],
                },
                color: { value: { ...SOLID_WHITE }, keyed: false, keyframes: [] },
                endSize: 1.5,
                startStyle: 'none',
                endStyle: 'none',
              },
              shapeProperties: {
                size: {
                  name: 'size',
                  type: 'vec2',
                  rawType: 'vec2',
                  value: { x: 100, y: 100 },
                  keyed: true,
                  keyframes: [
                    { t: 0, value: { x: 100, y: 100 } },
                    { t: 1, value: { x: 400, y: 250 } },
                  ],
                },
              },
              gain: {
                value: 1,
                keyed: true,
                keyframes: [
                  { t: 0, value: 0 },
                  { t: 1, value: 1 },
                ],
              },
            }
          : l,
      ),
    };

    // Keyframe scale, opacity, fillColor, effect property
    proj = toggleTransformKeyframeAtTime(proj, id, 'scale', 0, { x: 0.5, y: 0.5 });
    proj = toggleTransformKeyframeAtTime(proj, id, 'scale', 1, { x: 2.0, y: 1.5 });
    proj = toggleTransformKeyframeAtTime(proj, id, 'opacity', 0, 0.2);
    proj = toggleTransformKeyframeAtTime(proj, id, 'opacity', 1, 1.0);
    proj = toggleFillColorKeyframeAtTime(proj, id, 0, parseAmColor('#ffff0000'));
    proj = toggleFillColorKeyframeAtTime(proj, id, 1, parseAmColor('#ff00ff00'));
    proj = addEffectToLayer(proj, id, 'com.alightcreative.effects.gaussianblur');
    proj = toggleEffectPropertyKeyframeAtTime(
      proj,
      id,
      0,
      'strength',
      'float',
      0,
      0.1,
    );
    proj = toggleEffectPropertyKeyframeAtTime(
      proj,
      id,
      0,
      'strength',
      'float',
      1,
      1.5,
    );
    proj = updateEffectPropertyEasing(proj, id, 0, 'strength', 1, 'cubicBezier 0.25 0.1 0.25 1');

    // Also test camera fov animation split
    proj = {
      ...proj,
      layers: proj.layers.map((l) =>
        l.id === camRes.layerId && l.camera
          ? {
              ...l,
              camera: {
                ...l.camera,
                fov: {
                  value: 60,
                  keyed: true,
                  keyframes: [
                    { t: 0, value: 45 },
                    { t: 1, value: 90 },
                  ],
                },
              },
            }
          : l,
      ),
    };

    const origRect = getLayer(proj, id);
    const origCam = getLayer(proj, camRes.layerId);
    const splitTimeMs = 1700;

    const splitRect = splitLayerAtTime(proj, id, splitTimeMs);
    expect(splitRect).not.toBeNull();
    // Placed directly above left clip, below camera
    expect(splitRect!.project.layers.map((l) => l.id)).toEqual([
      id,
      splitRect!.secondLayerId,
      camRes.layerId,
    ]);

    const leftClip = getLayer(splitRect!.project, id);
    const rightClip = getLayer(splitRect!.project, splitRect!.secondLayerId);
    expect(leftClip.startTime).toBe(500);
    expect(leftClip.endTime).toBe(splitTimeMs);
    expect(rightClip.startTime).toBe(splitTimeMs);
    expect(rightClip.endTime).toBe(3500);

    // Check exact evaluated continuity at timestamps before, AT, and after the split
    const sampleTimes = [500, 800, 1200, 1699, 1700, 1701, 2200, 2900, 3499];
    for (const ms of sampleTimes) {
      const origT = fractionalTime(origRect, ms);
      const origTf = evaluateTransform(origRect.transform, origT, proj.scene);
      const origFill = evaluateKeyable(origRect.fillColor!, origT);
      const origBlur = evaluateProperty(origRect.effects[0]!.properties.strength!, origT) as number;
      const origBorderSize = evaluateKeyable(origRect.edgeDecorations[0]!.size, origT);
      const origStrokeSize = evaluateKeyable(origRect.stroke!.size, origT);
      const origShapeSize = evaluateProperty(origRect.shapeProperties.size!, origT) as Vec2;
      const origGain = evaluateKeyable(origRect.gain!, origT);

      // At the exact split boundary, verify BOTH leftClip and rightClip match original!
      const clipsToCheck =
        ms < splitTimeMs ? [leftClip] : ms > splitTimeMs ? [rightClip] : [leftClip, rightClip];

      for (const clip of clipsToCheck) {
        const clipT = fractionalTime(clip, ms);
        const clipTf = evaluateTransform(clip.transform, clipT, splitRect!.project.scene);
        expect(clipTf.location.x).toBeCloseTo(origTf.location.x, 5);
        expect(clipTf.location.y).toBeCloseTo(origTf.location.y, 5);
        expect(clipTf.location.z).toBeCloseTo(origTf.location.z, 5);
        expect(clipTf.rotation).toBeCloseTo(origTf.rotation, 5);
        expect(clipTf.scale.x).toBeCloseTo(origTf.scale.x, 5);
        expect(clipTf.scale.y).toBeCloseTo(origTf.scale.y, 5);
        expect(clipTf.opacity).toBeCloseTo(origTf.opacity, 5);

        const clipFill = evaluateKeyable(clip.fillColor!, clipT);
        expect(clipFill.r).toBeCloseTo(origFill.r, 5);
        expect(clipFill.g).toBeCloseTo(origFill.g, 5);
        expect(clipFill.b).toBeCloseTo(origFill.b, 5);
        expect(clipFill.a).toBeCloseTo(origFill.a, 5);

        const clipBlur = evaluateProperty(clip.effects[0]!.properties.strength!, clipT) as number;
        expect(clipBlur).toBeCloseTo(origBlur, 5);

        expect(evaluateKeyable(clip.edgeDecorations[0]!.size, clipT)).toBeCloseTo(
          origBorderSize,
          5,
        );
        expect(evaluateKeyable(clip.stroke!.size, clipT)).toBeCloseTo(origStrokeSize, 5);

        const clipShapeSize = evaluateProperty(clip.shapeProperties.size!, clipT) as Vec2;
        expect(clipShapeSize.x).toBeCloseTo(origShapeSize.x, 5);
        expect(clipShapeSize.y).toBeCloseTo(origShapeSize.y, 5);

        expect(evaluateKeyable(clip.gain!, clipT)).toBeCloseTo(origGain, 5);
      }
    }

    // Verify camera split continuity too
    const splitCam = splitLayerAtTime(splitRect!.project, camRes.layerId, 2000);
    expect(splitCam).not.toBeNull();
    const camLeft = getLayer(splitCam!.project, camRes.layerId);
    const camRight = getLayer(splitCam!.project, splitCam!.secondLayerId);
    for (const ms of [500, 1250, 2000, 2750, 3499]) {
      const expectedFov = evaluateKeyable(origCam.camera!.fov, fractionalTime(origCam, ms));
      const activeCam = ms < 2000 ? camLeft : camRight;
      expect(evaluateKeyable(activeCam.camera!.fov, fractionalTime(activeCam, ms))).toBeCloseTo(
        expectedFov,
        5,
      );
    }
  });
});

describe('Keyframe helpers, transform & fill mutations', () => {
  it('finds keyframes near t within epsilon and selects the closest', () => {
    const kfs = [
      { t: 0, value: 0 },
      { t: 0.5, value: 50 },
      { t: 0.5004, value: 51 },
      { t: 1, value: 100 },
    ];
    expect(findKeyframeIndexNear(kfs, 0)).toBe(0);
    expect(findKeyframeIndexNear(kfs, 0.5003)).toBe(2);
    expect(findKeyframeIndexNear(kfs, 0.5001)).toBe(1);
    expect(findKeyframeIndexNear(kfs, 0.25)).toBe(-1);
    expect(findKeyframeIndexNear(kfs, 0.52, 0.03)).toBe(2);
  });

  it('handles setKeyableValueAtTime, toggleKeyableKeyframeAtTime, setKeyframeEasing, deleteKeyframeFromKeyable', () => {
    const k0 = { value: 10, keyframes: [], keyed: false };

    // Static update when not keyed
    const k1 = setKeyableValueAtTime(k0, 0.5, 25);
    expect(k1.keyed).toBe(false);
    expect(k1.value).toBe(25);
    expect(k0.value).toBe(10); // immutable

    // Toggle on at t = 0.5
    const k2 = toggleKeyableKeyframeAtTime(k1, 0.5, 25);
    expect(k2.keyed).toBe(true);
    expect(k2.keyframes).toEqual([{ t: 0.5, value: 25 }]);

    // Set value at new t inserts sorted
    const k3 = setKeyableValueAtTime(k2, 0, 0);
    const k4 = setKeyableValueAtTime(k3, 1, 100);
    expect(k4.keyframes.map((k) => k.t)).toEqual([0, 0.5, 1]);

    // Set easing on kf 2, then update value near kf 2 preserving easing
    const k5 = setKeyframeEasing(k4, 2, 'cubicBezier 0.42 0 0.58 1');
    expect(k5.keyframes[2]!.easing).toBe('cubicBezier 0.42 0 0.58 1');

    const k6 = setKeyableValueAtTime(k5, 1.0005, 120);
    expect(k6.keyframes).toHaveLength(3);
    expect(k6.keyframes[2]!.value).toBe(120);
    expect(k6.keyframes[2]!.easing).toBe('cubicBezier 0.42 0 0.58 1');

    // Clear easing
    const k7 = setKeyframeEasing(k6, 2, undefined);
    expect(k7.keyframes[2]!.easing).toBeUndefined();

    // Toggle near existing keyframe removes it
    const k8 = toggleKeyableKeyframeAtTime(k7, 0.5002, 40);
    expect(k8.keyframes.map((k) => k.t)).toEqual([0, 1]);
    expect(k8.keyed).toBe(true);

    // Delete remaining keyframes via deleteKeyframeFromKeyable
    const k9 = deleteKeyframeFromKeyable(k8, 0);
    expect(k9.keyframes).toEqual([{ t: 1, value: 120 }]);
    const k10 = deleteKeyframeFromKeyable(k9, 0);
    expect(k10.keyed).toBe(false);
    expect(k10.keyframes).toEqual([]);
    expect(k10.value).toBe(120);

    // Toggle off last keyframe via toggleKeyableKeyframeAtTime stores evaluatedValue
    const single = toggleKeyableKeyframeAtTime(k0, 0.25, 33);
    const reverted = toggleKeyableKeyframeAtTime(single, 0.25, 77);
    expect(reverted.keyed).toBe(false);
    expect(reverted.keyframes).toEqual([]);
    expect(reverted.value).toBe(77);
  });

  it('mutates transform properties and fillColor cleanly', () => {
    let proj = createBlankProject();
    const res = addLayer(proj, 'rect', 0);
    proj = res.project;
    const id = res.layerId;

    proj = updateTransformPropertyAtTime(proj, id, 'location', 0, { x: 10, y: 20, z: 30 });
    expect(getLayer(proj, id).transform.location.value).toEqual({ x: 10, y: 20, z: 30 });
    expect(getLayer(proj, id).transform.hasExplicitLocation).toBe(true);

    proj = toggleTransformKeyframeAtTime(proj, id, 'opacity', 0, 1);
    proj = toggleTransformKeyframeAtTime(proj, id, 'opacity', 1, 0);
    proj = updateTransformEasing(proj, id, 'opacity', 1, 'cubicBezier 0 0 0.58 1');
    expect(getLayer(proj, id).transform.opacity.keyframes).toHaveLength(2);
    expect(getLayer(proj, id).transform.opacity.keyframes[1]!.easing).toBe(
      'cubicBezier 0 0 0.58 1',
    );

    proj = deleteTransformKeyframe(proj, id, 'opacity', 0);
    expect(getLayer(proj, id).transform.opacity.keyframes).toEqual([
      { t: 1, value: 0, easing: 'cubicBezier 0 0 0.58 1' },
    ]);

    const red: SolidColor = { r: 1, g: 0, b: 0, a: 1 };
    const blue: SolidColor = { r: 0, g: 0, b: 1, a: 1 };
    proj = updateFillColorAtTime(proj, id, 0, red);
    expect(getLayer(proj, id).fillColor?.value).toEqual(red);
    proj = toggleFillColorKeyframeAtTime(proj, id, 0, red);
    proj = updateFillColorAtTime(proj, id, 1, blue);
    expect(getLayer(proj, id).fillColor?.keyed).toBe(true);
    expect(getLayer(proj, id).fillColor?.keyframes).toHaveLength(2);
  });
});

describe('Effect stack, scene settings, and bookmark mutations', () => {
  it('adds, reorders, hides, edits, keyframes, and removes effects while syncing effectIds', () => {
    let proj = createBlankProject();
    const res = addLayer(proj, 'rect', 0);
    proj = res.project;
    const id = res.layerId;

    const defaultProps: AmProperty[] = [
      {
        name: 'strength',
        type: 'float',
        rawType: 'float',
        value: 0.25,
        keyframes: [],
        keyed: false,
      },
    ];

    proj = addEffectToLayer(proj, id, 'com.alightcreative.effects.gaussianblur', defaultProps);
    proj = addEffectToLayer(proj, id, 'com.alightcreative.effects.exposure');

    expect(getLayer(proj, id).effectIds).toEqual([
      'com.alightcreative.effects.gaussianblur',
      'com.alightcreative.effects.exposure',
    ]);
    expect(getLayer(proj, id).effects[0]!.properties.strength?.value).toBe(0.25);

    // Creates missing property on XML effect when edited
    proj = updateEffectPropertyAtTime(proj, id, 1, 'exposure', 'float', 0, 1.25);
    expect(getLayer(proj, id).effects[1]!.properties.exposure?.value).toBe(1.25);
    expect(getLayer(proj, id).effects[1]!.propertyList).toHaveLength(1);

    // Keyframe toggle, easing, and delete on effect property (including newly created prop)
    proj = toggleEffectPropertyKeyframeAtTime(proj, id, 1, 'gamma', 'float', 0, 1.0);
    proj = updateEffectPropertyAtTime(proj, id, 1, 'gamma', 'float', 1, 2.2);
    proj = updateEffectPropertyEasing(proj, id, 1, 'gamma', 1, 'cubicBezier 0.42 0 1 1');
    const gammaProp = getLayer(proj, id).effects[1]!.properties.gamma!;
    expect(gammaProp.keyed).toBe(true);
    expect(gammaProp.keyframes).toHaveLength(2);
    expect(gammaProp.keyframes[1]!.easing).toBe('cubicBezier 0.42 0 1 1');

    proj = deleteEffectPropertyKeyframe(proj, id, 1, 'gamma', 0);
    expect(getLayer(proj, id).effects[1]!.properties.gamma!.keyframes).toHaveLength(1);

    // Toggle hidden
    proj = toggleEffectHidden(proj, id, 0);
    expect(getLayer(proj, id).effects[0]!.hidden).toBe(true);
    proj = toggleEffectHidden(proj, id, 0);
    expect(getLayer(proj, id).effects[0]!.hidden).toBe(false);

    // Reorder effects and verify effectIds stays synced
    proj = reorderEffectOnLayer(proj, id, 0, 1);
    expect(getLayer(proj, id).effectIds).toEqual([
      'com.alightcreative.effects.exposure',
      'com.alightcreative.effects.gaussianblur',
    ]);

    // Remove effect
    proj = removeEffectFromLayer(proj, id, 0);
    expect(getLayer(proj, id).effects).toHaveLength(1);
    expect(getLayer(proj, id).effectIds).toEqual(['com.alightcreative.effects.gaussianblur']);
  });

  it('updates scene settings with synced fphs & bgcolorRgba and toggles sorted bookmarks', () => {
    let proj = createBlankProject();
    proj = updateSceneSettings(proj, {
      title: 'Edited Scene',
      width: 1920,
      height: 1080,
      fps: 59.94,
      totalTime: 12000,
      bgcolor: '#ff102030',
    });

    expect(proj.scene.title).toBe('Edited Scene');
    expect(proj.scene.width).toBe(1920);
    expect(proj.scene.height).toBe(1080);
    expect(proj.scene.fps).toBe(59.94);
    expect(proj.scene.fphs).toBe(5994);
    expect(proj.scene.totalTime).toBe(12000);
    expect(proj.scene.bgcolor).toBe('#ff102030');
    expect(proj.scene.bgcolorRgba).toEqual(parseAmColor('#ff102030'));

    // Resizing a project with explicit exportWidth/exportHeight keeps export dimensions synced
    const withExportDims: AmProject = {
      ...proj,
      scene: { ...proj.scene, exportWidth: 1080, exportHeight: 1920 },
    };
    const resizedSquare = updateSceneSettings(withExportDims, { width: 1080, height: 1080 });
    expect(resizedSquare.scene.width).toBe(1080);
    expect(resizedSquare.scene.height).toBe(1080);
    expect(resizedSquare.scene.exportWidth).toBe(1080);
    expect(resizedSquare.scene.exportHeight).toBe(1080);

    // Bookmarks stay sorted ascending and toggle within tolerance
    proj = toggleBookmark(proj, 2500);
    proj = toggleBookmark(proj, 500);
    proj = toggleBookmark(proj, 1500);
    expect(proj.bookmarks).toEqual([500, 1500, 2500]);

    // Within default 80ms tolerance -> removes 1500
    proj = toggleBookmark(proj, 1560);
    expect(proj.bookmarks).toEqual([500, 2500]);

    // Outside default 80ms tolerance -> inserts
    proj = toggleBookmark(proj, 590);
    expect(proj.bookmarks).toEqual([500, 590, 2500]);
  });
});

describe('XML round-trip (parseProject(serializeProject(mutatedProject)))', () => {
  it('round-trips a full mutated project cleanly with zero semantic loss', () => {
    let proj = createBlankProject({
      title: 'Round Trip Scene',
      width: 1080,
      height: 1920,
      fps: 60,
      totalTime: 6000,
      bgcolor: '#ff0f172a',
    });

    const rect = addLayer(proj, 'rect', 0);
    const circle = addLayer(rect.project, 'circle', 500);
    const text = addLayer(circle.project, 'text', 200);
    const nullObj = addLayer(text.project, 'nullobj', 0);
    const cam = addLayer(nullObj.project, 'camera', 0);
    proj = cam.project;

    // Metadata & parenting
    proj = updateLayerMeta(proj, rect.layerId, {
      label: 'Hero Card',
      blending: 'screen',
      parent: nullObj.layerId,
    });
    proj = updateLayerText(proj, text.layerId, {
      content: 'Web Motion <XML> & Co',
      fontSize: 36,
      align: 'right',
    });

    // Transform & fill keyframes + easing
    proj = toggleTransformKeyframeAtTime(proj, rect.layerId, 'location', 0, {
      x: 200,
      y: 400,
      z: 0,
    });
    proj = toggleTransformKeyframeAtTime(proj, rect.layerId, 'location', 1, {
      x: 880,
      y: 1200,
      z: 0,
    });
    proj = updateTransformEasing(proj, rect.layerId, 'location', 1, 'cubicBezier 0.42 0 0.58 1');
    proj = toggleFillColorKeyframeAtTime(proj, rect.layerId, 0, parseAmColor('#ff14d8a3'));
    proj = updateFillColorAtTime(proj, rect.layerId, 1, parseAmColor('#ffec4899'));

    // Effects + keyframes + hidden flag
    proj = addEffectToLayer(proj, rect.layerId, 'com.alightcreative.effects.gaussianblur');
    proj = toggleEffectPropertyKeyframeAtTime(
      proj,
      rect.layerId,
      0,
      'strength',
      'float',
      0,
      0.0,
    );
    proj = updateEffectPropertyAtTime(proj, rect.layerId, 0, 'strength', 'float', 1, 0.8);
    proj = updateEffectPropertyEasing(
      proj,
      rect.layerId,
      0,
      'strength',
      1,
      'cubicBezier 0.25 0.1 0.25 1',
    );
    proj = addEffectToLayer(proj, circle.layerId, 'com.alightcreative.effects.vignette');
    proj = toggleEffectHidden(proj, circle.layerId, 0);

    // Split rect layer to produce out-of-range t < 0 and t > 1 keyframes
    const split = splitLayerAtTime(proj, rect.layerId, 1200);
    expect(split).not.toBeNull();
    proj = split!.project;

    // Bookmarks & scene update
    proj = toggleBookmark(proj, 1200);
    proj = toggleBookmark(proj, 3000);
    proj = updateSceneSettings(proj, { fps: 30, bgcolor: '#ff111827' });

    const xml = serializeProject(proj);
    const reparsed = parseProject(xml);

    expect(reparsed.scene.title).toBe('Round Trip Scene');
    expect(reparsed.scene.width).toBe(1080);
    expect(reparsed.scene.height).toBe(1920);
    expect(reparsed.scene.fps).toBe(30);
    expect(reparsed.scene.fphs).toBe(3000);
    expect(reparsed.scene.bgcolor).toBe('#ff111827');
    expect(reparsed.bookmarks).toEqual([1200, 3000]);
    expect(reparsed.layers.map((l) => l.id)).toEqual(proj.layers.map((l) => l.id));

    // Verify text escaping round-trip
    const reparsedText = getLayer(reparsed, text.layerId);
    expect(reparsedText.text).toEqual(getLayer(proj, text.layerId).text);

    // Verify camera round-trip
    const reparsedCam = getLayer(reparsed, cam.layerId);
    expect(reparsedCam.camera?.type).toBe('perspective');
    expect(reparsedCam.camera?.fov.value).toBe(60);
    expect(reparsedCam.transform.location.value.z).toBeCloseTo(
      getLayer(proj, cam.layerId).transform.location.value.z,
      4,
    );

    // Verify effect hidden + property keyframes + easing round-trip
    const reparsedCircle = getLayer(reparsed, circle.layerId);
    expect(reparsedCircle.effects[0]?.hidden).toBe(true);
    expect(reparsedCircle.effectIds).toEqual(['com.alightcreative.effects.vignette']);

    const reparsedLeft = getLayer(reparsed, rect.layerId);
    const reparsedRight = getLayer(reparsed, split!.secondLayerId);
    expect(reparsedLeft.effects[0]?.properties.strength?.keyframes[1]?.easing).toBe(
      'cubicBezier 0.25 0.1 0.25 1',
    );
    expect(reparsedLeft.parent).toBe(nullObj.layerId);
    expect(reparsedLeft.blending).toBe('screen');

    // Verify split clip transforms evaluate identically even after XML round-trip!
    for (const ms of [0, 600, 1200, 1800, 2900]) {
      const origClip = ms < 1200 ? getLayer(proj, rect.layerId) : getLayer(proj, split!.secondLayerId);
      const parsedClip = ms < 1200 ? reparsedLeft : reparsedRight;
      const a = evaluateTransform(origClip.transform, fractionalTime(origClip, ms), proj.scene);
      const b = evaluateTransform(parsedClip.transform, fractionalTime(parsedClip, ms), reparsed.scene);
      expect(b.location.x).toBeCloseTo(a.location.x, 4);
      expect(b.location.y).toBeCloseTo(a.location.y, 4);
      expect(b.location.z).toBeCloseTo(a.location.z, 4);
    }

    // Verify Vec3 type helper compiles seamlessly for union-typed transform calls
    const unionProp: 'location' | 'pivot' | 'rotation' | 'scale' | 'skew' | 'opacity' = 'location';
    const unionVal: Vec3 | Vec2 | number = { x: 1, y: 2, z: 3 };
    const afterUnion = updateTransformPropertyAtTime(reparsed, nullObj.layerId, unionProp, 0, unionVal);
    expect(getLayer(afterUnion, nullObj.layerId).transform.location.value).toEqual({
      x: 1,
      y: 2,
      z: 3,
    });
  });
});

describe('pasteEffectToLayer', () => {
  it('deep-clones an effect with keyframes and appends to effects & effectIds', () => {
    let proj = createBlankProject();
    const srcRes = addLayer(proj, 'rect', 0);
    const dstRes = addLayer(srcRes.project, 'circle', 0);
    proj = dstRes.project;

    proj = addEffectToLayer(proj, srcRes.layerId, 'com.alightcreative.effects.gaussianblur');
    proj = toggleEffectPropertyKeyframeAtTime(
      proj,
      srcRes.layerId,
      0,
      'strength',
      'float',
      0,
      0.2,
    );
    proj = updateEffectPropertyAtTime(proj, srcRes.layerId, 0, 'strength', 'float', 1, 1.4);
    proj = updateEffectPropertyEasing(
      proj,
      srcRes.layerId,
      0,
      'strength',
      1,
      'cubicBezier 0.42 0 0.58 1',
    );
    proj = updateEffectPropertyAtTime(proj, srcRes.layerId, 0, 'offset', 'vec2', 0, {
      x: 10,
      y: 20,
    });
    proj = toggleEffectHidden(proj, srcRes.layerId, 0);

    const sourceEffect = getLayer(proj, srcRes.layerId).effects[0]!;
    sourceEffect.locallyApplied = true;

    const pastedProj = pasteEffectToLayer(proj, dstRes.layerId, sourceEffect);
    expect(pastedProj).not.toBe(proj);

    // Original untouched
    expect(getLayer(proj, dstRes.layerId).effects).toHaveLength(0);
    expect(getLayer(proj, dstRes.layerId).effectIds).toEqual([]);

    const dstLayer = getLayer(pastedProj, dstRes.layerId);
    expect(dstLayer.effects).toHaveLength(1);
    expect(dstLayer.effectIds).toEqual(['com.alightcreative.effects.gaussianblur']);

    const pasted = dstLayer.effects[0]!;
    expect(pasted).not.toBe(sourceEffect);
    expect(pasted.hidden).toBe(true);
    expect(pasted.locallyApplied).toBe(true);
    expect(pasted.propertyList).toHaveLength(2);
    expect(pasted.properties.strength?.keyframes).toEqual([
      { t: 0, value: 0.2 },
      { t: 1, value: 1.4, easing: 'cubicBezier 0.42 0 0.58 1' },
    ]);
    expect(pasted.properties.offset?.value).toEqual({ x: 10, y: 20 });

    // Verify deep clone isolation: mutating sourceEffect must not leak into pasted
    (sourceEffect.properties.offset!.value as Vec2).x = 999;
    sourceEffect.properties.strength!.keyframes[0]!.value = 777;
    expect(pasted.properties.offset?.value).toEqual({ x: 10, y: 20 });
    expect(pasted.properties.strength?.keyframes[0]!.value).toBe(0.2);

    // Works when source effect only has `properties` map populated (empty propertyList)
    const mapOnlyEffect: AmEffect = {
      id: 'com.alightcreative.effects.exposure',
      properties: {
        exposure: {
          name: 'exposure',
          type: 'float',
          rawType: 'float',
          value: 0.75,
          keyframes: [],
          keyed: false,
        },
      },
      propertyList: [],
    };
    const withSecond = pasteEffectToLayer(pastedProj, dstRes.layerId, mapOnlyEffect);
    const dstAfter = getLayer(withSecond, dstRes.layerId);
    expect(dstAfter.effectIds).toEqual([
      'com.alightcreative.effects.gaussianblur',
      'com.alightcreative.effects.exposure',
    ]);
    expect(dstAfter.effects[1]!.propertyList).toHaveLength(1);
    expect(dstAfter.effects[1]!.properties.exposure?.value).toBe(0.75);
  });

  it('returns unchanged project when target layer is missing or locked', () => {
    let proj = createBlankProject();
    const res = addLayer(proj, 'rect', 0);
    proj = updateLayerMeta(res.project, res.layerId, { locked: true });

    const eff: AmEffect = {
      id: 'com.alightcreative.effects.vignette',
      properties: {},
      propertyList: [],
    };

    expect(pasteEffectToLayer(proj, 'missing-id', eff)).toBe(proj);
    expect(pasteEffectToLayer(proj, res.layerId, eff)).toBe(proj);
  });
});

describe('addMediaLayer', () => {
  it('extends a whole song on replacement and keeps an edited timeline trim', () => {
    const uri = 'local://sound/track.wav';
    const added = addMediaLayer(createBlankProject({ totalTime: 5000 }), {
      kind: 'audio', uri, fileName: 'track.wav', durationMs: 12000, startTimeMs: 1500,
    });
    expect(added.project.scene.totalTime).toBe(13500);
    const longer = relinkAudioDuration(added.project, uri, 19000, 'longer.wav');
    expect(getLayer(longer, added.layerId)).toMatchObject({ startTime: 1500, endTime: 20500, outTime: 19000 });
    expect(longer.scene.totalTime).toBe(20500);
    const trimmed = updateLayerTiming(longer, added.layerId, 1500, 4500);
    const linked = relinkAudioDuration(trimmed, uri, 22000, 'trim.wav');
    expect(getLayer(linked, added.layerId).endTime).toBe(4500);
    expect(getLayer(relinkAudioDuration(linked, uri, 1100, 'short.wav'), added.layerId).endTime).toBe(2600);
    const xmlProject = parseProject('<scene fps="60" totalTime="12000"><media uri="song" duration="12000000"/><audio id="1" src="song" startTime="0" endTime="11850" inTime="166" outTime="12000"/></scene>');
    const replaced = relinkAudioDuration(xmlProject, 'song', 20500, 'new.wav');
    expect(replaced.layers[0]).toMatchObject({ inTime: 166, outTime: 20500, endTime: 20334 });
    const legacy = addMediaLayer(createBlankProject(), { kind: 'audio', uri, fileName: 'track.wav' });
    expect(getLayer(relinkAudioDuration(legacy.project, uri, 12000, 'track.wav'), legacy.layerId).endTime).toBe(12000);
  });

  it('adds image, video, and audio layers with proper media registry, fitting, timing, and XML round-trip', () => {
    const base = createBlankProject({
      title: 'Media Scene',
      width: 1280,
      height: 720,
      fps: 30,
      totalTime: 5000,
    });

    // 1. Portrait image fitted within 1280x720 preserving aspect ratio (1000x2000 -> 360x720 -> half {180, 360})
    const imgRes = addMediaLayer(base, {
      kind: 'image',
      uri: 'file:///media/portrait.png',
      fileName: 'portrait.png',
      width: 1000,
      height: 2000,
      startTimeMs: 500,
      mimeType: 'image/png',
    });

    // Immutability check
    expect(base.layers).toHaveLength(0);
    expect(base.media).toHaveLength(0);

    const imgLayer = getLayer(imgRes.project, imgRes.layerId);
    expect(imgLayer.tag).toBe('shape');
    expect(imgLayer.shapeType).toBe('.rect');
    expect(imgLayer.label).toBe('portrait.png');
    expect(imgLayer.fillType).toBe('media');
    expect(imgLayer.fillImage).toBe('file:///media/portrait.png');
    expect(imgLayer.fillVideo).toBeUndefined();
    expect(imgLayer.mediaFillMode).toBe('fill');
    expect(imgLayer.startTime).toBe(500);
    expect(imgLayer.endTime).toBe(3500);
    expect(imgLayer.transform.location.value).toEqual({ x: 640, y: 360, z: 0 });
    expect(imgLayer.shapeProperties.size?.value).toEqual({ x: 180, y: 360 });
    expect(imgRes.project.scene.totalTime).toBe(5000);
    expect(imgRes.project.media).toHaveLength(1);
    expect(imgRes.project.media[0]).toMatchObject({
      uri: 'file:///media/portrait.png',
      filename: 'portrait.png',
      type: 'image/png',
      width: 1000,
      height: 2000,
    });

    // Adding same URI again preserves existing media item without duplicating
    const imgDupRes = addMediaLayer(imgRes.project, {
      kind: 'image',
      uri: 'file:///media/portrait.png',
      fileName: 'portrait-copy.png',
      startTimeMs: -250, // clamped to 0
    });
    expect(imgDupRes.project.media).toHaveLength(1);
    const imgDupLayer = getLayer(imgDupRes.project, imgDupRes.layerId);
    expect(imgDupLayer.startTime).toBe(0);
    expect(imgDupLayer.endTime).toBe(3000);
    // Fallback half-extents when width/height omitted -> scene half-size
    expect(imgDupLayer.shapeProperties.size?.value).toEqual({ x: 640, y: 360 });

    // 2. Video layer: long clip clamped to max(scene.totalTime, start + 3000), preserves full outTime
    const vidRes = addMediaLayer(imgDupRes.project, {
      kind: 'video',
      uri: 'file:///media/clip.mp4',
      fileName: 'clip.mp4',
      width: 1920,
      height: 1080,
      durationMs: 12000,
      startTimeMs: 1000,
      mimeType: 'video/mp4',
    });
    const vidLayer = getLayer(vidRes.project, vidRes.layerId);
    expect(vidLayer.tag).toBe('shape');
    expect(vidLayer.shapeType).toBe('.rect');
    expect(vidLayer.fillType).toBe('media');
    expect(vidLayer.fillVideo).toBe('file:///media/clip.mp4');
    expect(vidLayer.fillImage).toBeUndefined();
    expect(vidLayer.mediaFillMode).toBe('fill');
    expect(vidLayer.inTime).toBe(0);
    expect(vidLayer.outTime).toBe(12000);
    expect(vidLayer.speed).toBe(1);
    expect(vidLayer.startTime).toBe(1000);
    expect(vidLayer.endTime).toBe(5000);
    expect(vidLayer.shapeProperties.size?.value).toEqual({ x: 640, y: 360 });
    expect(vidRes.project.media).toHaveLength(2);

    // 3. Audio layer starting near end bumps scene.totalTime
    const audRes = addMediaLayer(vidRes.project, {
      kind: 'audio',
      uri: 'file:///media/beat.mp3',
      fileName: 'beat.mp3',
      durationMs: 4000,
      startTimeMs: 4000,
      mimeType: 'audio/mpeg',
    });
    const audLayer = getLayer(audRes.project, audRes.layerId);
    expect(audLayer.tag).toBe('audio');
    expect(audLayer.label).toBe('beat.mp3');
    expect(audLayer.src).toBe('file:///media/beat.mp3');
    expect(audLayer.inTime).toBe(0);
    expect(audLayer.outTime).toBe(4000);
    expect(audLayer.speed).toBe(1);
    expect(audLayer.gain?.value).toBe(1);
    expect(audLayer.mediaFillMode).toBe('fill');
    expect(audLayer.transform.location.value).toEqual({ x: 0, y: 0, z: 0 });
    expect(audLayer.startTime).toBe(4000);
    expect(audLayer.endTime).toBe(8000);
    expect(audRes.project.scene.totalTime).toBe(8000);
    expect(audRes.project.media).toHaveLength(3);

    // Appended in top-of-stack order
    expect(audRes.project.layers.map((l) => l.id)).toEqual([
      imgRes.layerId,
      imgDupRes.layerId,
      vidRes.layerId,
      audRes.layerId,
    ]);

    // Tiny duration enforces minimum 16ms and works on totalTime=0 project
    const zeroProj = createBlankProject({ totalTime: 0 });
    const tinyAudio = addMediaLayer(zeroProj, {
      kind: 'audio',
      uri: 'file:///media/tick.wav',
      fileName: 'tick.wav',
      durationMs: 5,
      startTimeMs: 100,
    });
    const tickLayer = getLayer(tinyAudio.project, tinyAudio.layerId);
    expect(tickLayer.startTime).toBe(100);
    expect(tickLayer.endTime).toBe(116);
    expect(tinyAudio.project.scene.totalTime).toBe(116);

    // XML round-trip verification
    const xml = serializeProject(audRes.project);
    const reparsed = parseProject(xml);
    expect(reparsed.scene.totalTime).toBe(8000);
    expect(reparsed.media).toHaveLength(3);
    expect(reparsed.media.map((m) => m.uri)).toEqual([
      'file:///media/portrait.png',
      'file:///media/clip.mp4',
      'file:///media/beat.mp3',
    ]);

    const rImg = getLayer(reparsed, imgRes.layerId);
    expect(rImg.tag).toBe('shape');
    expect(rImg.shapeType).toBe('.rect');
    expect(rImg.fillType).toBe('media');
    expect(rImg.fillImage).toBe('file:///media/portrait.png');
    expect(rImg.shapeProperties.size?.value).toEqual({ x: 180, y: 360 });

    const rVid = getLayer(reparsed, vidRes.layerId);
    expect(rVid.fillType).toBe('media');
    expect(rVid.fillVideo).toBe('file:///media/clip.mp4');
    expect(rVid.inTime).toBe(0);
    expect(rVid.outTime).toBe(12000);
    expect(rVid.speed).toBe(1);

    const rAud = getLayer(reparsed, audRes.layerId);
    expect(rAud.tag).toBe('audio');
    expect(rAud.src).toBe('file:///media/beat.mp3');
    expect(rAud.inTime).toBe(0);
    expect(rAud.outTime).toBe(4000);
    expect(rAud.speed).toBe(1);
    expect(rAud.gain?.value).toBe(1);
    expect(rAud.mediaFillMode).toBe('fill');
  });
});

describe('createEmbedSceneGroup and ungroupEmbedScene', () => {
  it('groups non-contiguous layers preserving z-order, parenting, media, timing, and XML round-trip', () => {
    let proj = createBlankProject({ width: 1080, height: 1920, totalTime: 8000 });
    // Stack bottom-to-top: [bgImg, boxA, midCircle, boxB, lockedText, extChild]
    const bgImg = addMediaLayer(proj, {
      kind: 'image',
      uri: 'file:///bg.jpg',
      fileName: 'bg.jpg',
      width: 1080,
      height: 1920,
      startTimeMs: 0,
    });
    const heroImg = addMediaLayer(bgImg.project, {
      kind: 'image',
      uri: 'file:///hero.png',
      fileName: 'hero.png',
      width: 500,
      height: 500,
      startTimeMs: 1000,
    });
    const midCircle = addLayer(heroImg.project, 'circle', 500);
    const boxB = addLayer(midCircle.project, 'rect', 2000);
    const lockedText = addLayer(boxB.project, 'text', 0);
    const extChild = addLayer(lockedText.project, 'nullobj', 0);
    proj = extChild.project;

    // Set timings, animation, locking, and parenting
    proj = updateLayerTiming(proj, heroImg.layerId, 1000, 3500);
    proj = updateLayerTiming(proj, boxB.layerId, 2000, 5000);
    proj = toggleTransformKeyframeAtTime(proj, boxB.layerId, 'rotation', 0, 0);
    proj = toggleTransformKeyframeAtTime(proj, boxB.layerId, 'rotation', 1, 180);
    // Internal parent: boxB -> heroImg
    proj = updateLayerMeta(proj, boxB.layerId, { parent: heroImg.layerId });
    // External parent pointing into group: extChild -> boxB
    proj = updateLayerMeta(proj, extChild.layerId, { parent: boxB.layerId });
    // Locked layer passed in selection must be skipped
    proj = updateLayerMeta(proj, lockedText.layerId, { locked: true });
    // External parent on a moved member (heroImg -> bgImg) should be cleared inside nestedScene
    proj = updateLayerMeta(proj, heroImg.layerId, { parent: bgImg.layerId });

    // Pass reversed/duplicate IDs + locked ID + missing ID
    const grouped = createEmbedSceneGroup(
      proj,
      [boxB.layerId, lockedText.layerId, 'does-not-exist', heroImg.layerId, boxB.layerId],
      'Hero Card',
    );
    expect(grouped.groupId).not.toBe('');

    // Original untouched
    expect(proj.layers).toHaveLength(6);

    // Highest grouped member was boxB (index 3), so group replaces [heroImg, boxB] at boxB's slot:
    // [bgImg, midCircle, GROUP, lockedText, extChild]
    expect(grouped.project.layers.map((l) => l.id)).toEqual([
      bgImg.layerId,
      midCircle.layerId,
      grouped.groupId,
      lockedText.layerId,
      extChild.layerId,
    ]);

    // External child's parent link to moved layer boxB was cleared
    expect(getLayer(grouped.project, extChild.layerId).parent).toBeUndefined();

    const groupLayer = getLayer(grouped.project, grouped.groupId);
    expect(groupLayer.tag).toBe('embedScene');
    expect(groupLayer.label).toBe('Hero Card');
    expect(groupLayer.fillType).toBe('intrinsic');
    expect(groupLayer.startTime).toBe(1000);
    expect(groupLayer.endTime).toBe(5000);
    expect(groupLayer.transform.location.value).toEqual({ x: 540, y: 960, z: 0 });
    expect(groupLayer.nestedScene).toBeDefined();

    const nested = groupLayer.nestedScene!;
    expect(nested.scene.title).toBe('Hero Card');
    expect(nested.scene.totalTime).toBe(4000);
    expect(nested.scene.bgcolor).toBe('#00000000');
    expect(nested.scene.bgcolorRgba).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(nested.bookmarks).toEqual([]);

    // Only referenced media (`hero.png`) copied into nested scene, NOT `bg.jpg`
    expect(nested.media.map((m) => m.uri)).toEqual(['file:///hero.png']);

    // Nested layers retain original z-order [heroImg, boxB] and shifted timing
    expect(nested.layers.map((l) => l.id)).toEqual([heroImg.layerId, boxB.layerId]);
    const nestedHero = nested.layers[0]!;
    const nestedBox = nested.layers[1]!;
    expect(nestedHero.startTime).toBe(0);
    expect(nestedHero.endTime).toBe(2500);
    expect(nestedHero.parent).toBeUndefined(); // external parent cleared
    expect(nestedBox.startTime).toBe(1000);
    expect(nestedBox.endTime).toBe(4000);
    expect(nestedBox.parent).toBe(heroImg.layerId); // internal parent preserved!

    // Animated property evaluates identically at shifted nested time
    const origRot = evaluateTransform(
      getLayer(proj, boxB.layerId).transform,
      fractionalTime(getLayer(proj, boxB.layerId), 3500),
      proj.scene,
    ).rotation;
    const nestedRot = evaluateTransform(
      nestedBox.transform,
      fractionalTime(nestedBox, 3500 - groupLayer.startTime),
      nested.scene,
    ).rotation;
    expect(nestedRot).toBeCloseTo(origRot, 6);

    // Round-trip through serializeProject -> parseProject
    const xml = serializeProject(grouped.project);
    const reparsed = parseProject(xml);
    const reparsedGroup = getLayer(reparsed, grouped.groupId);
    expect(reparsedGroup.tag).toBe('embedScene');
    expect(reparsedGroup.fillType).toBe('intrinsic');
    expect(reparsedGroup.startTime).toBe(1000);
    expect(reparsedGroup.endTime).toBe(5000);
    expect(reparsedGroup.nestedScene?.scene.bgcolor).toBe('#00000000');
    expect(reparsedGroup.nestedScene?.scene.bgcolorRgba).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    expect(reparsedGroup.nestedScene?.scene.totalTime).toBe(4000);
    expect(reparsedGroup.nestedScene?.media.map((m) => m.uri)).toEqual(['file:///hero.png']);
    expect(reparsedGroup.nestedScene?.layers.map((l) => l.id)).toEqual([
      heroImg.layerId,
      boxB.layerId,
    ]);
    expect(reparsedGroup.nestedScene?.layers[1]?.parent).toBe(heroImg.layerId);

    // No-op when only locked or missing IDs are given
    const emptyGroup = createEmbedSceneGroup(proj, [lockedText.layerId, 'missing']);
    expect(emptyGroup.groupId).toBe('');
    expect(emptyGroup.project).toBe(proj);
  });

  it('ungroups an embedScene restoring shifted timestamps, z-position, missing media, and handling duplicates', () => {
    let proj = createBlankProject({ totalTime: 6000 });
    const a = addLayer(proj, 'rect', 500);
    const b = addLayer(a.project, 'circle', 1500);
    const c = addLayer(b.project, 'text', 0);
    proj = updateLayerMeta(c.project, b.layerId, { parent: a.layerId });

    const grouped = createEmbedSceneGroup(proj, [a.layerId, b.layerId], 'Pair');
    // Parent c to group, and add a new media item inside the nested scene only
    let withExtra = updateLayerMeta(grouped.project, c.layerId, { parent: grouped.groupId });
    withExtra = updateSceneAtPath(withExtra, [grouped.groupId], (sub) =>
      addMediaLayer(sub, {
        kind: 'image',
        uri: 'file:///nested-only.png',
        fileName: 'nested-only.png',
        startTimeMs: 200,
      }).project,
    );

    // Locked group cannot be ungrouped
    const lockedGroupProj = updateLayerMeta(withExtra, grouped.groupId, { locked: true });
    expect(ungroupEmbedScene(lockedGroupProj, grouped.groupId)).toBe(lockedGroupProj);
    // Missing or non-embedScene returns unchanged
    expect(ungroupEmbedScene(withExtra, 'missing')).toBe(withExtra);
    expect(ungroupEmbedScene(withExtra, c.layerId)).toBe(withExtra);

    // Ungroup restores shifted times, merges nested-only media, clears external parent pointing to group
    const ungrouped = ungroupEmbedScene(withExtra, grouped.groupId);
    expect(ungrouped.layers).toHaveLength(4); // a, b, nestedImg, c
    expect(ungrouped.layers[0]!.id).toBe(a.layerId);
    expect(ungrouped.layers[1]!.id).toBe(b.layerId);
    expect(ungrouped.layers[3]!.id).toBe(c.layerId);
    expect(ungrouped.layers[0]!.startTime).toBe(500);
    expect(ungrouped.layers[0]!.endTime).toBe(3500);
    expect(ungrouped.layers[1]!.startTime).toBe(1500);
    expect(ungrouped.layers[1]!.endTime).toBe(4500);
    expect(ungrouped.layers[1]!.parent).toBe(a.layerId);
    expect(ungrouped.layers[2]!.startTime).toBe(700); // 500 groupStart + 200
    expect(ungrouped.layers[3]!.parent).toBeUndefined();
    expect(ungrouped.media.map((m) => m.uri)).toEqual(['file:///nested-only.png']);

    // Duplicate group and ungroup both -> guarantees unique layer IDs and valid internal parenting
    const dup = duplicateLayer(grouped.project, grouped.groupId)!;
    const afterFirstUngroup = ungroupEmbedScene(dup.project, grouped.groupId);
    const afterSecondUngroup = ungroupEmbedScene(afterFirstUngroup, dup.layerId);
    const allIds = afterSecondUngroup.layers.map((l) => l.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    // Both copies preserve valid parent links pointing to their own sibling rect
    const circles = afterSecondUngroup.layers.filter((l) => l.shapeType === '.circle');
    expect(circles).toHaveLength(2);
    for (const circle of circles) {
      expect(circle.parent).toBeDefined();
      expect(afterSecondUngroup.layers.some((l) => l.id === circle.parent)).toBe(true);
    }
  });
});

describe('getSceneAtPath and updateSceneAtPath (nested scene navigation)', () => {
  it('resolves breadcrumbs and immutably updates scenes at arbitrary nesting depths', () => {
    let root = createBlankProject({ title: 'Root Comp', width: 1280, height: 720 });
    const sibling = addLayer(root, 'rect', 0);
    const innerA = addLayer(sibling.project, 'circle', 200);
    const innerB = addLayer(innerA.project, 'text', 400);
    root = innerB.project;

    // Depth 1 group
    const g1 = createEmbedSceneGroup(root, [innerA.layerId, innerB.layerId], 'Outer Group');
    root = g1.project;

    // Depth 2 group created inside Outer Group using updateSceneAtPath!
    let innerGroupId = '';
    root = updateSceneAtPath(root, [g1.groupId], (sub) => {
      const g2 = createEmbedSceneGroup(sub, [innerB.layerId], 'Inner Group');
      innerGroupId = g2.groupId;
      return g2.project;
    });

    // Depth 3 group inside Inner Group!
    let deepGroupId = '';
    root = updateSceneAtPath(root, [g1.groupId, innerGroupId], (sub) => {
      const g3 = createEmbedSceneGroup(sub, [innerB.layerId], 'Deepest Group');
      deepGroupId = g3.groupId;
      return g3.project;
    });

    // Depth 0 lookup
    const atRoot = getSceneAtPath(root, []);
    expect(atRoot).not.toBeNull();
    expect(atRoot!.project).toBe(root);
    expect(atRoot!.layer).toBeNull();
    expect(atRoot!.breadcrumbs).toEqual([{ layerId: null, label: 'Root Comp' }]);

    // Empty root title falls back to 'Main Scene'
    const untitled = createBlankProject({ title: '' });
    expect(getSceneAtPath(untitled, [])?.breadcrumbs).toEqual([
      { layerId: null, label: 'Main Scene' },
    ]);

    // Depth 3 lookup
    const atDeep = getSceneAtPath(root, [g1.groupId, innerGroupId, deepGroupId]);
    expect(atDeep).not.toBeNull();
    expect(atDeep!.layer?.id).toBe(deepGroupId);
    expect(atDeep!.breadcrumbs).toEqual([
      { layerId: null, label: 'Root Comp' },
      { layerId: g1.groupId, label: 'Outer Group' },
      { layerId: innerGroupId, label: 'Inner Group' },
      { layerId: deepGroupId, label: 'Deepest Group' },
    ]);
    expect(atDeep!.project.layers.map((l) => l.id)).toEqual([innerB.layerId]);

    // Invalid paths return null
    expect(getSceneAtPath(root, ['missing'])).toBeNull();
    expect(getSceneAtPath(root, [sibling.layerId])).toBeNull(); // non-embedScene
    expect(getSceneAtPath(root, [g1.groupId, 'missing'])).toBeNull();
    expect(getSceneAtPath(root, [g1.groupId, innerGroupId, innerB.layerId])).toBeNull();

    // Update at depth 3 immutably updates text while preserving structural sharing on untouched sibling
    const origSiblingRef = getLayer(root, sibling.layerId);
    const updatedRoot = updateSceneAtPath(root, [g1.groupId, innerGroupId, deepGroupId], (sub) =>
      updateLayerText(sub, innerB.layerId, { content: 'Edited Deep Inside!' }),
    );
    expect(updatedRoot).not.toBe(root);
    expect(getLayer(updatedRoot, sibling.layerId)).toBe(origSiblingRef); // structural sharing
    expect(
      getSceneAtPath(updatedRoot, [g1.groupId, innerGroupId, deepGroupId])?.project.layers[0]?.text
        ?.content,
    ).toBe('Edited Deep Inside!');
    // Original deep scene untouched
    expect(
      getSceneAtPath(root, [g1.groupId, innerGroupId, deepGroupId])?.project.layers[0]?.text
        ?.content,
    ).toBe('New Text');

    // Depth 0 updateSceneAtPath invokes updater on root
    const renamedRoot = updateSceneAtPath(root, [], (p) =>
      updateSceneSettings(p, { title: 'Renamed Root' }),
    );
    expect(renamedRoot.scene.title).toBe('Renamed Root');

    // Invalid path or no-op updater returns exact root reference
    expect(
      updateSceneAtPath(root, [g1.groupId, 'non-existent'], (sub) =>
        updateSceneSettings(sub, { title: 'Nope' }),
      ),
    ).toBe(root);
    expect(updateSceneAtPath(root, [g1.groupId, innerGroupId], (sub) => sub)).toBe(root);

    // Verify all new APIs are re-exported from package root index.ts
    expect(indexPasteEffectToLayer).toBe(pasteEffectToLayer);
    expect(indexAddMediaLayer).toBe(addMediaLayer);
    expect(indexCreateEmbedSceneGroup).toBe(createEmbedSceneGroup);
    expect(indexUngroupEmbedScene).toBe(ungroupEmbedScene);
    expect(indexGetSceneAtPath).toBe(getSceneAtPath);
    expect(indexImportProjectAsEmbedScene).toBe(importProjectAsEmbedScene);
    expect(indexUpdateSceneAtPath).toBe(updateSceneAtPath);
  });

  it('imports another project as an embedScene pre-comp with collision-free URI & layer ID remapping', () => {
    const hostXml = `<?xml version="1.0" encoding="UTF-8"?>
<scene title="Host Comp" width="1080" height="1920" fps="60" totalTime="3000" bgcolor="#ff000000">
  <media uri="amproj:shared.jpg" filename="host.jpg" type="image/jpeg" width="1080" height="1920" />
  <shape id="10" label="Host Photo" startTime="0" endTime="3000" fillType="media" fillImage="amproj:shared.jpg">
    <transform />
  </shape>
</scene>`;

    const importedXml = `<?xml version="1.0" encoding="UTF-8"?>
<scene title="Imported Preset" width="1080" height="1920" fps="30" totalTime="5000" bgcolor="#ff000000">
  <media uri="amproj:shared.jpg" filename="preset.jpg" type="image/jpeg" width="540" height="960" />
  <media uri="amproj:song.mp3" filename="song.mp3" type="audio/mpeg" duration="5000" />
  <nullobj id="10" label="Null Parent" startTime="0" endTime="5000">
    <transform />
  </nullobj>
  <shape id="11" label="Preset Photo" parent="10" startTime="0" endTime="5000" fillType="media" fillImage="amproj:shared.jpg">
    <transform />
  </shape>
  <audio id="12" label="Song" startTime="0" endTime="5000" src="amproj:song.mp3" />
</scene>`;

    const host = parseProject(hostXml);
    const imported = parseProject(importedXml);

    const result = importProjectAsEmbedScene(host, imported, {
      label: 'Imported Preset',
      startTimeMs: 1000,
      namespacePrefix: 'imp_test',
    });

    // Inputs remain untouched
    expect(host.layers).toHaveLength(1);
    expect(host.media).toHaveLength(1);
    expect(imported.media[0]!.uri).toBe('amproj:shared.jpg');

    // Host extended to fit startTime (1000) + imported duration (5000) = 6000
    expect(result.project.scene.totalTime).toBe(6000);
    expect(result.project.layers).toHaveLength(2);
    expect(result.addedMediaCount).toBe(2);

    // Colliding URI was namespaced, non-colliding URI preserved
    expect(result.uriRemap['amproj:shared.jpg']).toBe('amproj:imp_test/shared.jpg');
    expect(result.uriRemap['amproj:song.mp3']).toBe('amproj:song.mp3');

    // Host media bin now has all 3 distinct assets (host + 2 imported)
    expect(result.project.media.map((m) => m.uri)).toEqual([
      'amproj:shared.jpg',
      'amproj:imp_test/shared.jpg',
      'amproj:song.mp3',
    ]);

    // Embedded layer holds remapped URIs and remapped colliding layer ID '10' with parent link intact
    const embed = result.project.layers.find((l) => l.id === result.layerId)!;
    expect(embed.tag).toBe('embedScene');
    expect(embed.label).toBe('Imported Preset');
    expect(embed.startTime).toBe(1000);
    expect(embed.endTime).toBe(6000);
    expect(embed.nestedScene).toBeDefined();

    const nestedLayers = embed.nestedScene!.layers;
    const nestedNull = nestedLayers.find((l) => l.label === 'Null Parent')!;
    const nestedPhoto = nestedLayers.find((l) => l.label === 'Preset Photo')!;
    const nestedAudio = nestedLayers.find((l) => l.label === 'Song')!;

    expect(nestedNull.id).not.toBe('10');
    expect(nestedPhoto.parent).toBe(nestedNull.id);
    expect(nestedPhoto.fillImage).toBe('amproj:imp_test/shared.jpg');
    expect(nestedAudio.src).toBe('amproj:song.mp3');

    // Round-trips cleanly through XML serializer & parser
    const roundTripped = parseProject(serializeProject(result.project));
    expect(roundTripped.media).toHaveLength(3);
    expect(roundTripped.layers.some((l) => l.tag === 'embedScene' && l.label === 'Imported Preset')).toBe(
      true,
    );
  });
});

describe('collectReferencedMediaUris', () => {
  it('finds media used inside a group that no <media> entry declares', () => {
    let p = createBlankProject();
    const a = addLayer(p, 'rect', 0);
    p = a.project;
    const g = createEmbedSceneGroup(p, [a.layerId], 'Photo group');
    const nested = g.project.layers.find((l) => l.id === g.groupId)!.nestedScene!;
    nested.layers[0]!.fillImage = 'sample:kitten1';
    const uris = new Set<string>();
    collectReferencedMediaUris(g.project.layers, uris);
    expect(nested.media.some((m) => m.uri === 'sample:kitten1')).toBe(false);
    expect(uris.has('sample:kitten1')).toBe(true);
  });
});

describe('setMediaFillMode', () => {
  it('sets every media layer, inside groups too, and can target one uri', () => {
    let p = createBlankProject();
    const a = addLayer(p, 'rect', 0);
    const b = addLayer(a.project, 'rect', 0);
    const plain = addLayer(b.project, 'rect', 0);
    const g = createEmbedSceneGroup(plain.project, [a.layerId], 'Photo group');
    p = g.project;
    const nested = p.layers.find((l) => l.id === g.groupId)!.nestedScene!;
    Object.assign(nested.layers[0]!, { fillType: 'media', fillImage: 'sample:kitten1' });
    Object.assign(p.layers.find((l) => l.id === b.layerId)!, { fillType: 'media', fillImage: 'sample:cat2' });

    const all = setMediaFillMode(p, 'fit');
    const inGroup = (proj: typeof p) => proj.layers.find((l) => l.id === g.groupId)!.nestedScene!.layers[0]!;
    expect(inGroup(all).mediaFillMode).toBe('fit');
    expect(all.layers.find((l) => l.id === b.layerId)!.mediaFillMode).toBe('fit');
    expect(all.layers.find((l) => l.id === plain.layerId)!.mediaFillMode).toBeUndefined();
    expect(setMediaFillMode(all, 'fit')).toBe(all);

    const one = setMediaFillMode(all, 'stretch', 'sample:cat2');
    expect(one.layers.find((l) => l.id === b.layerId)!.mediaFillMode).toBe('stretch');
    expect(inGroup(one).mediaFillMode).toBe('fit');
  });
});
