import {
  deleteKeyframeFromKeyable,
  evaluateKeyable,
  findKeyframeIndexNear,
  toggleKeyableKeyframeAtTime,
  type AmKeyable,
  type AmKeyframe,
  type AmLayer,
  type AmProject,
  type AmPropertyType,
  type AmPropertyValue,
  type EditableTransformValue,
} from '@web-motion/am-core';
import type { TransformPropName } from './editorTypes.js';

const TRANSFORM_LABELS = {
  location: 'Position', pivot: 'Pivot', rotation: 'Rotation', scale: 'Scale', skew: 'Skew', opacity: 'Opacity',
} as const satisfies Record<TransformPropName, string>;

// Only absorb floating-point conversion noise, never merge distinct frames on long clips.
export const TIME_EPSILON_MS = 0.000001;

export type KeyframeChannel = {
  id: string;
  label: string;
  keyable: AmKeyable<AmPropertyValue>;
} & (
  | { kind: 'transform'; propName: TransformPropName }
  | { kind: 'fill' }
  | { kind: 'effect'; effectIndex: number; propertyIndex: number; propName: string }
);

export type TimelineKeyEdit =
  | { kind: 'add'; timeMs: number }
  | { kind: 'remove'; index: number }
  | { kind: 'move'; index: number; timeMs: number };

interface SummaryMarker {
  sceneTimeMs: number;
  pctInClip: number;
  channelId: string;
  count: number;
  effectOnly: boolean;
}

export interface LayerKeyframeTracks {
  channels: KeyframeChannel[];
  markers: SummaryMarker[];
}

export function layerKeyframeTracks(layer: AmLayer, totalTime: number): LayerKeyframeTracks {
  const channels: KeyframeChannel[] = (Object.keys(TRANSFORM_LABELS) as TransformPropName[]).map(propName => ({
    id: propName, kind: 'transform', propName, label: TRANSFORM_LABELS[propName], keyable: layer.transform[propName],
  }));
  if (layer.fillColor) channels.push({ id: 'fill', kind: 'fill', label: 'Fill color', keyable: layer.fillColor });
  layer.effects.forEach((effect, effectIndex) => {
    const props = effect.propertyList.length ? effect.propertyList : Object.values(effect.properties);
    props.forEach((prop, propertyIndex) => channels.push({
      id: `fx:${effectIndex}:${effect.id}:${propertyIndex}:${prop.name}`, kind: 'effect', effectIndex, propertyIndex, propName: prop.name,
      label: `FX ${effectIndex + 1} · ${effect.id.split('.').pop()} / ${prop.name}`, keyable: prop,
    }));
  });

  const byTime = new Map<number, SummaryMarker>();
  const start = Math.max(0, layer.startTime);
  const end = Math.min(totalTime, layer.endTime);
  if (end > start) {
    for (const channel of channels) {
      if (!channel.keyable.keyed) continue;
      for (const key of channel.keyable.keyframes) {
        const ms = keyTimeMs(layer, key.t);
        if (!Number.isFinite(ms) || ms < start || ms > end) continue;
        const marker = byTime.get(key.t);
        if (marker) {
          marker.count++;
          marker.effectOnly &&= channel.kind === 'effect';
        } else {
          byTime.set(key.t, {
            sceneTimeMs: ms, pctInClip: 100 * (ms - start) / (end - start),
            channelId: channel.id, count: 1, effectOnly: channel.kind === 'effect',
          });
        }
      }
    }
  }
  return { channels, markers: [...byTime.values()].sort((a, b) => a.sceneTimeMs - b.sceneTimeMs) };
}

/** Property rows of a twirled-down layer: Transform + animated props, only animated (U), or chosen Transform props (P/S/R/T/A). */
export type TwirlView = 'all' | 'keyed' | readonly TransformPropName[];

const isKeyed = (ch: KeyframeChannel) => ch.keyable.keyed && ch.keyable.keyframes.length > 0;

export function twirlChannels(channels: readonly KeyframeChannel[], view: TwirlView): KeyframeChannel[] {
  if (view === 'keyed') return channels.filter(isKeyed);
  if (view === 'all') return channels.filter(ch => ch.kind === 'transform' || isKeyed(ch));
  return channels.filter(ch => ch.kind === 'transform' && view.includes(ch.propName));
}

