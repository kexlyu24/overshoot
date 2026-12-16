/**
 * Pure, immutable project editing mutations for Alight Motion projects.
 * Every exported function returns a new `AmProject` (or sub-structure) without
 * mutating any input object, and produces structures that serialize cleanly via
 * `serializeProject` and round-trip through `parseProject`.
 */

import { parseAmColor, SOLID_WHITE } from '../color.js';
import { calcCameraZoom } from '../eval/camera.js';
import type {
  AmCameraProperties,
  AmEdgeDecoration,
  AmEffect,
  AmKeyable,
  AmKeyableCBKnot,
  AmKeyframe,
  AmLayer,
  AmMediaItem,
  AmPathContour,
  AmPathData,
  AmPathStroke,
  AmProject,
  AmProperty,
  AmPropertyType,
  AmPropertyValue,
  AmSceneMeta,
  AmTextData,
  AmTextureCropMode,
  AmTransform,
  SolidColor,
  Vec2,
  Vec3,
} from '../types.js';

export type NewLayerPreset = 'rect' | 'circle' | 'text' | 'nullobj' | 'camera';

export type EditableTransformProp =
  | 'location'
  | 'pivot'
  | 'rotation'
  | 'scale'
  | 'skew'
  | 'opacity';

export type EditableTransformValue<P extends EditableTransformProp = EditableTransformProp> =
  P extends 'location'
    ? Vec3
    : P extends 'pivot' | 'scale' | 'skew'
      ? Vec2
      : P extends 'rotation' | 'opacity'
        ? number
        : never;

const DEFAULT_KEYFRAME_EPSILON = 1e-3;
const MIN_LAYER_DURATION_MS = 16;
const DEFAULT_NEW_LAYER_DURATION_MS = 3000;

let lastGeneratedLayerId = 0;

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

function cloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  return structuredClone(value);
}

function staticKeyable<T>(value: T): AmKeyable<T> {
  return {
    value: cloneValue(value),
    keyframes: [],
    keyed: false,
  };
}

function normalizePropertyType(rawType: string): AmPropertyType {
  switch (rawType.trim().toLowerCase()) {
    case 'float':
    case 'double':
      return 'float';
    case 'int':
    case 'integer':
      return 'int';
    case 'bool':
    case 'boolean':
      return 'bool';
    case 'color':
      return 'color';
    case 'vec2':
      return 'vec2';
    case 'vec3':
      return 'vec3';
    case 'vec4':
      return 'vec4';
    case 'quat':
      return 'quat';
    case 'string':
    case 'uri':
      return 'string';
    case 'gradient':
      return 'gradient';
    case 'path':
      return 'path';
    default:
      return 'unknown';
  }
}

function createDefaultTransform(location: Vec3): AmTransform {
  return {
    location: staticKeyable<Vec3>(location),
    hasExplicitLocation: true,
    pivot: staticKeyable<Vec2>({ x: 0, y: 0 }),
    rotation: staticKeyable<number>(0),
    scale: staticKeyable<Vec2>({ x: 1, y: 1 }),
    skew: staticKeyable<Vec2>({ x: 0, y: 0 }),
    opacity: staticKeyable<number>(1),
    size: staticKeyable<number>(1),
    orientation: staticKeyable<number>(0),
  };
}

function createDefaultCameraProperties(): AmCameraProperties {
  return {
    type: 'perspective',
    fov: staticKeyable<number>(60),
    focusBlurEnabled: false,
    focusDistance: staticKeyable<number>(500),
    focusDepthOfField: staticKeyable<number>(100),
    focusBlurStrength: staticKeyable<number>(0.5),
    fogEnabled: false,
    fogColor: staticKeyable<SolidColor>({ ...SOLID_WHITE }),
    fogNearZ: staticKeyable<number>(0),
    fogFarZ: staticKeyable<number>(500),
  };
}

function collectLayerIds(project: AmProject, ids: Set<string>): void {
  for (const layer of project.layers) {
    if (layer.id) {
      ids.add(layer.id);
    }
    if (layer.nestedScene) {
      collectLayerIds(layer.nestedScene, ids);
    }
  }
}

function syncEffectIds(effects: readonly AmEffect[]): string[] {
  const out: string[] = [];
  for (const eff of effects) {
    if (eff.id) {
      out.push(eff.id);
    }
  }
  return out;
}

function rebuildEffectPropertiesMap(propertyList: readonly AmProperty[]): Record<string, AmProperty> {
  const map: Record<string, AmProperty> = {};
  for (const prop of propertyList) {
    if (prop.name) {
      map[prop.name] = prop;
    }
  }
  return map;
}

function getNormalizedPropertyList(effect: AmEffect): AmProperty[] {
  return effect.propertyList.length > 0
    ? effect.propertyList
    : Object.values(effect.properties);
}

function propToKeyable(prop: AmProperty): AmKeyable<AmPropertyValue> {
  const keyable: AmKeyable<AmPropertyValue> = {
    value: prop.value,
    keyframes: prop.keyframes,
    keyed: prop.keyed,
  };
  if (prop.smoothing !== undefined) {
    keyable.smoothing = prop.smoothing;
  }
  if (prop.animators !== undefined) {
    keyable.animators = prop.animators;
  }
  return keyable;
}

function applyKeyableToProp(
  prop: AmProperty,
  keyable: AmKeyable<AmPropertyValue>,
): AmProperty {
  const next: AmProperty = {
    name: prop.name,
    type: prop.type,
    rawType: prop.rawType,
    value: keyable.value,
    keyframes: keyable.keyframes,
    keyed: keyable.keyed,
  };
  if (keyable.smoothing !== undefined) {
    next.smoothing = keyable.smoothing;
  }
  if (keyable.animators !== undefined) {
    next.animators = keyable.animators;
  }
  return next;
}

function mapLayerById(
  project: AmProject,
  layerId: string,
  updater: (layer: AmLayer) => AmLayer,
): AmProject {
  const idx = project.layers.findIndex((l) => l.id === layerId);
  if (idx === -1) {
    return project;
  }
  const original = project.layers[idx]!;
  const updated = updater(original);
  if (updated === original) {
    return project;
  }
  const nextLayers = [...project.layers];
  nextLayers[idx] = updated;
  return {
    ...project,
    layers: nextLayers,
  };
}

function wouldCreateParentCycle(
  layers: readonly AmLayer[],
  layerId: string,
  candidateParentId: string,
): boolean {
  if (candidateParentId === layerId) {
    return true;
  }
  const byId = new Map<string, AmLayer>();
  for (const l of layers) {
    byId.set(l.id, l);
  }
  const visited = new Set<string>([layerId]);
  let curr: string | undefined = candidateParentId;
  while (curr && curr !== '0') {
    if (visited.has(curr)) {
      return true;
    }
    visited.add(curr);
    curr = byId.get(curr)?.parent;
  }
  return false;
}

function remapKeyableTime<T>(
  keyable: AmKeyable<T>,
  oldStart: number,
  oldDur: number,
  newStart: number,
  newDur: number,
): AmKeyable<T> {
  if (keyable.keyframes.length === 0 || oldDur === 0 || newDur === 0) {
    return keyable;
  }
  const nextKeyframes = keyable.keyframes.map((kf) => ({
    ...kf,
    t: normalizeZero((oldStart + kf.t * oldDur - newStart) / newDur),
  }));
  return {
    ...keyable,
    keyframes: nextKeyframes,
  };
}

function remapPropertyTime(
  prop: AmProperty,
  oldStart: number,
  oldDur: number,
  newStart: number,
  newDur: number,
): AmProperty {
  if (prop.keyframes.length === 0 || oldDur === 0 || newDur === 0) {
    return prop;
  }
  return {
    ...prop,
    keyframes: prop.keyframes.map((kf) => ({
      ...kf,
      t: normalizeZero((oldStart + kf.t * oldDur - newStart) / newDur),
    })),
  };
}

function remapKnotTime(
  knot: AmKeyableCBKnot,
  oldStart: number,
  oldDur: number,
  newStart: number,
  newDur: number,
): AmKeyableCBKnot {
  const next: AmKeyableCBKnot = {
    p: remapKeyableTime(knot.p, oldStart, oldDur, newStart, newDur),
  };
  if (knot.curveIn !== undefined) {
    next.curveIn = remapKeyableTime(knot.curveIn, oldStart, oldDur, newStart, newDur);
  }
  if (knot.curveOut !== undefined) {
    next.curveOut = remapKeyableTime(knot.curveOut, oldStart, oldDur, newStart, newDur);
  }
  return next;
}

