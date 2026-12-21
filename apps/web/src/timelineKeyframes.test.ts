import { describe, expect, it } from 'vitest';
import { addLayer, createBlankProject, parseProject, serializeProject, type AmLayer, type AmProperty } from '@web-motion/am-core';
import {
  adjacentKeyTime, copyKeyframes, curveTargets, editKeyframes, editTimelineKeyframe, keyInterpolation, layerKeyframeTracks, nextTwirlView,
  nudgedKeyTime, twirlChannels,
} from './timelineKeyframes.js';
import { evaluateKeyable } from '@web-motion/am-core';

function fixture(locked = false) {
  const { project } = addLayer(createBlankProject({ fps: 120, totalTime: 2000 }), 'rect', 100);
  const rect = project.layers[0]!;
  const amount: AmProperty = {
    name: 'amount', type: 'float', rawType: 'float', keyed: true, value: 5,
    keyframes: [{ t: 0.5, value: 5 }, { t: 1, value: 9 }],
  };
  const layer: AmLayer = {
    ...rect, locked, startTime: 100, endTime: 1100,
    transform: {
      ...rect.transform,
      rotation: { keyed: true, value: 90, keyframes: [
        { t: 0.9, value: 90 }, { t: 0.5, value: 4, easing: 'step 0.25 0', rawValue: '4' }, { t: 0.51, value: 6 },
      ] },
    },
    effects: [{ id: 'fx.demo', propertyList: [amount], properties: { amount } }],
  };
  const scene = { ...project, layers: [layer] };
  const { channels, markers } = layerKeyframeTracks(layer, scene.scene.totalTime);
  return { scene, layer, markers, rotation: channels.find(ch => ch.id === 'rotation')!,
    effect: channels.find(ch => ch.kind === 'effect')!, fill: channels.find(ch => ch.kind === 'fill')! };
}

describe('timeline property keyframes', () => {
  it('keeps adjacent keys 10 ms apart selectable and groups only simultaneous keys in the clip summary', () => {
    const { markers } = fixture();
    expect(markers.map(m => [m.sceneTimeMs, m.count])).toEqual([[600, 2], [610, 1], [1000, 1], [1100, 1]]);
  });

  it('retimes the original index in an unsorted property without moving the clip, losing easing, or moving another channel', () => {
    const { scene, layer, rotation } = fixture();
    const next = editTimelineKeyframe(scene, layer, rotation, { kind: 'move', index: 1, timeMs: 375 });
    const edited = next.layers[0]!;
    expect([edited.startTime, edited.endTime]).toEqual([100, 1100]);
    expect(edited.transform.rotation.keyframes[1]).toEqual({ t: 0.275, value: 4, easing: 'step 0.25 0', rawValue: '4' });
    expect(edited.effects).toBe(layer.effects);
    expect(layer.transform.rotation.keyframes[1]!.t).toBe(0.5);
    // A pending pointer-up from before undo/another edit cannot write to the new layer.
    expect(editTimelineKeyframe(next, layer, rotation, { kind: 'remove', index: 1 })).toBe(next);
  });

  it('nudges at fractional FPS without crossing another key or leaving the visible part of the clip', () => {
    const { scene, layer, rotation } = fixture();
    expect(nudgedKeyTime(layer, rotation, 1, -1, 2997, 2000)).toBeCloseTo(600 - 100_000 / 2997, 9);
    expect(nudgedKeyTime(layer, rotation, 1, 10, 12000, 2000)).toBeCloseTo(600 + 1000 / 120, 9);
    expect(nudgedKeyTime(layer, rotation, 1, 1, 3000, 2000)).toBe(600);
    expect(nudgedKeyTime(layer, rotation, 1, -100, 3000, 2000)).toBe(100);
    expect(nudgedKeyTime(layer, rotation, 2, 100, 3000, 700)).toBe(700);
    for (const timeMs of [99, 610, 620, 1101]) {
      expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'move', index: 1, timeMs })).toBe(scene);
    }
  });

  it('adds an interpolated effect key at the playhead, keeping the renderer lookup and XML export in sync', () => {
    const { scene, layer, effect } = fixture();
    const next = editTimelineKeyframe(scene, layer, effect, { kind: 'add', timeMs: 850 });
    const fx = next.layers[0]!.effects[0]!;
    expect(fx.properties.amount).toBe(fx.propertyList[0]);
    const exported = parseProject(serializeProject(next));
    expect(exported.layers[0]!.effects[0]!.properties.amount!.keyframes[1]).toMatchObject({ t: 0.75, value: 7 });
    expect(editTimelineKeyframe(scene, layer, effect, { kind: 'add', timeMs: 600 })).toBe(scene);
  });

  it('removes the last fill key without changing the static color or keyframing other properties', () => {
    const { scene, layer, fill } = fixture();
    const keyed = editTimelineKeyframe(scene, layer, fill, { kind: 'add', timeMs: 400 });
    const keyedLayer = keyed.layers[0]!;
    const channel = layerKeyframeTracks(keyedLayer, 2000).channels.find(ch => ch.kind === 'fill')!;
    expect(keyedLayer.fillColor?.keyframes[0]?.t).toBe(0.3);
    const restored = editTimelineKeyframe(keyed, keyedLayer, channel, { kind: 'remove', index: 0 });
    expect(restored.layers[0]!.fillColor).toEqual(layer.fillColor);
    expect(restored.layers[0]!.transform).toBe(layer.transform);
  });

  it('allows locked-layer markers to be viewed but not added, moved or deleted', () => {
    const { scene, layer, rotation, markers } = fixture(true);
    expect(markers[0]!.sceneTimeMs).toBe(600);
    expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'add', timeMs: 500 })).toBe(scene);
    expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'move', index: 1, timeMs: 500 })).toBe(scene);
    expect(editTimelineKeyframe(scene, layer, rotation, { kind: 'remove', index: 1 })).toBe(scene);
  });

  it('twirls down like After Effects: Transform + animated props, U = animated only, P/S/R/T/A = one prop', () => {
    const { layer } = fixture();
    const { channels } = layerKeyframeTracks(layer, 2000);
    const ids = (view: Parameters<typeof twirlChannels>[1]) => twirlChannels(channels, view).map(ch => ch.id);
    expect(ids('keyed')).toEqual(['rotation', 'fx:0:fx.demo:0:amount']);
    expect(ids('all')).toEqual(['location', 'pivot', 'rotation', 'scale', 'skew', 'opacity', 'fx:0:fx.demo:0:amount']);
    expect(ids(['scale', 'location'])).toEqual(['location', 'scale']);

    expect(nextTwirlView(undefined, 'keyed', false)).toBe('keyed');
    expect(nextTwirlView('keyed', 'keyed', false)).toBeUndefined();
    expect(nextTwirlView('keyed', 'scale', false)).toEqual(['scale']);
    expect(nextTwirlView(['scale'], 'scale', false)).toBeUndefined();
    expect(nextTwirlView(['scale'], 'location', true)).toEqual(['scale', 'location']);
    expect(nextTwirlView(['scale'], 'scale', true)).toBeUndefined();
  });

  it('jumps J/K to the nearest key inside the clip on any of the given layers', () => {
    const { layer } = fixture();
    expect(adjacentKeyTime([layer], 2000, 600, 1)).toBe(610);
    expect(adjacentKeyTime([layer], 2000, 600, -1)).toBeUndefined();
    expect(adjacentKeyTime([layer], 2000, 2000, -1)).toBe(1100);
    expect(adjacentKeyTime([layer], 2000, 1100, 1)).toBeUndefined();
  });
});