/** After Effects reveal keys: U toggles animated props; P/S/R/T/A shows one prop (again: collapse); Shift adds/removes it. */
export function nextTwirlView(current: TwirlView | undefined, key: 'keyed' | TransformPropName, additive: boolean): TwirlView | undefined {
  if (key === 'keyed') return current === 'keyed' ? undefined : 'keyed';
  if (!additive) return Array.isArray(current) && current.length === 1 && current[0] === key ? undefined : [key];
  const base: readonly TransformPropName[] = Array.isArray(current) ? current : [];
  const next = base.includes(key) ? base.filter(p => p !== key) : [...base, key];
  return next.length ? next : undefined;
}

/** After Effects J/K: the nearest key time before/after `timeMs` on the given layers, inside their clips. */
export function adjacentKeyTime(layers: readonly AmLayer[], totalTime: number, timeMs: number, direction: -1 | 1): number | undefined {
  let best: number | undefined;
  for (const layer of layers) {
    for (const { sceneTimeMs: ms } of layerKeyframeTracks(layer, totalTime).markers) {
      if ((ms - timeMs) * direction <= TIME_EPSILON_MS) continue;
      if (best === undefined || (ms - best) * direction < 0) best = ms;
    }
  }
  return best;
}

export function keyTimeMs(layer: AmLayer, t: number): number {
  return layer.startTime + t * (layer.endTime - layer.startTime);
}

/** Preserve imported sub-frame offsets. Stop at clip/scene edges and never cross a sibling key. */
export function nudgedKeyTime(layer: AmLayer, channel: KeyframeChannel, index: number, frames: number, fphs: number, totalTime: number): number {
  const keys = channel.keyable.keyframes;
  const origin = keyTimeMs(layer, keys[index]!.t);
  const step = 100_000 / fphs;
  const direction = Math.sign(frames);
  let target = Math.max(0, layer.startTime, Math.min(totalTime, layer.endTime, origin + frames * step));
  for (const key of keys) {
    const distance = (keyTimeMs(layer, key.t) - origin) * direction;
    if (distance > 0 && distance <= (target - origin) * direction + TIME_EPSILON_MS) {
      const stepsBefore = Math.max(0, Math.ceil((distance - TIME_EPSILON_MS) / step) - 1);
      target = origin + direction * stepsBefore * step;
    }
  }
  return target;
}

/** Apply one gesture to the active scene, not to the root of a nested project. */
export function editTimelineKeyframe(project: AmProject, layer: AmLayer, channel: KeyframeChannel, edit: TimelineKeyEdit): AmProject {
  const layerIndex = project.layers.indexOf(layer);
  const duration = layer.endTime - layer.startTime;
  if (layerIndex < 0 || layer.locked || duration <= 0) return project;
  if (edit.kind !== 'remove' && (!Number.isFinite(edit.timeMs) || edit.timeMs < Math.max(0, layer.startTime) || edit.timeMs > Math.min(project.scene.totalTime, layer.endTime))) return project;

  function apply<T extends AmPropertyValue>(source: AmKeyable<T>, valueType?: AmPropertyType): AmKeyable<T> {
    if (source !== channel.keyable) return source;
    if (edit.kind === 'remove') return deleteKeyframeFromKeyable(source, edit.index);
    const t = (edit.timeMs - layer.startTime) / duration;
    const epsilon = TIME_EPSILON_MS / duration;
    if (edit.kind === 'add') {
      if (findKeyframeIndexNear(source.keyframes, t, epsilon) >= 0) return source;
      return toggleKeyableKeyframeAtTime(source, t, evaluateKeyable(source, t, { valueType }), epsilon);
    }
    const key = source.keyframes[edit.index];
    if (!key || Math.abs(t - key.t) <= epsilon) return source;
    const direction = Math.sign(t - key.t);
    if (source.keyframes.some(other => (other.t - key.t) * direction > 0 && (other.t - t) * direction <= epsilon)) return source;
    const keyframes = source.keyframes.slice();
    keyframes[edit.index] = { ...key, t };
    return { ...source, keyframes };
  }

  const nextLayer = setChannelKeyable(layer, channel, apply(channel.keyable, channel.kind === 'effect' ? effectPropType(layer, channel) : undefined));
  if (nextLayer === layer) return project;
  const layers = project.layers.slice();
  layers[layerIndex] = nextLayer;
  return { ...project, layers };
}