function remapLayerKeyframes(
  layer: AmLayer,
  oldStart: number,
  oldEnd: number,
  newStart: number,
  newEnd: number,
): AmLayer {
  const oldDur = oldEnd - oldStart;
  const newDur = newEnd - newStart;
  if (oldDur === 0 || newDur === 0 || (oldStart === newStart && oldEnd === newEnd)) {
    return layer;
  }

  const tr = layer.transform;
  const nextTransform: AmTransform = {
    ...tr,
    location: remapKeyableTime(tr.location, oldStart, oldDur, newStart, newDur),
    pivot: remapKeyableTime(tr.pivot, oldStart, oldDur, newStart, newDur),
    rotation: remapKeyableTime(tr.rotation, oldStart, oldDur, newStart, newDur),
    scale: remapKeyableTime(tr.scale, oldStart, oldDur, newStart, newDur),
    skew: remapKeyableTime(tr.skew, oldStart, oldDur, newStart, newDur),
    opacity: remapKeyableTime(tr.opacity, oldStart, oldDur, newStart, newDur),
    size: remapKeyableTime(tr.size, oldStart, oldDur, newStart, newDur),
    orientation: remapKeyableTime(tr.orientation, oldStart, oldDur, newStart, newDur),
    ...(tr.quat !== undefined
      ? { quat: remapKeyableTime(tr.quat, oldStart, oldDur, newStart, newDur) }
      : {}),
  };

  const nextEffects: AmEffect[] = layer.effects.map((eff) => {
    const baseList = getNormalizedPropertyList(eff);
    const nextList = baseList.map((prop) =>
      remapPropertyTime(prop, oldStart, oldDur, newStart, newDur),
    );
    return {
      ...eff,
      propertyList: nextList,
      properties: rebuildEffectPropertiesMap(nextList),
    };
  });

  const nextEdgeDecorations: AmEdgeDecoration[] = layer.edgeDecorations.map((deco) => ({
    ...deco,
    size: remapKeyableTime(deco.size, oldStart, oldDur, newStart, newDur),
    color: remapKeyableTime(deco.color, oldStart, oldDur, newStart, newDur),
    alpha: remapKeyableTime(deco.alpha, oldStart, oldDur, newStart, newDur),
    offset: remapKeyableTime(deco.offset, oldStart, oldDur, newStart, newDur),
  }));

  const nextShapeProperties: Record<string, AmProperty> = {};
  for (const [key, prop] of Object.entries(layer.shapeProperties)) {
    nextShapeProperties[key] = remapPropertyTime(prop, oldStart, oldDur, newStart, newDur);
  }

  let nextStroke: AmPathStroke | undefined = layer.stroke;
  if (layer.stroke) {
    nextStroke = {
      ...layer.stroke,
      size: remapKeyableTime(layer.stroke.size, oldStart, oldDur, newStart, newDur),
      color: remapKeyableTime(layer.stroke.color, oldStart, oldDur, newStart, newDur),
    };
  }

  let nextCamera: AmCameraProperties | undefined = layer.camera;
  if (layer.camera) {
    nextCamera = {
      ...layer.camera,
      fov: remapKeyableTime(layer.camera.fov, oldStart, oldDur, newStart, newDur),
      focusDistance: remapKeyableTime(
        layer.camera.focusDistance,
        oldStart,
        oldDur,
        newStart,
        newDur,
      ),
      focusDepthOfField: remapKeyableTime(
        layer.camera.focusDepthOfField,
        oldStart,
        oldDur,
        newStart,
        newDur,
      ),
      focusBlurStrength: remapKeyableTime(
        layer.camera.focusBlurStrength,
        oldStart,
        oldDur,
        newStart,
        newDur,
      ),
      fogColor: remapKeyableTime(layer.camera.fogColor, oldStart, oldDur, newStart, newDur),
      fogNearZ: remapKeyableTime(layer.camera.fogNearZ, oldStart, oldDur, newStart, newDur),
      fogFarZ: remapKeyableTime(layer.camera.fogFarZ, oldStart, oldDur, newStart, newDur),
    };
  }

  let nextPath: AmPathData | undefined = layer.path;
  if (layer.path) {
    const nextContours: AmPathContour[] = layer.path.contours.map((contour) => ({
      ...contour,
      knots: contour.knots.map((knot) =>
        remapKnotTime(knot, oldStart, oldDur, newStart, newDur),
      ),
    }));
    nextPath = {
      ...layer.path,
      contours: nextContours,
    };
  }

  return {
    ...layer,
    transform: nextTransform,
    effects: nextEffects,
    edgeDecorations: nextEdgeDecorations,
    shapeProperties: nextShapeProperties,
    ...(layer.fillColor !== undefined
      ? {
          fillColor: remapKeyableTime(layer.fillColor, oldStart, oldDur, newStart, newDur),
        }
      : {}),
    ...(nextStroke !== undefined ? { stroke: nextStroke } : {}),
    ...(nextCamera !== undefined ? { camera: nextCamera } : {}),
    ...(nextPath !== undefined ? { path: nextPath } : {}),
    ...(layer.gain !== undefined
      ? { gain: remapKeyableTime(layer.gain, oldStart, oldDur, newStart, newDur) }
      : {}),
    ...(layer.speedMap !== undefined
      ? { speedMap: remapKeyableTime(layer.speedMap, oldStart, oldDur, newStart, newDur) }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Project Creation & ID Generation
// ---------------------------------------------------------------------------

/**
 * Create a clean, empty `AmProject` that serializes cleanly to Alight Motion XML.
 */
export function createBlankProject(opts?: {
  title?: string;
  width?: number;
  height?: number;
  fps?: number;
  totalTime?: number;
  bgcolor?: string;
}): AmProject {
  const title = opts?.title ?? 'Untitled Project';
  const width =
    opts?.width !== undefined && Number.isFinite(opts.width) && opts.width > 0
      ? Math.round(opts.width)
      : 1280;
  const height =
    opts?.height !== undefined && Number.isFinite(opts.height) && opts.height > 0
      ? Math.round(opts.height)
      : 720;
  const fps =
    opts?.fps !== undefined && Number.isFinite(opts.fps) && opts.fps > 0 ? opts.fps : 30;
  const fphs = Math.round(fps * 100);
  const totalTime =
    opts?.totalTime !== undefined && Number.isFinite(opts.totalTime) && opts.totalTime >= 0
      ? Math.round(opts.totalTime)
      : 5000;
  const bgcolor = opts?.bgcolor ?? '#ff000000';
  const bgcolorRgba = parseAmColor(bgcolor);

  return {
    scene: {
      title,
      width,
      height,
      fps,
      fphs,
      totalTime,
      bgcolor,
      bgcolorRgba,
    },
    media: [],
    bookmarks: [],
    layers: [],
  };
}

/**
 * Generate a unique Alight Motion-style numeric string layer ID guaranteed not
 * to collide with any existing layer ID across the root project and nested scenes.
 */
export function generateUniqueLayerId(project: AmProject): string {
  const existing = new Set<string>();
  collectLayerIds(project, existing);

  let candidate = Math.max(Date.now(), lastGeneratedLayerId + 1);
  while (existing.has(String(candidate))) {
    candidate += 1;
  }
  lastGeneratedLayerId = candidate;
  return String(candidate);
}

// ---------------------------------------------------------------------------
// Layer CRUD & Ordering
// ---------------------------------------------------------------------------

/**
 * Add a new preset layer on top of the scene stack (`layers[layers.length - 1]`).
 */
export function addLayer(
  project: AmProject,
  preset: NewLayerPreset,
  timeMs: number,
): { project: AmProject; layerId: string } {
  const layerId = generateUniqueLayerId(project);
  const { width, height, totalTime } = project.scene;

  let startTime: number;
  let endTime: number;
  if (totalTime < DEFAULT_NEW_LAYER_DURATION_MS) {
    startTime = 0;
    endTime = Math.max(totalTime, DEFAULT_NEW_LAYER_DURATION_MS);
  } else {
    const safeTime = Number.isFinite(timeMs) ? Math.round(timeMs) : 0;
    const clampedTime = Math.max(0, Math.min(safeTime, totalTime));
    startTime = clampedTime;
    endTime = Math.min(
      clampedTime + DEFAULT_NEW_LAYER_DURATION_MS,
      Math.max(totalTime, clampedTime + DEFAULT_NEW_LAYER_DURATION_MS),
    );
  }

  const centerX = width / 2;
  const centerY = height / 2;
  let layer: AmLayer;

  switch (preset) {
    case 'rect':
      layer = {
        tag: 'shape',
        id: layerId,
        label: 'Rectangle',
        startTime,
        endTime,
        fillType: 'color',
        fillColor: staticKeyable(parseAmColor('#ff14d8a3')),
        shapeType: '.rect',
        shapeProperties: {
          size: {
            name: 'size',
            type: 'vec2',
            rawType: 'vec2',
            value: { x: 200, y: 200 },
            keyframes: [],
            keyed: false,
          },
        },
        transform: createDefaultTransform({ x: centerX, y: centerY, z: 0 }),
        effects: [],
        effectIds: [],
        edgeDecorations: [],
      };
      break;

    case 'circle':
      layer = {
        tag: 'shape',
        id: layerId,
        label: 'Circle',
        startTime,
        endTime,
        fillType: 'color',
        fillColor: staticKeyable(parseAmColor('#ff38bdf8')),
        shapeType: '.circle',
        shapeProperties: {
          size: {
            name: 'size',
            type: 'vec2',
            rawType: 'vec2',
            value: { x: 180, y: 180 },
            keyframes: [],
            keyed: false,
          },
        },
        transform: createDefaultTransform({ x: centerX, y: centerY, z: 0 }),
        effects: [],
        effectIds: [],
        edgeDecorations: [],
      };
      break;

    case 'text':
      layer = {
        tag: 'text',
        id: layerId,
        label: 'Text',
        startTime,
        endTime,
        fillType: 'color',
        fillColor: staticKeyable(parseAmColor('#ffffffff')),
        text: {
          content: 'New Text',
          fontSize: 24,
          font: 'googlefonts?name=Montserrat&weight=700',
          wrapWidth: Math.round(width * 0.8),
          align: 'center',
        },
        shapeProperties: {},
        transform: createDefaultTransform({ x: centerX, y: centerY, z: 0 }),
        effects: [],
        effectIds: [],
        edgeDecorations: [],
      };
      break;

    case 'nullobj':
      layer = {
        tag: 'nullobj',
        id: layerId,
        label: 'Null',
        startTime,
        endTime,
        shapeProperties: {},
        transform: createDefaultTransform({ x: centerX, y: centerY, z: 0 }),
        effects: [],
        effectIds: [],
        edgeDecorations: [],
      };
      break;

    case 'camera':
      layer = {
        tag: 'camera',
        id: layerId,
        label: 'Camera',
        startTime,
        endTime,
        shapeProperties: {},
        transform: createDefaultTransform({
          x: centerX,
          y: centerY,
          z: -calcCameraZoom(project.scene, 60),
        }),
        camera: createDefaultCameraProperties(),
        effects: [],
        effectIds: [],
        edgeDecorations: [],
      };
      break;
  }

  return {
    project: {
      ...project,
      layers: [...project.layers, layer],
    },
    layerId,
  };
}

/**
 * Deep-clone a layer with a fresh unique ID and `" Copy"` label suffix,
 * inserted directly above the original in XML z-order (`index + 1`).
 */
export function duplicateLayer(
  project: AmProject,
  layerId: string,
): { project: AmProject; layerId: string } | null {
  const idx = project.layers.findIndex((l) => l.id === layerId);
  if (idx === -1) {
    return null;
  }
  const original = project.layers[idx]!;
  const newId = generateUniqueLayerId(project);
  const cloned = structuredClone(original);
  cloned.id = newId;
  const baseLabel = original.label && original.label.length > 0 ? original.label : original.tag;
  cloned.label = `${baseLabel} Copy`;

  const nextLayers = [
    ...project.layers.slice(0, idx + 1),
    cloned,
    ...project.layers.slice(idx + 1),
  ];

  return {
    project: {
      ...project,
      layers: nextLayers,
    },
    layerId: newId,
  };
}

/**
 * Remove a layer by ID and clear `parent` references on any layers that pointed to it.
 */
export function deleteLayer(project: AmProject, layerId: string): AmProject {
  const exists = project.layers.some((l) => l.id === layerId);
  if (!exists) {
    return project;
  }
  const nextLayers: AmLayer[] = [];
  for (const layer of project.layers) {
    if (layer.id === layerId) {
      continue;
    }
    if (layer.parent === layerId) {
      const { parent: _cleared, ...rest } = layer;
      nextLayers.push(rest);
    } else {
      nextLayers.push(layer);
    }
  }
  return {
    ...project,
    layers: nextLayers,
  };
}

/**
 * Reorder a layer in Alight Motion XML bottom-to-top stack order:
 * index `length - 1` is top/front-most, index `0` is bottom/back-most.
 * `'up'` moves toward top (`index + 1`), `'down'` moves toward bottom (`index - 1`).
 */
export function reorderLayer(
  project: AmProject,
  layerId: string,
  direction: 'up' | 'down' | 'top' | 'bottom' | number,
): AmProject {
  const idx = project.layers.findIndex((l) => l.id === layerId);
  if (idx === -1 || project.layers.length <= 1) {
    return project;
  }

  const maxIdx = project.layers.length - 1;
  let targetIdx: number;
  if (direction === 'up') {
    targetIdx = Math.min(maxIdx, idx + 1);
  } else if (direction === 'down') {
    targetIdx = Math.max(0, idx - 1);
  } else if (direction === 'top') {
    targetIdx = maxIdx;
  } else if (direction === 'bottom') {
    targetIdx = 0;
  } else {
    targetIdx = Number.isFinite(direction)
      ? Math.max(0, Math.min(maxIdx, Math.trunc(direction)))
      : idx;
  }

  if (targetIdx === idx) {
    return project;
  }

  const nextLayers = [...project.layers];
  const [moved] = nextLayers.splice(idx, 1);
  if (!moved) {
    return project;
  }
  nextLayers.splice(targetIdx, 0, moved);
  return {
    ...project,
    layers: nextLayers,
  };
}

/**
 * Update metadata attributes on a layer (`label`, `hidden`, `locked`, `blending`,
 * `clippingMask`, `parent`, `fillType`, `mediaFillMode`).
 */
export function updateLayerMeta(
  project: AmProject,
  layerId: string,
  patch: Partial<
    Pick<
      AmLayer,
      | 'label'
      | 'hidden'
      | 'locked'
      | 'blending'
      | 'clippingMask'
      | 'parent'
      | 'fillType'
      | 'mediaFillMode'
    >
  >,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    const next: AmLayer = { ...layer };

    if ('label' in patch) {
      if (patch.label === undefined) delete next.label;
      else next.label = patch.label;
    }
    if ('hidden' in patch) {
      if (patch.hidden === undefined) delete next.hidden;
      else next.hidden = patch.hidden;
    }
    if ('locked' in patch) {
      if (patch.locked === undefined) delete next.locked;
      else next.locked = patch.locked;
    }
    if ('blending' in patch) {
      if (patch.blending === undefined) delete next.blending;
      else next.blending = patch.blending;
    }
    if ('clippingMask' in patch) {
      if (patch.clippingMask === undefined) delete next.clippingMask;
      else next.clippingMask = patch.clippingMask;
    }
    if ('fillType' in patch) {
      if (patch.fillType === undefined) delete next.fillType;
      else next.fillType = patch.fillType;
    }
    if ('mediaFillMode' in patch) {
      if (patch.mediaFillMode === undefined) delete next.mediaFillMode;
      else next.mediaFillMode = patch.mediaFillMode;
    }
    if ('parent' in patch) {
      if (patch.parent === undefined || patch.parent === '' || patch.parent === '0') {
        delete next.parent;
      } else if (!wouldCreateParentCycle(project.layers, layerId, patch.parent)) {
        next.parent = patch.parent;
      }
    }

    return next;
  });
}

/**
 * Update text properties (`content`, `fontSize`, `font`, `wrapWidth`, `align`) on a text layer.
 */
export function updateLayerText(
  project: AmProject,
  layerId: string,
  patch: Partial<AmTextData>,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    if (!layer.text && layer.tag !== 'text') {
      return layer;
    }
    const base: AmTextData = layer.text ?? {
      content: '',
      fontSize: 24,
      font: '',
      wrapWidth: Math.round(project.scene.width * 0.8),
      align: 'left',
    };
    const nextText: AmTextData = { ...base };
    if (patch.content !== undefined) nextText.content = patch.content;
    if (patch.fontSize !== undefined) nextText.fontSize = patch.fontSize;
    if (patch.font !== undefined) nextText.font = patch.font;
    if (patch.wrapWidth !== undefined) nextText.wrapWidth = patch.wrapWidth;
    if (patch.align !== undefined) nextText.align = patch.align;

    return {
      ...layer,
      text: nextText,
    };
  });
}

