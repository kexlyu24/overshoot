import type {
  AmBlendingMode,
  AmEffect,
  AmFillType,
  AmLayer,
  AmPropertyValue,
  AmTextAlign,
  AmTextureCropMode,
  SceneBreadcrumb,
  SolidColor,
  Vec2,
  Vec3,
} from '@web-motion/am-core';
import type { KeyBatchEdit, KeyframeChannel, KeyRef, TimelineKeyEdit } from './timelineKeyframes.js';

export type NewLayerPreset = 'rect' | 'circle' | 'text' | 'nullobj' | 'camera';

export type TransformPropName =
  | 'location'
  | 'pivot'
  | 'rotation'
  | 'scale'
  | 'skew'
  | 'opacity';

export interface CurveEditorTarget {
  layerId: string;
  label: string;
  targetKind: 'transform' | 'effect';
  propName: string;
  effectIndex?: number;
  kfIndex: number;
  currentEasing: string;
  prevKfT: number;
  nextKfT: number;
}

export interface SceneSettingsPatch {
  title?: string;
  width?: number;
  height?: number;
  fps?: number;
  totalTime?: number;
  bgcolor?: string;
}

export interface LayerMetaPatch {
  label?: string;
  hidden?: boolean;
  locked?: boolean;
  blending?: AmBlendingMode;
  clippingMask?: boolean;
  parent?: string;
  fillType?: AmFillType;
  mediaFillMode?: AmTextureCropMode;
}

export interface LayerTextPatch {
  content?: string;
  fontSize?: number;
  font?: string;
  wrapWidth?: number;
  align?: AmTextAlign;
}

export interface CustomFontOption {
  id: string;
  name: string;
  fileName: string;
  amFontUri: string;
}

export interface ProjectEditorActions {
  // Layer CRUD & z-order
  addLayer: (preset: NewLayerPreset) => void;
  duplicateLayer: (layerId: string) => void;
  deleteLayer: (layerId: string) => void;
  reorderLayer: (layerId: string, direction: 'up' | 'down' | 'top' | 'bottom') => void;
  updateLayerMeta: (layerId: string, patch: LayerMetaPatch, txKey?: string) => void;
  updateLayerText: (layerId: string, patch: LayerTextPatch, txKey?: string) => void;
  updateLayerTiming: (
    layerId: string,
    startTime: number,
    endTime: number,
    preserveKeyframesInSceneTime?: boolean,
    txKey?: string,
  ) => void;
  splitLayerAtTime: (layerId: string, splitTimeMs: number) => void;

  // Transform & Fill editing (respects keyframing!)
  updateTransformProp: (
    layerId: string,
    prop: TransformPropName,
    value: Vec3 | Vec2 | number,
    txKey?: string,
  ) => void;
  toggleTransformKeyframe: (
    layerId: string,
    prop: TransformPropName,
    evaluatedValue: Vec3 | Vec2 | number,
  ) => void;
  updateFillColor: (layerId: string, color: SolidColor, txKey?: string) => void;
  toggleFillColorKeyframe: (layerId: string, evaluatedColor: SolidColor) => void;

  // Effect stack editing
  openAddEffectModal: (layerId: string) => void;
  removeEffect: (layerId: string, effectIndex: number) => void;
  toggleEffectHidden: (layerId: string, effectIndex: number) => void;
  reorderEffect: (layerId: string, fromIndex: number, toIndex: number) => void;
  updateEffectParam: (
    layerId: string,
    effectIndex: number,
    propName: string,
    rawType: string,
    value: AmPropertyValue,
    txKey?: string,
  ) => void;
  toggleEffectParamKeyframe: (
    layerId: string,
    effectIndex: number,
    propName: string,
    rawType: string,
    evaluatedValue: AmPropertyValue,
  ) => void;

  // Keyframe navigation & curve editor
  editTimelineKey: (layer: AmLayer, channel: KeyframeChannel, edit: TimelineKeyEdit) => boolean;
  /** One After Effects keyframe command on many selected keys, as one undo step. Returns the new selection, or null if nothing changed. */
  editTimelineKeys: (refs: readonly KeyRef[], edit: KeyBatchEdit) => KeyRef[] | null;
  openCurveEditor: (target: CurveEditorTarget) => void;
  deleteKeyframe: (
    layerId: string,
    targetKind: 'transform' | 'effect',
    propName: string,
    kfIndex: number,
    effectIndex?: number,
  ) => void;

  // Bookmarks & Scene settings
  toggleBookmarkAtTime: (timeMs: number) => void;
  openSceneSettings: () => void;

  // Pro Editor: Media layers, Copy/Paste Effects & Curves, EmbedScene Groups, Custom Fonts
  addMediaFilesAsLayers?: (files: File[]) => Promise<void> | void;
  copiedEffect?: AmEffect | null;
  copyEffect?: (effect: AmEffect) => void;
  pasteEffect?: (layerId: string) => void;
  copiedCurve?: string | null;
  copyCurve?: (easing: string) => void;
  groupLayers?: (layerIds: string[], label?: string) => void;
  ungroupEmbedScene?: (layerId: string) => void;
  enterEmbedScene?: (layerId: string) => void;
  exitEmbedSceneToDepth?: (depth: number) => void;
  sceneBreadcrumbs?: SceneBreadcrumb[];
  customFonts?: CustomFontOption[];
  openFontManager?: () => void;
}