function effectPropType(layer: AmLayer, channel: Extract<KeyframeChannel, { kind: 'effect' }>): AmPropertyType | undefined {
  const effect = layer.effects[channel.effectIndex];
  const list = effect ? (effect.propertyList.length ? effect.propertyList : Object.values(effect.properties)) : [];
  return list[channel.propertyIndex]?.type;
}

/** The layer with one channel's keyable replaced (same object when nothing changed). */
function setChannelKeyable(layer: AmLayer, channel: KeyframeChannel, updated: AmKeyable<AmPropertyValue>): AmLayer {
  if (updated === channel.keyable) return layer;
  if (channel.kind === 'transform') {
    return {
      ...layer,
      transform: {
        ...layer.transform,
        [channel.propName]: updated,
        ...(channel.propName === 'location' && { hasExplicitLocation: true }),
      },
    };
  }
  if (channel.kind === 'fill') {
    return layer.fillColor ? { ...layer, fillColor: updated as NonNullable<AmLayer['fillColor']> } : layer;
  }
  const effect = layer.effects[channel.effectIndex]!;
  const list = effect.propertyList.length ? effect.propertyList : Object.values(effect.properties);
  const prop = list[channel.propertyIndex]!;
  const propertyList = list.slice();
  propertyList[channel.propertyIndex] = { ...prop, ...updated } as typeof prop;
  const effects = layer.effects.slice();
  const properties = { ...effect.properties, [prop.name]: propertyList[channel.propertyIndex]! };
  effects[channel.effectIndex] = { ...effect, propertyList, properties };
  return { ...layer, effects };
}

// ---------------------------------------------------------------------------
// After Effects keyframe selection, interpolation and batch edits
// ---------------------------------------------------------------------------

/** One keyframe: layer, channel id (see layerKeyframeTracks) and index in its keyframes array. */
export interface KeyRef {
  layerId: string;
  channelId: string;
  index: number;
}

export const keyRefId = (ref: KeyRef): string => `${ref.layerId}\u0000${ref.channelId}\u0000${ref.index}`;

export function parseKeyRefId(id: string): KeyRef {
  const [layerId = '', channelId = '', index = '-1'] = id.split('\u0000');
  return { layerId, channelId, index: Number(index) };
}

/** How one side of a keyframe's curve looks, as the After Effects keyframe icon shows it. */
export type KeyInterp = 'linear' | 'ease' | 'hold' | 'bezier';

export interface Halves {
  hold: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  custom: boolean;
}

const EASE_INFLUENCE = 1 / 3; // After Effects Easy Ease: 33.33% influence, 0 speed.
const HOLD_EASING = 'step 0 0';

/** The bezier handles of an interval's easing; hold and non-bezier easings (elastic, bounce…) report `hold` / `custom`. */
export function parseHalves(spec: string | undefined): Halves {
  const parts = (spec ?? '').trim().split(/\s+/);
  if (parts[0] === 'step' && Number(parts[1] ?? 0.25) === 0) return { hold: true, x1: 0, y1: 0, x2: 1, y2: 1, custom: false };
  if (parts[0] === 'cubicBezier') {
    const [x1 = 0, y1 = 0, x2 = 1, y2 = 1] = parts.slice(1, 5).map(Number).map(n => (Number.isFinite(n) ? n : NaN));
    if ([x1, y1, x2, y2].every(Number.isFinite)) return { hold: false, x1, y1, x2, y2, custom: false };
  }
  return { hold: false, x1: 0, y1: 0, x2: 1, y2: 1, custom: Boolean(parts[0]) && parts[0] !== 'linear' };
}

export function serializeHalves(h: Halves): string {
  if (h.hold) return HOLD_EASING;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  if (near(h.x1, h.y1) && near(h.x2, h.y2)) return 'linear';
  const f = (n: number) => Number(n.toFixed(4));
  return `cubicBezier ${f(h.x1)} ${f(h.y1)} ${f(h.x2)} ${f(h.y2)}`;
}