/**
 * Update a layer's `[startTime, endTime]` range (enforcing `endTime >= startTime + 16`).
 * When `preserveKeyframesInSceneTime` is true, remaps all keyframe fractional times `t`
 * via `t_new = (oldStart + t_old * oldDur - newStart) / newDur` so keyframes remain
 * anchored to the exact same scene millisecond.
 */
export function updateLayerTiming(
  project: AmProject,
  layerId: string,
  startTime: number,
  endTime: number,
  preserveKeyframesInSceneTime = false,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    const nextStart = normalizeZero(startTime);
    const nextEnd = normalizeZero(Math.max(nextStart + MIN_LAYER_DURATION_MS, endTime));

    let updated: AmLayer = {
      ...layer,
      startTime: nextStart,
      endTime: nextEnd,
    };

    if (preserveKeyframesInSceneTime) {
      updated = remapLayerKeyframes(updated, layer.startTime, layer.endTime, nextStart, nextEnd);
    }

    return updated;
  });
}

/**
 * Split a layer at `splitTimeMs` (requiring `startTime + 16 < splitTimeMs < endTime - 16`).
 * Produces a left clip `[startTime, splitTimeMs]` and a right clip `[splitTimeMs, endTime]`
 * inserted directly above it, remapping all keyframes across transform, fillColor, effects,
 * edgeDecorations, stroke, shapeProperties, camera, gain, speedMap, and path contours so
 * every animated property evaluates identically before and after the split.
 */
export function splitLayerAtTime(
  project: AmProject,
  layerId: string,
  splitTimeMs: number,
): { project: AmProject; secondLayerId: string } | null {
  const idx = project.layers.findIndex((l) => l.id === layerId);
  if (idx === -1) {
    return null;
  }

  const original = project.layers[idx]!;
  if (
    !Number.isFinite(splitTimeMs) ||
    !(
      original.startTime + MIN_LAYER_DURATION_MS < splitTimeMs &&
      splitTimeMs < original.endTime - MIN_LAYER_DURATION_MS
    )
  ) {
    return null;
  }

  const splitT = normalizeZero(splitTimeMs);
  const secondLayerId = generateUniqueLayerId(project);

  const leftBase: AmLayer = {
    ...original,
    startTime: original.startTime,
    endTime: splitT,
  };
  const leftClip = remapLayerKeyframes(
    leftBase,
    original.startTime,
    original.endTime,
    original.startTime,
    splitT,
  );

  const rightClone = structuredClone(original);
  rightClone.id = secondLayerId;
  rightClone.startTime = splitT;
  rightClone.endTime = original.endTime;
  if (original.inTime !== undefined) {
    rightClone.inTime =
      original.inTime + (splitT - original.startTime) * (original.speed ?? 1);
  }
  const rightClip = remapLayerKeyframes(
    rightClone,
    original.startTime,
    original.endTime,
    splitT,
    original.endTime,
  );

  const nextLayers = [
    ...project.layers.slice(0, idx),
    leftClip,
    rightClip,
    ...project.layers.slice(idx + 1),
  ];

  return {
    project: {
      ...project,
      layers: nextLayers,
    },
    secondLayerId,
  };
}

// ---------------------------------------------------------------------------
// Keyframe & Property Helpers
// ---------------------------------------------------------------------------

/**
 * Find the index of the keyframe closest to `t` within `epsilon` (default `1e-3`),
 * or `-1` if no keyframe is within `epsilon`.
 */