describe('After Effects keyframe batch edits', () => {
  // rotation keys by time: #1 t=0.5 (600 ms), #2 t=0.51 (610 ms), #0 t=0.9 (1000 ms)
  const base = fixture();
  const fixtureScene = () => base;
  const rot = (index: number) => ({ layerId: base.layer.id, channelId: 'rotation', index });

  it('Easy Ease writes the halves of the neighbouring intervals and the icon reads them back', () => {
    const { scene } = fixtureScene();
    const eased = editKeyframes(scene, [rot(2)], { kind: 'interpolation', side: 'both', type: 'ease' })!;
    const keys = eased.project.layers[0]!.transform.rotation.keyframes;
    // into #2: interval #1 -> #2 was a 0.25 step, now an ease-in half on a linear out half
    expect(keys[2]!.easing).toBe('cubicBezier 0 0 0.6667 1');
    // out of #2: interval #2 -> #0, stored on #0
    expect(keys[0]!.easing).toBe('cubicBezier 0.3333 0 1 1');
    expect(keyInterpolation(keys, 2)).toEqual({ in: 'ease', out: 'ease' });
    expect(keyInterpolation(keys, 1)).toEqual({ in: 'linear', out: 'linear' }); // first key mirrors its out side
    expect(eased.refs).toEqual([rot(2)]);

    const linear = editKeyframes(eased.project, [rot(2)], { kind: 'interpolation', side: 'both', type: 'linear' })!;
    expect(linear.project.layers[0]!.transform.rotation.keyframes.map(k => k.easing ?? 'linear')).toEqual(['linear', 'step 0.25 0', 'linear']);
  });

  it('picks the intervals a curve applies to', () => {
    const { scene } = fixtureScene();
    // by time: #1 -> #2 -> #0
    expect(curveTargets(scene, [rot(1), rot(2), rot(0)])).toEqual([rot(2), rot(0)]);
    expect(curveTargets(scene, [rot(1), rot(0)])).toEqual([]); // not neighbours
    expect(curveTargets(scene, [rot(2)])).toEqual([rot(0)]); // one key: the interval leaving it
    expect(curveTargets(scene, [rot(0)])).toEqual([]); // last key has no interval after it
  });

  it('sets the curve of one interval from a Graph Editor handle drag', () => {
    const { scene } = fixtureScene();
    const next = editKeyframes(scene, [rot(0)], { kind: 'easing', easing: 'cubicBezier 0.2 0.1 0.7 1.3' })!;
    const keys = next.project.layers[0]!.transform.rotation.keyframes;
    expect(keys[0]!.easing).toBe('cubicBezier 0.2 0.1 0.7 1.3');
    expect(keyInterpolation(keys, 2).out).toBe('bezier');
    expect(keyInterpolation(keys, 0).in).toBe('bezier');
    expect(editKeyframes(next.project, [rot(0)], { kind: 'easing', easing: 'cubicBezier 0.2 0.1 0.7 1.3' })).toBeNull();
  });

  it('Toggle Hold keeps the value until the next key, and toggles back', () => {
    const { scene, layer } = fixtureScene();
    const held = editKeyframes(scene, [rot(2)], { kind: 'toggle-hold' })!;
    const rotation = held.project.layers[0]!.transform.rotation;
    expect(keyInterpolation(rotation.keyframes, 2).out).toBe('hold');
    expect(keyInterpolation(rotation.keyframes, 0).in).toBe('hold');
    expect(evaluateKeyable(rotation, 0.89)).toBe(6);
    expect(evaluateKeyable(layer.transform.rotation, 0.89)).not.toBe(6);
    const back = editKeyframes(held.project, [rot(2)], { kind: 'toggle-hold' })!;
    expect(back.project.layers[0]!.transform.rotation.keyframes[0]!.easing).toBe('linear');
  });

  it('shifts a multi-channel selection together, past the clip but clamped to the comp, and refuses to merge keys', () => {
    const { scene } = fixtureScene();
    const fx = { layerId: rot(0).layerId, channelId: layerKeyframeTracks(scene.layers[0]!, 2000).channels.find(c => c.kind === 'effect')!.id, index: 1 };
    // the effect key sits on the clip end (1100 ms) and may leave it, up to the comp end (2000 ms)
    const moved = editKeyframes(scene, [rot(0), fx], { kind: 'shift', deltaMs: 1000 })!;
    expect(moved.project.layers[0]!.effects[0]!.propertyList[0]!.keyframes[1]!.t).toBeCloseTo(1.9, 9);
    expect(moved.project.layers[0]!.transform.rotation.keyframes[0]!.t).toBeCloseTo(1.8, 9);
    const left = editKeyframes(scene, [rot(0), fx], { kind: 'shift', deltaMs: -50 })!;
    expect(left.project.layers[0]!.transform.rotation.keyframes[0]!.t).toBeCloseTo(0.85, 9);
    expect(left.project.layers[0]!.effects[0]!.propertyList[0]!.keyframes[1]!.t).toBeCloseTo(0.95, 9);
    // #1 (600 ms) + 10 ms lands on #2
    expect(editKeyframes(scene, [rot(1)], { kind: 'shift', deltaMs: 10 })).toBeNull();
    // moving both together is fine
    expect(editKeyframes(scene, [rot(1), rot(2)], { kind: 'shift', deltaMs: 10 })).not.toBeNull();
  });

  it('deletes, copies and pastes at the playhead, replacing keys already there', () => {
    const { scene } = fixtureScene();
    const deleted = editKeyframes(scene, [rot(0), rot(2)], { kind: 'delete' })!;
    expect(deleted.project.layers[0]!.transform.rotation.keyframes.map(k => k.t)).toEqual([0.5]);
    expect(deleted.refs).toEqual([]);

    const clipboard = copyKeyframes(scene, [rot(1), rot(0)])!;
    expect(clipboard.entries.map(e => [e.offsetMs, e.value])).toEqual([[0, 4], [400, 90]]);
    const pasted = editKeyframes(scene, [], { kind: 'paste', clipboard, layerId: rot(0).layerId, timeMs: 600 })!;
    const keys = pasted.project.layers[0]!.transform.rotation.keyframes;
    expect(keys.length).toBe(3); // both landed on existing keys
    const late = editKeyframes(scene, [], { kind: 'paste', clipboard, layerId: rot(0).layerId, timeMs: 1700 })!;
    expect(late.project.layers[0]!.transform.rotation.keyframes.length).toBe(4); // 1700 ms in; 2100 ms is past the comp end
    expect(late.refs.length).toBe(1);
  });
});