function classify(spec: string | undefined, side: 'in' | 'out'): KeyInterp {
  const h = parseHalves(spec);
  if (h.hold) return 'hold';
  if (h.custom) return 'bezier';
  const [x, y, flat] = side === 'out' ? [h.x1, h.y1, 0] : [h.x2, h.y2, 1];
  if (Math.abs(x - y) < 1e-3) return 'linear';
  return Math.abs(y - flat) < 1e-3 ? 'ease' : 'bezier';
}

/** Key indices sorted by time (keyframe arrays may be unsorted). */
function timeOrder(keys: readonly AmKeyframe<unknown>[]): number[] {
  return keys.map((_, i) => i).sort((a, b) => keys[a]!.t - keys[b]!.t);
}

/**
 * Keys whose stored easing is the curve of an interval picked by a key selection (Wavy / Flow
 * "Apply"): every interval with both ends selected; a channel with one selected key gets the
 * interval leaving that key. Easing lives on an interval's end key.
 */
export function curveTargets(project: AmProject, refs: readonly KeyRef[]): KeyRef[] {
  const byChannel = new Map<string, KeyRef[]>();
  for (const ref of refs) {
    const id = `${ref.layerId}\u0000${ref.channelId}`;
    byChannel.set(id, [...(byChannel.get(id) ?? []), ref]);
  }
  const out: KeyRef[] = [];
  for (const group of byChannel.values()) {
    const { layerId, channelId } = group[0]!;
    const layer = project.layers.find(l => l.id === layerId);
    const channel = layer && layerKeyframeTracks(layer, project.scene.totalTime).channels.find(ch => ch.id === channelId);
    if (!channel) continue;
    const order = timeOrder(channel.keyable.keyframes);
    const picked = new Set(group.map(r => r.index));
    const ends = order.filter((index, p) => p > 0 && picked.has(index) && picked.has(order[p - 1]!));
    if (picked.size === 1) {
      const next = order[order.indexOf(group[0]!.index) + 1];
      if (next !== undefined) ends.push(next);
    }
    out.push(...ends.map(index => ({ layerId, channelId, index })));
  }
  return out;
}

/** Interpolation into and out of a key. A side with no neighbour mirrors the other, as AE draws it. */
export function keyInterpolation(keys: readonly AmKeyframe<unknown>[], index: number): { in: KeyInterp; out: KeyInterp } {
  const order = timeOrder(keys);
  const p = order.indexOf(index);
  const prev = p > 0;
  const next = p >= 0 && p < order.length - 1 ? order[p + 1]! : -1;
  const inSide = prev ? classify(keys[index]?.easing, 'in') : undefined;
  const outSide = next >= 0 ? classify(keys[next]!.easing, 'out') : undefined;
  return { in: inSide ?? outSide ?? 'linear', out: outSide ?? inSide ?? 'linear' };
}

export interface KeyClipboard {
  entries: { channelId: string; offsetMs: number; value: AmPropertyValue; easing?: string }[];
}

export type KeyBatchEdit =
  | { kind: 'shift'; deltaMs: number }
  | { kind: 'delete' }
  /** Linear / Easy Ease (F9), Easy Ease In (Shift+F9), Easy Ease Out (Ctrl+Shift+F9). */
  | { kind: 'interpolation'; side: 'in' | 'out' | 'both'; type: 'linear' | 'ease' }
  /** Graph Editor handle drag: the curve of the interval that ends at each given key. */
  | { kind: 'easing'; easing: string }
  /** Toggle Hold Keyframe (Ctrl+Alt+H): hold the value until the next key. */
  | { kind: 'toggle-hold' }
  /** Paste copied keys on `layerId` with the earliest at `timeMs`; keys already there are replaced, keys past the comp end dropped. */
  | { kind: 'paste'; clipboard: KeyClipboard; layerId: string; timeMs: number };

type ChannelEdit = (layer: AmLayer, channel: KeyframeChannel, indices: number[]) =>
  { keyable: AmKeyable<AmPropertyValue>; indices: number[] } | null;