export function findKeyframeIndexNear<T>(
  keyframes: readonly AmKeyframe<T>[],
  t: number,
  epsilon = DEFAULT_KEYFRAME_EPSILON,
): number {
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < keyframes.length; i++) {
    const kf = keyframes[i]!;
    const dist = Math.abs(kf.t - t);
    if (dist <= epsilon && dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Set a keyable's value at fractional time `t`:
 * - If `!keyable.keyed`, updates static `value`.
 * - If `keyable.keyed`, updates the matching keyframe near `t` (preserving its `t` and `easing`)
 *   or inserts a new keyframe sorted ascending by `t`.
 */
export function setKeyableValueAtTime<T>(
  keyable: AmKeyable<T>,
  t: number,
  value: T,
  epsilon = DEFAULT_KEYFRAME_EPSILON,
): AmKeyable<T> {
  const clonedVal = cloneValue(value);

  if (!keyable.keyed) {
    return {
      ...keyable,
      value: clonedVal,
    };
  }

  const existingIdx = findKeyframeIndexNear(keyable.keyframes, t, epsilon);
  if (existingIdx !== -1) {
    const nextKeyframes = keyable.keyframes.map((kf, i) => {
      if (i !== existingIdx) return kf;
      const { rawValue: _staleRaw, ...rest } = kf;
      return {
        ...rest,
        value: clonedVal,
      };
    });
    return {
      ...keyable,
      keyed: true,
      value: nextKeyframes[0]!.value,
      keyframes: nextKeyframes,
    };
  }

  const nextKeyframes = [
    ...keyable.keyframes,
    { t: normalizeZero(t), value: clonedVal },
  ].sort((a, b) => a.t - b.t);

  return {
    ...keyable,
    keyed: true,
    value: nextKeyframes[0]!.value,
    keyframes: nextKeyframes,
  };
}

/**
 * Toggle a keyframe on `keyable` at fractional time `t`:
 * - If not keyed: enables `keyed = true` and adds a keyframe at `t` with `evaluatedValue`.
 * - If keyed and a keyframe near `t` exists: removes it; if 0 keyframes remain, sets
 *   `keyed = false` and stores `value = evaluatedValue`.
 * - If keyed and no keyframe near `t` exists: inserts a new keyframe at `t` sorted by `t`.
 */
export function toggleKeyableKeyframeAtTime<T>(
  keyable: AmKeyable<T>,
  t: number,
  evaluatedValue: T,
  epsilon = DEFAULT_KEYFRAME_EPSILON,
): AmKeyable<T> {
  const clonedVal = cloneValue(evaluatedValue);

  if (!keyable.keyed) {
    return {
      ...keyable,
      keyed: true,
      value: clonedVal,
      keyframes: [{ t: normalizeZero(t), value: clonedVal }],
    };
  }

  const existingIdx = findKeyframeIndexNear(keyable.keyframes, t, epsilon);
  if (existingIdx !== -1) {
    const nextKeyframes = keyable.keyframes.filter((_, i) => i !== existingIdx);
    if (nextKeyframes.length === 0) {
      return {
        ...keyable,
        keyed: false,
        value: clonedVal,
        keyframes: [],
      };
    }
    return {
      ...keyable,
      keyed: true,
      value: nextKeyframes[0]!.value,
      keyframes: nextKeyframes,
    };
  }

  const nextKeyframes = [
    ...keyable.keyframes,
    { t: normalizeZero(t), value: clonedVal },
  ].sort((a, b) => a.t - b.t);

  return {
    ...keyable,
    keyed: true,
    value: nextKeyframes[0]!.value,
    keyframes: nextKeyframes,
  };
}

/**
 * Set or clear (`undefined` / empty string) the easing string on keyframe `kfIndex`.
 */
export function setKeyframeEasing<T>(
  keyable: AmKeyable<T>,
  kfIndex: number,
  easing: string | undefined,
): AmKeyable<T> {
  if (kfIndex < 0 || kfIndex >= keyable.keyframes.length) {
    return keyable;
  }
  const nextKeyframes = keyable.keyframes.map((kf, i) => {
    if (i !== kfIndex) return kf;
    if (easing === undefined || easing.length === 0) {
      const { easing: _cleared, ...rest } = kf;
      return rest;
    }
    return {
      ...kf,
      easing,
    };
  });
  return {
    ...keyable,
    keyframes: nextKeyframes,
  };
}

/**
 * Delete keyframe at `kfIndex`. If no keyframes remain, reverts `keyed` to `false`
 * and retains the removed keyframe's value as the static `value`.
 */
export function deleteKeyframeFromKeyable<T>(
  keyable: AmKeyable<T>,
  kfIndex: number,
): AmKeyable<T> {
  if (kfIndex < 0 || kfIndex >= keyable.keyframes.length) {
    return keyable;
  }
  const removed = keyable.keyframes[kfIndex]!;
  const nextKeyframes = keyable.keyframes.filter((_, i) => i !== kfIndex);
  if (nextKeyframes.length === 0) {
    return {
      ...keyable,
      keyed: false,
      value: cloneValue(removed.value),
      keyframes: [],
    };
  }
  return {
    ...keyable,
    keyed: true,
    value: nextKeyframes[0]!.value,
    keyframes: nextKeyframes,
  };
}

// ---------------------------------------------------------------------------
// Transform & Fill Mutations
// ---------------------------------------------------------------------------

function mapTransformProp(
  project: AmProject,
  layerId: string,
  prop: EditableTransformProp,
  updater: (current: AmKeyable<Vec3 | Vec2 | number>) => AmKeyable<Vec3 | Vec2 | number>,
  markExplicitLocation = false,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    const current = layer.transform[prop] as AmKeyable<Vec3 | Vec2 | number>;
    const updated = updater(current);
    if (updated === current && !(markExplicitLocation && prop === 'location' && !layer.transform.hasExplicitLocation)) {
      return layer;
    }
    const nextTransform: AmTransform = {
      ...layer.transform,
      [prop]: updated,
      ...(markExplicitLocation && prop === 'location' ? { hasExplicitLocation: true } : {}),
    };
    return {
      ...layer,
      transform: nextTransform,
    };
  });
}

export function updateTransformPropertyAtTime<P extends EditableTransformProp>(
  project: AmProject,
  layerId: string,
  prop: P,
  t: number,
  value: EditableTransformValue<P>,
): AmProject {
  return mapTransformProp(
    project,
    layerId,
    prop,
    (current) => setKeyableValueAtTime(current, t, value),
    true,
  );
}

export function toggleTransformKeyframeAtTime<P extends EditableTransformProp>(
  project: AmProject,
  layerId: string,
  prop: P,
  t: number,
  evaluatedValue: EditableTransformValue<P>,
): AmProject {
  return mapTransformProp(
    project,
    layerId,
    prop,
    (current) => toggleKeyableKeyframeAtTime(current, t, evaluatedValue),
    true,
  );
}

export function updateTransformEasing(
  project: AmProject,
  layerId: string,
  prop: EditableTransformProp,
  kfIndex: number,
  easing: string | undefined,
): AmProject {
  return mapTransformProp(project, layerId, prop, (current) =>
    setKeyframeEasing(current, kfIndex, easing),
  );
}

export function deleteTransformKeyframe(
  project: AmProject,
  layerId: string,
  prop: EditableTransformProp,
  kfIndex: number,
): AmProject {
  return mapTransformProp(project, layerId, prop, (current) =>
    deleteKeyframeFromKeyable(current, kfIndex),
  );
}

export function updateFillColorAtTime(
  project: AmProject,
  layerId: string,
  t: number,
  color: SolidColor,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    const base = layer.fillColor ?? staticKeyable<SolidColor>({ ...SOLID_WHITE });
    const nextFillColor = setKeyableValueAtTime(base, t, color);
    return {
      ...layer,
      fillColor: nextFillColor,
    };
  });
}

export function toggleFillColorKeyframeAtTime(
  project: AmProject,
  layerId: string,
  t: number,
  evaluatedColor: SolidColor,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    const base = layer.fillColor ?? staticKeyable<SolidColor>(evaluatedColor);
    const nextFillColor = toggleKeyableKeyframeAtTime(base, t, evaluatedColor);
    return {
      ...layer,
      fillColor: nextFillColor,
    };
  });
}

// ---------------------------------------------------------------------------
// Effect Stack Mutations
// ---------------------------------------------------------------------------

/**
 * Append a new effect to a layer, keeping both `effects` and `effectIds` synchronized.
 */
export function addEffectToLayer(
  project: AmProject,
  layerId: string,
  effectId: string,
  defaultProps?: AmProperty[],
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    const propertyList = defaultProps ? defaultProps.map((p) => structuredClone(p)) : [];
    const newEffect: AmEffect = {
      id: effectId,
      properties: rebuildEffectPropertiesMap(propertyList),
      propertyList,
    };
    const nextEffects = [...layer.effects, newEffect];
    return {
      ...layer,
      effects: nextEffects,
      effectIds: syncEffectIds(nextEffects),
    };
  });
}

/**
 * Remove an effect by index from a layer, keeping `effects` and `effectIds` synchronized.
 */
export function removeEffectFromLayer(
  project: AmProject,
  layerId: string,
  effectIndex: number,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    if (effectIndex < 0 || effectIndex >= layer.effects.length) {
      return layer;
    }
    const nextEffects = layer.effects.filter((_, i) => i !== effectIndex);
    return {
      ...layer,
      effects: nextEffects,
      effectIds: syncEffectIds(nextEffects),
    };
  });
}

/**
 * Toggle the `hidden` flag on an effect at `effectIndex`.
 */