/** Groups refs by layer and channel, applies `edit` to each channel, returns the new scene and selection. */
function editChannels(project: AmProject, refs: readonly KeyRef[], edit: ChannelEdit): { project: AmProject; refs: KeyRef[] } | null {
  const byLayer = new Map<string, Map<string, number[]>>();
  for (const ref of refs) {
    const channels = byLayer.get(ref.layerId) ?? new Map<string, number[]>();
    byLayer.set(ref.layerId, channels);
    // A negative index names the channel without picking a key (paste targets).
    channels.set(ref.channelId, [...(channels.get(ref.channelId) ?? []), ...(ref.index >= 0 ? [ref.index] : [])]);
  }
  const layers = project.layers.slice();
  const nextRefs: KeyRef[] = [];
  let changed = false;
  for (const [layerId, channels] of byLayer) {
    const layerIndex = layers.findIndex(l => l.id === layerId);
    let layer = layers[layerIndex];
    if (!layer || layer.locked || layer.endTime <= layer.startTime) continue;
    for (const [channelId, indices] of channels) {
      const channel = layerKeyframeTracks(layer, project.scene.totalTime).channels.find(ch => ch.id === channelId);
      const valid = channel ? [...new Set(indices)].filter(i => channel.keyable.keyframes[i]) : [];
      if (!channel || (!valid.length && indices.length)) continue;
      const result = edit(layer, channel, valid);
      if (!result) return null; // the whole gesture is refused, like a single blocked key move
      if (result.keyable !== channel.keyable) {
        layer = setChannelKeyable(layer, channel, result.keyable);
        changed = true;
      }
      for (const index of result.indices) nextRefs.push({ layerId, channelId, index });
    }
    layers[layerIndex] = layer;
  }
  return changed ? { project: { ...project, layers }, refs: nextRefs } : null;
}