export function toggleEffectHidden(
  project: AmProject,
  layerId: string,
  effectIndex: number,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    if (effectIndex < 0 || effectIndex >= layer.effects.length) {
      return layer;
    }
    const nextEffects = layer.effects.map((eff, i) =>
      i === effectIndex ? { ...eff, hidden: !eff.hidden } : eff,
    );
    return {
      ...layer,
      effects: nextEffects,
    };
  });
}

/**
 * Reorder an effect within a layer's effect stack, keeping `effectIds` synchronized.
 */
export function reorderEffectOnLayer(
  project: AmProject,
  layerId: string,
  fromIndex: number,
  toIndex: number,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    if (
      layer.effects.length <= 1 ||
      fromIndex < 0 ||
      fromIndex >= layer.effects.length ||
      !Number.isFinite(toIndex)
    ) {
      return layer;
    }
    const clampedTo = Math.max(0, Math.min(layer.effects.length - 1, Math.trunc(toIndex)));
    if (clampedTo === fromIndex) {
      return layer;
    }
    const nextEffects = [...layer.effects];
    const [moved] = nextEffects.splice(fromIndex, 1);
    if (!moved) {
      return layer;
    }
    nextEffects.splice(clampedTo, 0, moved);
    return {
      ...layer,
      effects: nextEffects,
      effectIds: syncEffectIds(nextEffects),
    };
  });
}

function mapEffectAtIndex(
  project: AmProject,
  layerId: string,
  effectIndex: number,
  updater: (effect: AmEffect) => AmEffect,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    if (effectIndex < 0 || effectIndex >= layer.effects.length) {
      return layer;
    }
    const original = layer.effects[effectIndex]!;
    const updated = updater(original);
    if (updated === original) {
      return layer;
    }
    const nextEffects = [...layer.effects];
    nextEffects[effectIndex] = updated;
    return {
      ...layer,
      effects: nextEffects,
    };
  });
}

/**
 * Update an effect property's value at fractional time `t`.
 * Creates the property entry on the effect if it was not yet explicitly stored in XML.
 */
export function updateEffectPropertyAtTime(
  project: AmProject,
  layerId: string,
  effectIndex: number,
  propName: string,
  rawType: string,
  t: number,
  value: AmPropertyValue,
): AmProject {
  return mapEffectAtIndex(project, layerId, effectIndex, (effect) => {
    const baseList = getNormalizedPropertyList(effect);
    const existingIdx = baseList.findIndex((p) => p.name === propName);

    let nextList: AmProperty[];
    if (existingIdx === -1) {
      const created: AmProperty = {
        name: propName,
        type: normalizePropertyType(rawType),
        rawType,
        value: cloneValue(value),
        keyframes: [],
        keyed: false,
      };
      nextList = [...baseList, created];
    } else {
      const existing = baseList[existingIdx]!;
      const nextKeyable = setKeyableValueAtTime(propToKeyable(existing), t, value);
      const updatedProp = applyKeyableToProp(
        {
          ...existing,
          rawType: existing.rawType || rawType,
        },
        nextKeyable,
      );
      nextList = baseList.map((p, i) => (i === existingIdx ? updatedProp : p));
    }

    return {
      ...effect,
      propertyList: nextList,
      properties: rebuildEffectPropertiesMap(nextList),
    };
  });
}

/**
 * Toggle a keyframe on an effect property at fractional time `t`.
 * Creates the property entry on the effect if it was not yet explicitly stored in XML.
 */
export function toggleEffectPropertyKeyframeAtTime(
  project: AmProject,
  layerId: string,
  effectIndex: number,
  propName: string,
  rawType: string,
  t: number,
  evaluatedValue: AmPropertyValue,
): AmProject {
  return mapEffectAtIndex(project, layerId, effectIndex, (effect) => {
    const baseList = getNormalizedPropertyList(effect);
    const existingIdx = baseList.findIndex((p) => p.name === propName);

    let nextList: AmProperty[];
    if (existingIdx === -1) {
      const baseProp: AmProperty = {
        name: propName,
        type: normalizePropertyType(rawType),
        rawType,
        value: cloneValue(evaluatedValue),
        keyframes: [],
        keyed: false,
      };
      const toggled = toggleKeyableKeyframeAtTime(
        propToKeyable(baseProp),
        t,
        evaluatedValue,
      );
      nextList = [...baseList, applyKeyableToProp(baseProp, toggled)];
    } else {
      const existing = baseList[existingIdx]!;
      const toggled = toggleKeyableKeyframeAtTime(
        propToKeyable(existing),
        t,
        evaluatedValue,
      );
      const updatedProp = applyKeyableToProp(
        {
          ...existing,
          rawType: existing.rawType || rawType,
        },
        toggled,
      );
      nextList = baseList.map((p, i) => (i === existingIdx ? updatedProp : p));
    }

    return {
      ...effect,
      propertyList: nextList,
      properties: rebuildEffectPropertiesMap(nextList),
    };
  });
}

/**
 * Update or clear the easing string on an effect property's keyframe.
 */
export function updateEffectPropertyEasing(
  project: AmProject,
  layerId: string,
  effectIndex: number,
  propName: string,
  kfIndex: number,
  easing: string | undefined,
): AmProject {
  return mapEffectAtIndex(project, layerId, effectIndex, (effect) => {
    const baseList = getNormalizedPropertyList(effect);
    const existingIdx = baseList.findIndex((p) => p.name === propName);
    if (existingIdx === -1) {
      return effect;
    }
    const existing = baseList[existingIdx]!;
    const currentKeyable = propToKeyable(existing);
    const nextKeyable = setKeyframeEasing(currentKeyable, kfIndex, easing);
    if (nextKeyable === currentKeyable) {
      return effect;
    }
    const updatedProp = applyKeyableToProp(existing, nextKeyable);
    const nextList = baseList.map((p, i) => (i === existingIdx ? updatedProp : p));
    return {
      ...effect,
      propertyList: nextList,
      properties: rebuildEffectPropertiesMap(nextList),
    };
  });
}

/**
 * Delete a keyframe from an effect property by keyframe index.
 */
export function deleteEffectPropertyKeyframe(
  project: AmProject,
  layerId: string,
  effectIndex: number,
  propName: string,
  kfIndex: number,
): AmProject {
  return mapEffectAtIndex(project, layerId, effectIndex, (effect) => {
    const baseList = getNormalizedPropertyList(effect);
    const existingIdx = baseList.findIndex((p) => p.name === propName);
    if (existingIdx === -1) {
      return effect;
    }
    const existing = baseList[existingIdx]!;
    const currentKeyable = propToKeyable(existing);
    const nextKeyable = deleteKeyframeFromKeyable(currentKeyable, kfIndex);
    if (nextKeyable === currentKeyable) {
      return effect;
    }
    const updatedProp = applyKeyableToProp(existing, nextKeyable);
    const nextList = baseList.map((p, i) => (i === existingIdx ? updatedProp : p));
    return {
      ...effect,
      propertyList: nextList,
      properties: rebuildEffectPropertiesMap(nextList),
    };
  });
}

// ---------------------------------------------------------------------------
// Scene Settings & Bookmarks
// ---------------------------------------------------------------------------

/**
 * Patch scene metadata, automatically keeping `fphs = Math.round(fps * 100)`
 * and `bgcolorRgba = parseAmColor(bgcolor)` synchronized.
 */
export function updateSceneSettings(
  project: AmProject,
  patch: Partial<Pick<AmSceneMeta, 'title' | 'width' | 'height' | 'fps' | 'totalTime' | 'bgcolor'>>,
): AmProject {
  const nextScene: AmSceneMeta = { ...project.scene };

  if (patch.title !== undefined) {
    nextScene.title = patch.title;
  }
  let dimensionsChanged = false;
  if (patch.width !== undefined && Number.isFinite(patch.width) && patch.width > 0) {
    nextScene.width = Math.round(patch.width);
    dimensionsChanged = true;
  }
  if (patch.height !== undefined && Number.isFinite(patch.height) && patch.height > 0) {
    nextScene.height = Math.round(patch.height);
    dimensionsChanged = true;
  }
  if (dimensionsChanged) {
    if (nextScene.exportWidth !== undefined) {
      nextScene.exportWidth = nextScene.width;
    }
    if (nextScene.exportHeight !== undefined) {
      nextScene.exportHeight = nextScene.height;
    }
  }
  if (patch.fps !== undefined && Number.isFinite(patch.fps) && patch.fps > 0) {
    nextScene.fps = patch.fps;
    nextScene.fphs = Math.round(patch.fps * 100);
  }
  if (patch.totalTime !== undefined && Number.isFinite(patch.totalTime) && patch.totalTime >= 0) {
    nextScene.totalTime = Math.round(patch.totalTime);
  }
  if (patch.bgcolor !== undefined) {
    nextScene.bgcolor = patch.bgcolor;
    nextScene.bgcolorRgba = parseAmColor(patch.bgcolor, nextScene.bgcolorRgba);
  }

  return {
    ...project,
    scene: nextScene,
  };
}

/**
 * Toggle a timeline bookmark at `timeMs`. If an existing bookmark is within
 * `toleranceMs` (default `80`), removes the closest matching bookmark; otherwise
 * inserts `timeMs`. Always keeps `bookmarks` sorted ascending.
 */
export function toggleBookmark(
  project: AmProject,
  timeMs: number,
  toleranceMs = 80,
): AmProject {
  const safeTime = Number.isFinite(timeMs) ? Math.max(0, Math.round(timeMs)) : 0;
  const tol = Math.max(0, toleranceMs);

  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < project.bookmarks.length; i++) {
    const bm = project.bookmarks[i]!;
    const dist = Math.abs(bm - safeTime);
    if (dist <= tol && dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }

  const nextBookmarks =
    bestIdx !== -1
      ? project.bookmarks.filter((_, i) => i !== bestIdx).sort((a, b) => a - b)
      : [...project.bookmarks, safeTime].sort((a, b) => a - b);

  return {
    ...project,
    bookmarks: nextBookmarks,
  };
}

// ---------------------------------------------------------------------------
// Pro Mutations: Effect Clipboard, Media Layers, Grouping & Nested Navigation
// ---------------------------------------------------------------------------

export interface AddMediaLayerOptions {
  kind: 'image' | 'video' | 'audio';
  uri: string;
  fileName: string;
  width?: number;
  height?: number;
  durationMs?: number;
  startTimeMs?: number;
  mimeType?: string;
}

/** Update the source length on relink while retaining intentional timeline trims. */
export function relinkAudioDuration(project: AmProject, uri: string, durationMs: number, fileName: string): AmProject {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return project;
  const duration = Math.round(durationMs);
  const previous = project.media.find(item => item.uri === uri);
  let changed = false;
  let totalTime = project.scene.totalTime;
  const layers = project.layers.map(layer => {
    if (layer.nestedScene) {
      const nestedScene = relinkAudioDuration(layer.nestedScene, uri, duration, fileName);
      if (nestedScene !== layer.nestedScene) {
        changed = true;
        return { ...layer, nestedScene };
      }
    }
    if (layer.tag !== 'audio' || layer.src !== uri || layer.loop || layer.speedMap) return layer;
    const speed = Math.max(0.01, layer.speed ?? 1);
    const sourceStart = Math.max(0, Math.min(layer.inTime ?? 0, duration - 1));
    const timelineSpan = layer.endTime - layer.startTime;
    const previousOut = layer.outTime ?? previous?.duration ?? (sourceStart + timelineSpan * speed);
    // Older editor imports stored a three-second placeholder without media duration.
    const legacyPlaceholder = uri.startsWith('local://') && previous?.duration === undefined
      && previousOut === DEFAULT_NEW_LAYER_DURATION_MS && sourceStart === 0;
    // Imported Alight Motion XML can store media duration in microseconds.
    const atPreviousEnd = previous?.duration !== undefined && (previousOut === previous.duration
      || Math.abs(previousOut - previous.duration / 1000) <= 1);
    const followsSourceEnd = legacyPlaceholder || layer.outTime === undefined || atPreviousEnd;
    const outTime = followsSourceEnd ? duration : Math.min(duration, previousOut);
    const availableSpan = Math.max(MIN_LAYER_DURATION_MS, Math.round((outTime - sourceStart) / speed));
    const timingTolerance = Math.max(1, 1000 / (project.scene.fps || 60));
    const followsTimeline = Math.abs(timelineSpan - (previousOut - (layer.inTime ?? 0)) / speed) <= timingTolerance;
    const endTime = layer.startTime + (followsTimeline ? availableSpan : Math.min(timelineSpan, availableSpan));
    if (layer.endTime === endTime && layer.outTime === outTime && sourceStart === (layer.inTime ?? 0)) return layer;
    changed = true;
    totalTime = Math.max(totalTime, endTime);
    const next = { ...layer, endTime, inTime: sourceStart, outTime };
    return remapLayerKeyframes(next, layer.startTime, layer.endTime, layer.startTime, endTime);
  });
  const media = project.media.map(item => {
    if (item.uri !== uri || (item.duration === duration && item.filename === fileName)) return item;
    changed = true;
    return { ...item, duration, filename: fileName };
  });
  return changed ? { ...project, layers, media, scene: { ...project.scene, totalTime } } : project;
}

export interface SceneBreadcrumb {
  layerId: string | null;
  label: string;
}

/** Adds every media URI the layers use (fills, sources, URI properties), nested scenes included. */
export function collectReferencedMediaUris(layers: readonly AmLayer[], uris: Set<string>): void {
  for (const layer of layers) {
    if (layer.fillImage) {
      uris.add(layer.fillImage);
    }
    if (layer.fillVideo) {
      uris.add(layer.fillVideo);
    }
    if (layer.src) {
      uris.add(layer.src);
    }
    for (const prop of Object.values(layer.shapeProperties)) {
      if (prop.rawType.trim().toLowerCase() === 'uri' && typeof prop.value === 'string' && prop.value) {
        uris.add(prop.value);
      }
    }
    for (const eff of layer.effects) {
      const props = getNormalizedPropertyList(eff);
      for (const prop of props) {
        if (prop.rawType.trim().toLowerCase() === 'uri' && typeof prop.value === 'string' && prop.value) {
          uris.add(prop.value);
        }
      }
    }
    if (layer.nestedScene) {
      for (const item of layer.nestedScene.media) {
        if (item.uri) {
          uris.add(item.uri);
        }
      }
      collectReferencedMediaUris(layer.nestedScene.layers, uris);
    }
  }
}

/** URI a layer draws as its media fill (the one `mediaFillMode` crops), matching the renderer. */
export function mediaFillUri(layer: AmLayer): string | undefined {
  const uri = layer.fillVideo ?? layer.fillImage ?? layer.src;
  if (!uri) return undefined;
  return layer.fillType === 'media' || layer.tag === 'image' || layer.tag === 'video' ? uri : undefined;
}

/**
 * Set `mediaFillMode` on every media-fill layer, nested scenes included.
 * With `uri`, only layers drawing that media change.
 */
export function setMediaFillMode(project: AmProject, mode: AmTextureCropMode, uri?: string): AmProject {
  let changed = false;
  const layers = project.layers.map((layer) => {
    let next = layer;
    const fill = mediaFillUri(layer);
    if (fill && (uri === undefined || fill === uri) && (layer.mediaFillMode ?? 'fill') !== mode) {
      next = { ...next, mediaFillMode: mode };
    }
    if (layer.nestedScene) {
      const scene = setMediaFillMode(layer.nestedScene, mode, uri);
      if (scene !== layer.nestedScene) next = { ...next, nestedScene: scene };
    }
    if (next !== layer) changed = true;
    return next;
  });
  return changed ? { ...project, layers } : project;
}

function fitMediaHalfExtents(
  sceneWidth: number,
  sceneHeight: number,
  mediaWidth?: number,
  mediaHeight?: number,
): Vec2 {
  const safeSceneW = Number.isFinite(sceneWidth) && sceneWidth > 0 ? sceneWidth : 1280;
  const safeSceneH = Number.isFinite(sceneHeight) && sceneHeight > 0 ? sceneHeight : 720;

  if (
    mediaWidth !== undefined &&
    mediaHeight !== undefined &&
    Number.isFinite(mediaWidth) &&
    Number.isFinite(mediaHeight) &&
    mediaWidth > 0 &&
    mediaHeight > 0
  ) {
    const scale = Math.min(safeSceneW / mediaWidth, safeSceneH / mediaHeight);
    return {
      x: normalizeZero((mediaWidth * scale) / 2),
      y: normalizeZero((mediaHeight * scale) / 2),
    };
  }

  return {
    x: normalizeZero(safeSceneW / 2),
    y: normalizeZero(safeSceneH / 2),
  };
}

/**
 * Deep-clone an `AmEffect` (properties, propertyList, keyframes, animators, flags)
 * and append it to the target layer's `effects` and `effectIds`.
 * Returns `project` unchanged if the layer does not exist or is locked.
 */
export function pasteEffectToLayer(
  project: AmProject,
  layerId: string,
  effect: AmEffect,
): AmProject {
  return mapLayerById(project, layerId, (layer) => {
    if (layer.locked) {
      return layer;
    }
    const clonedPropertyList = getNormalizedPropertyList(effect).map((prop) =>
      structuredClone(prop),
    );
    const clonedEffect: AmEffect = {
      id: effect.id,
      ...(effect.locallyApplied !== undefined ? { locallyApplied: effect.locallyApplied } : {}),
      ...(effect.hidden !== undefined ? { hidden: effect.hidden } : {}),
      properties: rebuildEffectPropertiesMap(clonedPropertyList),
      propertyList: clonedPropertyList,
    };
    const nextEffects = [...layer.effects, clonedEffect];
    return {
      ...layer,
      effects: nextEffects,
      effectIds: syncEffectIds(nextEffects),
    };
  });
}

/**
 * Add an image, video, or audio media layer at the top of `project.layers`,
 * ensuring a matching `AmMediaItem` exists in `project.media` and extending
 * `scene.totalTime` if the new layer extends past the current scene duration.
 */