/** Applies one After Effects keyframe command to the selected keys of the active scene; null when nothing changes. */
export function editKeyframes(project: AmProject, refs: readonly KeyRef[], edit: KeyBatchEdit): { project: AmProject; refs: KeyRef[] } | null {
  const total = project.scene.totalTime;
  switch (edit.kind) {
    case 'shift': {
      // Clamp the whole selection to the composition. Keys may leave the clip, as in After Effects.
      let lo = -Infinity;
      let hi = Infinity;
      for (const ref of refs) {
        const layer = project.layers.find(l => l.id === ref.layerId);
        const channel = layer && layerKeyframeTracks(layer, total).channels.find(ch => ch.id === ref.channelId);
        const key = channel?.keyable.keyframes[ref.index];
        if (!layer || !key) continue;
        const ms = keyTimeMs(layer, key.t);
        lo = Math.max(lo, -ms);
        hi = Math.min(hi, total - ms);
      }
      const delta = Math.max(lo, Math.min(hi, edit.deltaMs));
      if (!Number.isFinite(delta) || Math.abs(delta) < TIME_EPSILON_MS) return null;
      return editChannels(project, refs, (layer, channel, indices) => {
        const duration = layer.endTime - layer.startTime;
        const epsilon = TIME_EPSILON_MS / duration;
        const keys = channel.keyable.keyframes.slice();
        const moved = new Set(indices);
        for (const i of indices) {
          const t = keys[i]!.t + delta / duration;
          // Landing on a key that is not moving would merge two keys: refuse the gesture.
          if (keys.some((other, j) => !moved.has(j) && Math.abs(other.t - t) <= epsilon)) return null;
          keys[i] = { ...keys[i]!, t };
        }
        return { keyable: { ...channel.keyable, keyframes: keys }, indices };
      });
    }
    case 'delete':
      return editChannels(project, refs, (_layer, channel, indices) => {
        let keyable = channel.keyable;
        for (const i of [...indices].sort((a, b) => b - a)) keyable = deleteKeyframeFromKeyable(keyable, i);
        return { keyable, indices: [] };
      });
    case 'interpolation':
    case 'toggle-hold':
      return editChannels(project, refs, (_layer, channel, indices) => {
        const keys = channel.keyable.keyframes.slice();
        const order = timeOrder(keys);
        const setSpec = (index: number, change: (h: Halves) => void) => {
          const h = parseHalves(keys[index]!.easing);
          change(h);
          const easing = serializeHalves(h);
          if (easing !== (keys[index]!.easing ?? 'linear')) keys[index] = { ...keys[index]!, easing };
        };
        for (const i of indices) {
          const p = order.indexOf(i);
          const next = order[p + 1];
          if (edit.kind === 'toggle-hold') {
            if (next !== undefined) setSpec(next, h => { h.hold = !h.hold; });
            continue;
          }
          const [x, eased] = edit.type === 'ease' ? [EASE_INFLUENCE, true] : [0, false];
          if (edit.side !== 'in' && next !== undefined) {
            setSpec(next, h => { h.hold = false; h.x1 = x; h.y1 = eased ? 0 : x; });
          }
          if (edit.side !== 'out' && p > 0) {
            setSpec(i, h => { h.x2 = eased ? 1 - x : 1; h.y2 = 1; });
          }
        }
        const changed = keys.some((k, i) => k !== channel.keyable.keyframes[i]);
        return { keyable: changed ? { ...channel.keyable, keyframes: keys } : channel.keyable, indices };
      });
    case 'easing':
      return editChannels(project, refs, (_layer, channel, indices) => {
        const keys = channel.keyable.keyframes.slice();
        for (const i of indices) if (keys[i]!.easing !== edit.easing) keys[i] = { ...keys[i]!, easing: edit.easing };
        const changed = keys.some((k, i) => k !== channel.keyable.keyframes[i]);
        return { keyable: changed ? { ...channel.keyable, keyframes: keys } : channel.keyable, indices };
      });
    case 'paste': {
      const layer = project.layers.find(l => l.id === edit.layerId);
      if (!layer || !edit.clipboard.entries.length) return null;
      const byChannel = new Map<string, KeyClipboard['entries']>();
      for (const entry of edit.clipboard.entries) byChannel.set(entry.channelId, [...(byChannel.get(entry.channelId) ?? []), entry]);
      const refsToEdit = [...byChannel.keys()].map(channelId => ({ layerId: layer.id, channelId, index: -1 }));
      return editChannels(project, refsToEdit, (target, channel) => {
        const duration = target.endTime - target.startTime;
        const epsilon = TIME_EPSILON_MS / duration;
        const keys = channel.keyable.keyframes.slice();
        const indices: number[] = [];
        for (const entry of byChannel.get(channel.id) ?? []) {
          const ms = edit.timeMs + entry.offsetMs;
          if (ms < -TIME_EPSILON_MS || ms > total + TIME_EPSILON_MS) continue;
          const t = (ms - target.startTime) / duration;
          const key: AmKeyframe<AmPropertyValue> = { t, value: entry.value, ...(entry.easing && { easing: entry.easing }) };
          const existing = findKeyframeIndexNear(keys, t, epsilon);
          if (existing >= 0) keys[existing] = key;
          else keys.push(key);
          indices.push(existing >= 0 ? existing : keys.length - 1);
        }
        if (!indices.length) return { keyable: channel.keyable, indices };
        return { keyable: { ...channel.keyable, keyed: true, keyframes: keys }, indices };
      });
    }
  }
}

/** Ctrl+C: the selected keys with times relative to the earliest one. */
export function copyKeyframes(project: AmProject, refs: readonly KeyRef[]): KeyClipboard | null {
  const picked: { channelId: string; ms: number; value: AmPropertyValue; easing?: string }[] = [];
  for (const ref of refs) {
    const layer = project.layers.find(l => l.id === ref.layerId);
    const channel = layer && layerKeyframeTracks(layer, project.scene.totalTime).channels.find(ch => ch.id === ref.channelId);
    const key = channel?.keyable.keyframes[ref.index];
    if (layer && key) picked.push({ channelId: ref.channelId, ms: keyTimeMs(layer, key.t), value: key.value, easing: key.easing });
  }
  if (!picked.length) return null;
  const first = Math.min(...picked.map(p => p.ms));
  return { entries: picked.map(({ ms, ...rest }) => ({ ...rest, offsetMs: ms - first })) };
}