export function addMediaLayer(
  project: AmProject,
  options: AddMediaLayerOptions,
): { project: AmProject; layerId: string } {
  const layerId = generateUniqueLayerId(project);
  const { width: sceneWidth, height: sceneHeight, totalTime: sceneTotalTime } = project.scene;

  const rawStart =
    options.startTimeMs !== undefined && Number.isFinite(options.startTimeMs)
      ? options.startTimeMs
      : 0;
  const startTime = normalizeZero(Math.max(0, Math.round(rawStart)));

  const hasDuration =
    options.durationMs !== undefined &&
    Number.isFinite(options.durationMs) &&
    options.durationMs > 0;
  const roundedDuration = hasDuration
    ? Math.round(options.durationMs!)
    : DEFAULT_NEW_LAYER_DURATION_MS;

  let computedEnd: number;
  if (hasDuration) {
    if (sceneTotalTime > 0 && options.kind !== 'audio') {
      const cap = Math.max(sceneTotalTime, startTime + DEFAULT_NEW_LAYER_DURATION_MS);
      computedEnd = Math.min(cap, startTime + roundedDuration);
    } else {
      computedEnd = startTime + roundedDuration;
    }
  } else {
    computedEnd = startTime + DEFAULT_NEW_LAYER_DURATION_MS;
  }
  const endTime = normalizeZero(Math.max(startTime + MIN_LAYER_DURATION_MS, computedEnd));

  const hasMediaItem = project.media.some((item) => item.uri === options.uri);
  let nextMedia = project.media;
  if (!hasMediaItem) {
    const fallbackType =
      options.kind === 'image'
        ? 'image/*'
        : options.kind === 'video'
          ? 'video/*'
          : 'audio/*';
    const mediaItem: AmMediaItem = {
      uri: options.uri,
      filename: options.fileName,
      title: options.fileName,
      type: options.mimeType ?? fallbackType,
    };
    if (options.width !== undefined && Number.isFinite(options.width) && options.width > 0) {
      mediaItem.width = Math.round(options.width);
    }
    if (options.height !== undefined && Number.isFinite(options.height) && options.height > 0) {
      mediaItem.height = Math.round(options.height);
    }
    if (hasDuration) {
      mediaItem.duration = roundedDuration;
    }
    nextMedia = [...project.media, mediaItem];
  }

  const mediaOutTime = hasDuration ? roundedDuration : endTime - startTime;
  let layer: AmLayer;

  if (options.kind === 'audio') {
    layer = {
      tag: 'audio',
      id: layerId,
      label: options.fileName,
      startTime,
      endTime,
      src: options.uri,
      inTime: 0,
      outTime: mediaOutTime,
      speed: 1,
      gain: staticKeyable<number>(1),
      mediaFillMode: 'fill',
      transform: createDefaultTransform({ x: 0, y: 0, z: 0 }),
      effects: [],
      effectIds: [],
      edgeDecorations: [],
      shapeProperties: {},
    };
  } else {
    const halfExtents = fitMediaHalfExtents(
      sceneWidth,
      sceneHeight,
      options.width,
      options.height,
    );
    layer = {
      tag: 'shape',
      id: layerId,
      label: options.fileName,
      startTime,
      endTime,
      fillType: 'media',
      ...(options.kind === 'image'
        ? { fillImage: options.uri }
        : {
            fillVideo: options.uri,
            inTime: 0,
            outTime: mediaOutTime,
            speed: 1,
          }),
      mediaFillMode: 'fill',
      shapeType: '.rect',
      shapeProperties: {
        size: {
          name: 'size',
          type: 'vec2',
          rawType: 'vec2',
          value: halfExtents,
          keyframes: [],
          keyed: false,
        },
      },
      transform: createDefaultTransform({
        x: normalizeZero(sceneWidth / 2),
        y: normalizeZero(sceneHeight / 2),
        z: 0,
      }),
      effects: [],
      effectIds: [],
      edgeDecorations: [],
    };
  }

  const nextScene: AmSceneMeta =
    endTime > sceneTotalTime
      ? {
          ...project.scene,
          totalTime: endTime,
        }
      : project.scene;

  return {
    project: {
      ...project,
      scene: nextScene,
      media: nextMedia,
      layers: [...project.layers, layer],
    },
    layerId,
  };
}

/**
 * Group one or more non-locked layers into a nested `<embedScene>` precomp layer,
 * preserving their z-order, shifting member timelines relative to `groupStart`,
 * copying referenced media items into the nested scene, and inserting the group
 * at the highest z-index of the grouped members.
 */
export function createEmbedSceneGroup(
  project: AmProject,
  layerIds: readonly string[],
  label?: string,
): { project: AmProject; groupId: string } {
  const requested = new Set(layerIds);
  const selected: Array<{ layer: AmLayer; index: number }> = [];

  for (let i = 0; i < project.layers.length; i++) {
    const layer = project.layers[i]!;
    if (requested.has(layer.id) && !layer.locked) {
      selected.push({ layer, index: i });
    }
  }

  if (selected.length === 0) {
    return { project, groupId: '' };
  }

  const memberIdSet = new Set(selected.map((s) => s.layer.id));
  const highestMemberIdx = selected[selected.length - 1]!.index;
  const groupStart = normalizeZero(
    selected.reduce((min, s) => Math.min(min, s.layer.startTime), Infinity),
  );
  const rawGroupEnd = selected.reduce((max, s) => Math.max(max, s.layer.endTime), -Infinity);
  const groupEnd = normalizeZero(Math.max(groupStart + MIN_LAYER_DURATION_MS, rawGroupEnd));
  const groupLabel = label && label.length > 0 ? label : 'Group';
  const groupId = generateUniqueLayerId(project);

  const nestedLayers: AmLayer[] = selected.map(({ layer }) => {
    const cloned = structuredClone(layer);
    cloned.startTime = normalizeZero(cloned.startTime - groupStart);
    cloned.endTime = normalizeZero(cloned.endTime - groupStart);
    if (cloned.parent !== undefined && !memberIdSet.has(cloned.parent)) {
      delete cloned.parent;
    }
    return cloned;
  });

  const referencedUris = new Set<string>();
  collectReferencedMediaUris(nestedLayers, referencedUris);
  const nestedMedia: AmMediaItem[] = project.media
    .filter((item) => referencedUris.has(item.uri))
    .map((item) => structuredClone(item));

  const nestedSceneMeta: AmSceneMeta = {
    ...structuredClone(project.scene),
    title: groupLabel,
    totalTime: normalizeZero(groupEnd - groupStart),
    bgcolor: '#00000000',
    bgcolorRgba: { r: 0, g: 0, b: 0, a: 0 },
  };

  const nestedScene: AmProject = {
    scene: nestedSceneMeta,
    media: nestedMedia,
    bookmarks: [],
    layers: nestedLayers,
  };

  const groupLayer: AmLayer = {
    tag: 'embedScene',
    id: groupId,
    label: groupLabel,
    startTime: groupStart,
    endTime: groupEnd,
    fillType: 'intrinsic',
    transform: createDefaultTransform({
      x: normalizeZero(project.scene.width / 2),
      y: normalizeZero(project.scene.height / 2),
      z: 0,
    }),
    effects: [],
    effectIds: [],
    edgeDecorations: [],
    shapeProperties: {},
    nestedScene,
  };

  const nextLayers: AmLayer[] = [];
  for (let i = 0; i < project.layers.length; i++) {
    const layer = project.layers[i]!;
    if (i === highestMemberIdx) {
      nextLayers.push(groupLayer);
      continue;
    }
    if (memberIdSet.has(layer.id)) {
      continue;
    }
    if (layer.parent !== undefined && memberIdSet.has(layer.parent)) {
      const { parent: _cleared, ...rest } = layer;
      nextLayers.push(rest);
    } else {
      nextLayers.push(layer);
    }
  }

  return {
    project: {
      ...project,
      layers: nextLayers,
    },
    groupId,
  };
}

/**
 * Ungroup an `<embedScene>` layer by splicing its nested layers back into the parent
 * scene at the group's z-index, shifting child timestamps by `group.startTime`,
 * and merging any missing media items into `project.media`.
 * Returns `project` unchanged if the group is missing, locked, or not an `<embedScene>`.
 */
export function ungroupEmbedScene(project: AmProject, groupId: string): AmProject {
  const idx = project.layers.findIndex((l) => l.id === groupId);
  if (idx === -1) {
    return project;
  }
  const group = project.layers[idx]!;
  if (group.tag !== 'embedScene' || !group.nestedScene || group.locked) {
    return project;
  }

  const occupiedIds = new Set<string>();
  for (const layer of project.layers) {
    if (layer.id === groupId) continue;
    if (layer.id) {
      occupiedIds.add(layer.id);
    }
    if (layer.nestedScene) {
      collectLayerIds(layer.nestedScene, occupiedIds);
    }
  }

  const idRemap = new Map<string, string>();
  const extractedLayers: AmLayer[] = group.nestedScene.layers.map((child) => {
    const cloned = structuredClone(child);
    cloned.startTime = normalizeZero(cloned.startTime + group.startTime);
    cloned.endTime = normalizeZero(cloned.endTime + group.startTime);

    if (cloned.id && occupiedIds.has(cloned.id)) {
      let freshId = generateUniqueLayerId(project);
      while (occupiedIds.has(freshId)) {
        lastGeneratedLayerId += 1;
        freshId = String(lastGeneratedLayerId);
      }
      idRemap.set(cloned.id, freshId);
      cloned.id = freshId;
    }
    if (cloned.id) {
      occupiedIds.add(cloned.id);
    }
    return cloned;
  });

  if (idRemap.size > 0) {
    for (const layer of extractedLayers) {
      if (layer.parent !== undefined && idRemap.has(layer.parent)) {
        layer.parent = idRemap.get(layer.parent);
      }
    }
  }

  const existingUris = new Set(project.media.map((m) => m.uri));
  const missingMedia = group.nestedScene.media
    .filter((item) => !existingUris.has(item.uri))
    .map((item) => structuredClone(item));
  const nextMedia =
    missingMedia.length > 0 ? [...project.media, ...missingMedia] : project.media;

  const nextLayers: AmLayer[] = [];
  for (let i = 0; i < project.layers.length; i++) {
    if (i === idx) {
      nextLayers.push(...extractedLayers);
      continue;
    }
    const layer = project.layers[i]!;
    if (layer.parent === groupId) {
      const { parent: _cleared, ...rest } = layer;
      nextLayers.push(rest);
    } else {
      nextLayers.push(layer);
    }
  }

  return {
    ...project,
    media: nextMedia,
    layers: nextLayers,
  };
}

/**
 * Resolve the nested `AmProject`, breadcrumb trail, and target `<embedScene>` layer
 * at an arbitrary `path` of `<embedScene>` layer IDs.
 * Returns `null` if any segment cannot be resolved to an `<embedScene>` with `nestedScene`.
 */
export function getSceneAtPath(
  root: AmProject,
  path: readonly string[],
): { project: AmProject; breadcrumbs: SceneBreadcrumb[]; layer: AmLayer | null } | null {
  const breadcrumbs: SceneBreadcrumb[] = [
    {
      layerId: null,
      label: root.scene.title || 'Main Scene',
    },
  ];
  let currentProject: AmProject = root;
  let currentLayer: AmLayer | null = null;

  for (const segId of path) {
    const found = currentProject.layers.find((l) => l.id === segId);
    if (!found || found.tag !== 'embedScene' || !found.nestedScene) {
      return null;
    }
    breadcrumbs.push({
      layerId: found.id,
      label: found.label || found.nestedScene.scene.title || 'Group',
    });
    currentLayer = found;
    currentProject = found.nestedScene;
  }

  return {
    project: currentProject,
    breadcrumbs,
    layer: currentLayer,
  };
}

/**
 * Immutably apply `updater` to the `AmProject` located at `path` of `<embedScene>` IDs,
 * rebuilding ancestor layers up to `root`. Returns `root` unchanged if the path is invalid
 * or `updater` returns the same project reference.
 */
export function updateSceneAtPath(
  root: AmProject,
  path: readonly string[],
  updater: (sub: AmProject) => AmProject,
): AmProject {
  if (path.length === 0) {
    return updater(root);
  }

  const [headId, ...tail] = path;
  const idx = root.layers.findIndex((l) => l.id === headId);
  if (idx === -1) {
    return root;
  }
  const target = root.layers[idx]!;
  if (target.tag !== 'embedScene' || !target.nestedScene) {
    return root;
  }

  const updatedNested = updateSceneAtPath(target.nestedScene, tail, updater);
  if (updatedNested === target.nestedScene) {
    return root;
  }

  const nextLayer: AmLayer = {
    ...target,
    nestedScene: updatedNested,
  };
  const nextLayers = [...root.layers];
  nextLayers[idx] = nextLayer;
  return {
    ...root,
    layers: nextLayers,
  };
}

export interface ImportProjectAsEmbedSceneOptions {
  label?: string;
  startTimeMs?: number;
  namespacePrefix?: string;
}

export interface ImportProjectAsEmbedSceneResult {
  project: AmProject;
  layerId: string;
  /** Maps every media URI from `importedProject` to its collision-free URI in the workspace. */
  uriRemap: Record<string, string>;
  addedMediaCount: number;
}

function collectAllMediaUris(project: AmProject, uris: Set<string>): void {
  for (const item of project.media) {
    if (item.uri) uris.add(item.uri);
  }
  for (const layer of project.layers) {
    if (layer.fillImage) uris.add(layer.fillImage);
    if (layer.fillVideo) uris.add(layer.fillVideo);
    if (layer.src) uris.add(layer.src);
    if (layer.nestedScene) {
      collectAllMediaUris(layer.nestedScene, uris);
    }
  }
}

function collectAllMediaItems(project: AmProject, out: Map<string, AmMediaItem>): void {
  for (const item of project.media) {
    if (item.uri && !out.has(item.uri)) {
      out.set(item.uri, structuredClone(item));
    }
  }
  for (const layer of project.layers) {
    if (layer.nestedScene) {
      collectAllMediaItems(layer.nestedScene, out);
    }
  }
}

function namespaceCollidingUri(uri: string, tag: string, occupied: Set<string>): string {
  const schemeMatch = /^([a-z][a-z0-9+.-]*:(?:\/\/)?)([\s\S]*)$/i.exec(uri);
  const scheme = schemeMatch?.[1] ?? 'amproj:';
  const rest = schemeMatch?.[2] ?? uri;
  const cleanRest = rest.replace(/^\/+/, '');

  let seq = 0;
  while (true) {
    const prefix = seq === 0 ? tag : `${tag}_${seq}`;
    const candidate = `${scheme}${prefix}/${cleanRest}`;
    if (!occupied.has(candidate)) {
      occupied.add(candidate);
      return candidate;
    }
    seq += 1;
  }
}

function rewriteSceneMediaUrisInPlace(scene: AmProject, remap: Record<string, string>): void {
  for (const item of scene.media) {
    const mapped = remap[item.uri];
    if (mapped) {
      item.uri = mapped;
    }
  }
  for (const layer of scene.layers) {
    if (layer.fillImage && remap[layer.fillImage]) {
      layer.fillImage = remap[layer.fillImage];
    }
    if (layer.fillVideo && remap[layer.fillVideo]) {
      layer.fillVideo = remap[layer.fillVideo];
    }
    if (layer.src && remap[layer.src]) {
      layer.src = remap[layer.src];
    }
    if (layer.nestedScene) {
      rewriteSceneMediaUrisInPlace(layer.nestedScene, remap);
    }
  }
}

function reassignCollidingLayerIdsInPlace(
  scene: AmProject,
  occupiedIds: Set<string>,
  seedProject: AmProject,
): void {
  const localRemap = new Map<string, string>();
  for (const layer of scene.layers) {
    if (layer.id && occupiedIds.has(layer.id)) {
      let fresh = generateUniqueLayerId(seedProject);
      while (occupiedIds.has(fresh)) {
        lastGeneratedLayerId += 1;
        fresh = String(lastGeneratedLayerId);
      }
      localRemap.set(layer.id, fresh);
      layer.id = fresh;
    }
    if (layer.id) {
      occupiedIds.add(layer.id);
    }
    if (layer.nestedScene) {
      reassignCollidingLayerIdsInPlace(layer.nestedScene, occupiedIds, seedProject);
    }
  }

  if (localRemap.size > 0) {
    for (const layer of scene.layers) {
      if (layer.parent && localRemap.has(layer.parent)) {
        layer.parent = localRemap.get(layer.parent);
      }
    }
  }
}

/**
 * Imports another `AmProject` into `hostProject` as a nested `<embedScene>` pre-composition
 * and merges its media declarations into `hostProject.media` for After Effects-style shared
 * asset reuse across compositions.
 *
 * Colliding media URIs and layer IDs are automatically namespaced/remapped so existing
 * workspace assets and layers are never overwritten.
 */
export function importProjectAsEmbedScene(
  hostProject: AmProject,
  importedProject: AmProject,
  options?: ImportProjectAsEmbedSceneOptions,
): ImportProjectAsEmbedSceneResult {
  const existingUris = new Set<string>();
  collectAllMediaUris(hostProject, existingUris);

  const occupiedIds = new Set<string>();
  collectLayerIds(hostProject, occupiedIds);

  const importedClone = structuredClone(importedProject);
  const importedUris = new Set<string>();
  collectAllMediaUris(importedClone, importedUris);

  const nsTag = (options?.namespacePrefix ?? `imp_${Date.now().toString(36)}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '',
  );

  const uriRemap: Record<string, string> = {};
  for (const uri of importedUris) {
    if (existingUris.has(uri)) {
      uriRemap[uri] = namespaceCollidingUri(uri, nsTag, existingUris);
    } else {
      existingUris.add(uri);
      uriRemap[uri] = uri;
    }
  }

  rewriteSceneMediaUrisInPlace(importedClone, uriRemap);
  reassignCollidingLayerIdsInPlace(importedClone, occupiedIds, hostProject);

  let layerId = generateUniqueLayerId(hostProject);
  while (occupiedIds.has(layerId)) {
    lastGeneratedLayerId += 1;
    layerId = String(lastGeneratedLayerId);
  }
  occupiedIds.add(layerId);

  const startTime = normalizeZero(Math.max(0, Math.round(options?.startTimeMs ?? 0)));
  const maxLayerEnd = importedClone.layers.reduce((max, l) => Math.max(max, l.endTime), 0);
  const importedDuration = Math.max(
    MIN_LAYER_DURATION_MS,
    Math.round(importedClone.scene.totalTime > 0 ? importedClone.scene.totalTime : maxLayerEnd || DEFAULT_NEW_LAYER_DURATION_MS),
  );
  const endTime = normalizeZero(startTime + importedDuration);

  importedClone.scene = {
    ...importedClone.scene,
    totalTime: Math.max(importedClone.scene.totalTime, importedDuration),
  };

  const label = (options?.label || importedClone.scene.title || 'Imported Comp').trim();

  const embedLayer: AmLayer = {
    tag: 'embedScene',
    id: layerId,
    label,
    startTime,
    endTime,
    fillType: 'intrinsic',
    transform: createDefaultTransform({
      x: normalizeZero(hostProject.scene.width / 2),
      y: normalizeZero(hostProject.scene.height / 2),
      z: 0,
    }),
    effects: [],
    effectIds: [],
    edgeDecorations: [],
    shapeProperties: {},
    nestedScene: importedClone,
  };

  // Merge all imported media items into hostProject.media so the Project panel exposes shared footage
  const existingHostMediaUris = new Set(hostProject.media.map((m) => m.uri));
  const importedMediaByUri = new Map<string, AmMediaItem>();
  collectAllMediaItems(importedClone, importedMediaByUri);

  const appendedMedia: AmMediaItem[] = [];
  for (const [uri, item] of importedMediaByUri.entries()) {
    if (!existingHostMediaUris.has(uri)) {
      existingHostMediaUris.add(uri);
      appendedMedia.push(item);
    }
  }

  const nextProject: AmProject = {
    ...hostProject,
    scene: {
      ...hostProject.scene,
      totalTime: Math.max(hostProject.scene.totalTime, endTime),
    },
    media: appendedMedia.length > 0 ? [...hostProject.media, ...appendedMedia] : hostProject.media,
    layers: [...hostProject.layers, embedLayer],
  };

  return {
    project: nextProject,
    layerId,
    uriRemap,
    addedMediaCount: appendedMedia.length,
  };
}
