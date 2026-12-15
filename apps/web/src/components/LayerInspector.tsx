import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  colorToHex,
  evaluateKeyable,
  evaluateProperty,
  evaluateTransform,
  layerFractionalTime,
  parseAmColor,
  SOLID_WHITE,
  type AmBlendingMode,
  type AmEffect,
  type AmEvaluatedTransform,
  type AmFillType,
  type AmGradientValue,
  type AmKeyframe,
  type AmLayer,
  type AmProject,
  type AmProperty,
  type AmPropertyValue,
  type AmTextAlign,
  type AmTextureCropMode,
  type Quaternion,
  type SolidColor,
  type Vec2,
  type Vec3,
  type Vec4,
} from '@web-motion/am-core';
import type {
  EffectCatalog,
  EffectCatalogEntry,
  EffectParamDef,
  LayerRenderState,
} from '@web-motion/am-render';
import type {
  CurveEditorTarget,
  CustomFontOption,
  NewLayerPreset,
  ProjectEditorActions,
  TransformPropName,
} from '../editorTypes';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  CurveIcon,
  DuplicateIcon,
  KeyframeIcon,
} from './AeIcons.js';
import '../editor-inspector.css';

export type LayerInspectorPanelMode = 'full' | 'layers' | 'properties' | 'effects';

export interface LayerInspectorProps {
  project: AmProject | null;
  catalog: EffectCatalog | null;
  layerStates: LayerRenderState[];
  currentTimeMs: number;
  selectedLayerId: string | null;
  hiddenOverrides: Record<string, boolean>;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layer: AmLayer) => void;
  onSeek: (timeMs: number) => void;
  editor?: ProjectEditorActions;
  panelMode?: LayerInspectorPanelMode;
  includeEffectsInProperties?: boolean;
}

type InspectorTab = 'layers' | 'inspector';

const KF_EPSILON = 1e-3;

const NEW_LAYER_BUTTONS: ReadonlyArray<{ preset: NewLayerPreset; label: string; title: string }> = [
  { preset: 'rect', label: '+ Rect', title: 'Add Rectangle Shape Layer' },
  { preset: 'circle', label: '+ Circle', title: 'Add Circle Shape Layer' },
  { preset: 'text', label: '+ Text', title: 'Add Text Layer' },
  { preset: 'nullobj', label: '+ Null', title: 'Add Null Object Layer' },
  { preset: 'camera', label: '+ Cam', title: 'Add Camera Layer' },
];

const BLENDING_MODE_GROUPS: ReadonlyArray<{
  group: string;
  modes: ReadonlyArray<{ value: AmBlendingMode; label: string }>;
}> = [
  {
    group: 'Standard',
    modes: [{ value: 'normal', label: 'Normal' }],
  },
  {
    group: 'Darken',
    modes: [
      { value: 'darken', label: 'Darken' },
      { value: 'multiply', label: 'Multiply' },
      { value: 'color-burn', label: 'Color Burn' },
      { value: 'linear-burn', label: 'Linear Burn' },
      { value: 'darker-color', label: 'Darker Color' },
    ],
  },
  {
    group: 'Lighten',
    modes: [
      { value: 'lighten', label: 'Lighten' },
      { value: 'screen', label: 'Screen' },
      { value: 'color-dodge', label: 'Color Dodge' },
      { value: 'linear-dodge', label: 'Linear Dodge (Add)' },
      { value: 'lighter-color', label: 'Lighter Color' },
    ],
  },
  {
    group: 'Contrast',
    modes: [
      { value: 'overlay', label: 'Overlay' },
      { value: 'soft-light', label: 'Soft Light' },
      { value: 'hard-light', label: 'Hard Light' },
      { value: 'soft-overlay', label: 'Soft Overlay' },
      { value: 'vivid-light', label: 'Vivid Light' },
      { value: 'linear-light', label: 'Linear Light' },
      { value: 'pin-light', label: 'Pin Light' },
    ],
  },
  {
    group: 'Comparative',
    modes: [
      { value: 'diff', label: 'Difference' },
      { value: 'exclusion', label: 'Exclusion' },
      { value: 'subtract', label: 'Subtract' },
      { value: 'divide', label: 'Divide' },
    ],
  },
  {
    group: 'Component',
    modes: [
      { value: 'hue', label: 'Hue' },
      { value: 'saturation', label: 'Saturation' },
      { value: 'color', label: 'Color' },
      { value: 'luminance', label: 'Luminance' },
    ],
  },
  {
    group: 'Masking',
    modes: [
      { value: 'mask', label: 'Mask' },
      { value: 'clipping-mask', label: 'Clipping Mask' },
      { value: 'exclude', label: 'Exclude' },
    ],
  },
];

const GOOGLE_FONT_PRESETS: ReadonlyArray<{ label: string; family: string; uri: string }> = [
  { label: 'Roboto', family: 'Roboto', uri: 'googlefonts?name=Roboto' },
  { label: 'Montserrat', family: 'Montserrat', uri: 'googlefonts?name=Montserrat' },
  { label: 'Open Sans', family: 'Open Sans', uri: 'googlefonts?name=Open+Sans' },
  { label: 'Oswald', family: 'Oswald', uri: 'googlefonts?name=Oswald' },
  { label: 'Poppins', family: 'Poppins', uri: 'googlefonts?name=Poppins' },
  { label: 'Playfair Display', family: 'Playfair Display', uri: 'googlefonts?name=Playfair+Display' },
  { label: 'Bebas Neue', family: 'Bebas Neue', uri: 'googlefonts?name=Bebas+Neue' },
  { label: 'Inter', family: 'Inter', uri: 'googlefonts?name=Inter' },
];

const TEXT_ALIGN_OPTIONS: ReadonlyArray<{ value: AmTextAlign; label: string }> = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
];

const FILL_TYPE_OPTIONS: ReadonlyArray<{ value: AmFillType; label: string }> = [
  { value: 'color', label: 'Color' },
  { value: 'gradient', label: 'Gradient' },
  { value: 'media', label: 'Media' },
  { value: 'none', label: 'None' },
];

const MEDIA_CROP_OPTIONS: ReadonlyArray<{ value: AmTextureCropMode; label: string }> = [
  { value: 'fill', label: 'Fill' },
  { value: 'fit', label: 'Fit' },
  { value: 'stretch', label: 'Stretch' },
];

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n * 255)));
}

function solidColorToCss(color: SolidColor): string {
  return `rgba(${clampByte(color.r)}, ${clampByte(color.g)}, ${clampByte(color.b)}, ${clamp(color.a, 0, 1).toFixed(3)})`;
}

function solidColorToRgbHex(color: SolidColor): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

function isSolidColor(value: AmPropertyValue | undefined): value is SolidColor {
  return (
    typeof value === 'object' &&
    value !== null &&
    'r' in value &&
    'g' in value &&
    'b' in value &&
    'a' in value
  );
}

function isGradientValue(value: AmPropertyValue | undefined): value is AmGradientValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    'startColor' in value &&
    'endColor' in value &&
    'type' in value
  );
}

function isVec2(value: AmPropertyValue | undefined): value is Vec2 {
  return typeof value === 'object' && value !== null && 'x' in value && 'y' in value;
}

function isVec3(value: AmPropertyValue | undefined): value is Vec3 {
  return (
    typeof value === 'object' &&
    value !== null &&
    'x' in value &&
    'y' in value &&
    'z' in value
  );
}

function isVec4(value: AmPropertyValue | undefined): value is Vec4 {
  return (
    typeof value === 'object' &&
    value !== null &&
    'x' in value &&
    'y' in value &&
    'z' in value &&
    'w' in value
  );
}

function formatNum(n: number, digits = 2): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Number(n.toFixed(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function formatPropertyValue(val: AmPropertyValue): string {
  if (typeof val === 'number') return formatNum(val, 3);
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'string') return val.length > 0 ? val : '""';
  if (isSolidColor(val)) return colorToHex(val);
  if (isGradientValue(val)) return `${val.type} gradient`;
  if (isVec4(val)) {
    return `${formatNum(val.x)}, ${formatNum(val.y)}, ${formatNum(val.z)}, ${formatNum(val.w)}`;
  }
  if (isVec3(val)) {
    return `${formatNum(val.x)}, ${formatNum(val.y)}, ${formatNum(val.z)}`;
  }
  if (isVec2(val)) {
    return `${formatNum(val.x)}, ${formatNum(val.y)}`;
  }
  return '—';
}

function getTagBadgeClass(tag: string): string {
  switch (tag) {
    case 'shape':
    case 'embedScene':
    case 'text':
    case 'audio':
    case 'camera':
    case 'nullobj':
    case 'image':
    case 'video':
    case 'drawing':
      return `tag-${tag}`;
    default:
      return 'tag-default';
  }
}

function isLayerHidden(layer: AmLayer, hiddenOverrides: Record<string, boolean>): boolean {
  const override = hiddenOverrides[layer.id];
  if (override !== undefined) return override;
  return Boolean(layer.hidden);
}

function getEffectProperties(effect: AmEffect): AmProperty[] {
  if (effect.propertyList && effect.propertyList.length > 0) {
    return effect.propertyList;
  }
  return Object.values(effect.properties);
}

function formatShortEffectId(id: string): string {
  const parts = id.split('.');
  const last = parts[parts.length - 1];
  return last || id;
}

function extractFontNameParam(uri: string): string {
  const match = uri.match(/(?:^|[?&])name=([^&]+)/i);
  if (!match || !match[1]) return uri.trim();
  try {
    return decodeURIComponent(match[1].replace(/\+/g, ' ')).trim();
  } catch {
    return match[1].replace(/\+/g, ' ').trim();
  }
}

function matchFontPreset(fontUri: string, customFonts?: readonly CustomFontOption[]): string {
  const raw = (fontUri || '').trim();
  if (!raw) return 'googlefonts?name=Roboto';

  if (customFonts && customFonts.length > 0) {
    const exactCustom = customFonts.find((f) => f.amFontUri === raw);
    if (exactCustom) return exactCustom.amFontUri;

    const lowerRaw = raw.toLowerCase();
    const ciCustom = customFonts.find((f) => f.amFontUri.toLowerCase() === lowerRaw);
    if (ciCustom) return ciCustom.amFontUri;

    if (/^imported\?/i.test(raw)) {
      const targetName = extractFontNameParam(raw).toLowerCase();
      const byName = customFonts.find(
        (f) =>
          extractFontNameParam(f.amFontUri).toLowerCase() === targetName ||
          f.name.trim().toLowerCase() === targetName ||
          f.fileName.trim().toLowerCase() === targetName,
      );
      if (byName) return byName.amFontUri;
    }
  }

  if (!/^imported\?/i.test(raw)) {
    const normalized = extractFontNameParam(raw).toLowerCase();
    const preset = GOOGLE_FONT_PRESETS.find((p) => p.family.toLowerCase() === normalized);
    if (preset) return preset.uri;
  }

  return '__custom__';
}

function inferRawTypeFromCatalogParam(param: EffectParamDef): string {
  switch (param.kind) {
    case 'switch':
      return 'bool';
    case 'selector':
      return 'int';
    case 'slider':
      return param.type === 'integer' ? 'int' : 'float';
    case 'spinner':
    case 'float':
      return 'float';
    case 'color':
      return 'color';
    case 'point':
      return 'vec2';
    case 'xyz':
    case 'hue-disc':
      return 'vec3';
    case 'orient':
      return 'quat';
    default:
      return 'float';
  }
}

function parseCatalogParamDefault(param: EffectParamDef): AmPropertyValue {
  const raw = param.default ?? param.value;
  switch (param.kind) {
    case 'switch':
      return raw === 'true' || raw === '1';
    case 'selector': {
      const n = raw !== undefined ? Number.parseInt(raw, 10) : 0;
      return Number.isFinite(n) ? n : 0;
    }
    case 'slider':
    case 'spinner':
    case 'float': {
      const n = raw !== undefined ? Number.parseFloat(raw) : 0;
      return Number.isFinite(n) ? n : 0;
    }
    case 'color':
      return raw ? parseAmColor(raw, SOLID_WHITE) : { ...SOLID_WHITE };
    case 'point': {
      if (!raw) return { x: 0, y: 0 };
      const parts = raw.split(',').map((s) => Number.parseFloat(s.trim()));
      return {
        x: Number.isFinite(parts[0]) ? parts[0]! : 0,
        y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      };
    }
    case 'xyz':
    case 'hue-disc': {
      if (!raw) return param.kind === 'hue-disc' ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: 0 };
      const parts = raw.split(',').map((s) => Number.parseFloat(s.trim()));
      return {
        x: Number.isFinite(parts[0]) ? parts[0]! : 0,
        y: Number.isFinite(parts[1]) ? parts[1]! : param.kind === 'hue-disc' ? 1 : 0,
        z: Number.isFinite(parts[2]) ? parts[2]! : 0,
      };
    }
    case 'orient': {
      if (!raw) return { x: 0, y: 0, z: 0, w: 1 };
      const parts = raw.split(',').map((s) => Number.parseFloat(s.trim()));
      if (parts.length === 4 && parts.every(Number.isFinite)) {
        return { x: parts[0]!, y: parts[1]!, z: parts[2]!, w: parts[3]! };
      }
      return { x: 0, y: 0, z: 0, w: 1 };
    }
    default:
      return 0;
  }
}

function parseFirstFinite(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const first = raw.split(',')[0]?.trim();
  if (!first) return undefined;
  const n = Number.parseFloat(first);
  return Number.isFinite(n) ? n : undefined;
}

function resolveSliderBounds(
  paramDef: EffectParamDef | undefined,
  currentVal: number,
  isInt: boolean,
): { min: number; max: number; step: number } {
  const catMin = parseFirstFinite(paramDef?.min);
  const catMax = parseFirstFinite(paramDef?.max);
  const catStep = parseFirstFinite(paramDef?.step);
  const pType = (paramDef?.type ?? '').toLowerCase();

  let min: number;
  let max: number;

  if (catMin !== undefined && catMax !== undefined && catMax > catMin) {
    min = catMin;
    max = catMax;
  } else if (catMin !== undefined) {
    min = catMin;
    max = Math.max(catMin + (isInt ? 100 : 10), currentVal * 2, catMin + 1);
  } else if (catMax !== undefined) {
    max = catMax;
    min = Math.min(0, catMax - (isInt ? 100 : 10), currentVal * 2);
  } else if (pType === 'angle' || pType === 'angle-range') {
    min = -360;
    max = 360;
  } else if (pType === 'percent' || pType === 'relative-percent') {
    min = 0;
    max = 1;
  } else if (pType === 'hz' || pType === 'rpm') {
    min = 0;
    max = 20;
  } else if (pType === 'kelvin') {
    min = 1000;
    max = 15000;
  } else if (isInt) {
    min = Math.min(0, Math.floor(currentVal));
    max = Math.max(100, Math.ceil(currentVal * 2));
  } else if (Math.abs(currentVal) <= 2) {
    min = currentVal < 0 ? -2 : 0;
    max = 2;
  } else {
    const abs = Math.max(10, Math.ceil(Math.abs(currentVal) * 2));
    min = currentVal < 0 ? -abs : 0;
    max = abs;
  }

  let step = catStep && catStep > 0 ? catStep : undefined;
  if (step === undefined) {
    if (isInt) {
      step = 1;
    } else {
      const span = max - min;
      step = span <= 2 ? 0.01 : span <= 20 ? 0.05 : span <= 400 ? 0.5 : 1;
    }
  }

  return { min, max, step };
}

interface KeyframeAnalysis {
  hasKeyframes: boolean;
  isAtKf: boolean;
  prevKfT: number | null;
  nextKfT: number | null;
  interval: {
    prevT: number;
    nextT: number;
    afterIndex: number;
    currentEasing: string;
  } | null;
}

function analyzeKeyframes<T>(
  keyframes: readonly AmKeyframe<T>[],
  layerT: number,
): KeyframeAnalysis {
  if (keyframes.length === 0) {
    return {
      hasKeyframes: false,
      isAtKf: false,
      prevKfT: null,
      nextKfT: null,
      interval: null,
    };
  }

  const sorted = keyframes
    .map((kf, originalIndex) => ({ kf, originalIndex }))
    .sort((a, b) => a.kf.t - b.kf.t);

  let isAtKf = false;
  let atIdx = -1;
  let prevKfT: number | null = null;
  let nextKfT: number | null = null;

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i]!.kf.t;
    if (Math.abs(t - layerT) <= KF_EPSILON) {
      isAtKf = true;
      atIdx = i;
    }
    if (t < layerT - KF_EPSILON) {
      prevKfT = t;
    }
    if (t > layerT + KF_EPSILON && nextKfT === null) {
      nextKfT = t;
    }
  }

  let interval: KeyframeAnalysis['interval'] = null;
  if (sorted.length >= 2) {
    if (isAtKf && atIdx >= 0) {
      // At a keyframe: if first KF, target [0 -> 1]; otherwise incoming interval [atIdx-1 -> atIdx]
      const endPos = atIdx === 0 ? 1 : atIdx;
      const startEntry = sorted[endPos - 1]!;
      const endEntry = sorted[endPos]!;
      interval = {
        prevT: startEntry.kf.t,
        nextT: endEntry.kf.t,
        afterIndex: endEntry.originalIndex,
        currentEasing: endEntry.kf.easing ?? 'linear',
      };
    } else {
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i]!;
        const b = sorted[i + 1]!;
        if (layerT >= a.kf.t - KF_EPSILON && layerT <= b.kf.t + KF_EPSILON) {
          interval = {
            prevT: a.kf.t,
            nextT: b.kf.t,
            afterIndex: b.originalIndex,
            currentEasing: b.kf.easing ?? 'linear',
          };
          break;
        }
      }
    }
  }

  return {
    hasKeyframes: true,
    isAtKf,
    prevKfT,
    nextKfT,
    interval,
  };
}

interface NumericInputProps {
  value: number;
  onChange: (next: number) => void;
  step?: number;
  min?: number;
  max?: number;
  digits?: number;
  axis?: 'X' | 'Y' | 'Z' | 'W';
  suffix?: string;
  disabled?: boolean;
  ariaLabel?: string;
}

function NumericInput({
  value,
  onChange,
  step = 1,
  min,
  max,
  digits = 2,
  axis,
  suffix,
  disabled,
  ariaLabel,
}: NumericInputProps) {
  const [focused, setFocused] = useState(false);
  // Only used while focused (onFocus seeds it); unfocused, the input shows `value` directly, so
  // animated values don't trigger an extra re-render per playback frame.
  const [text, setText] = useState(() => formatNum(value, digits));

  const commit = (raw: string) => {
    const parsed = Number.parseFloat(raw.trim());
    if (!Number.isFinite(parsed)) {
      setText(formatNum(value, digits));
      return;
    }
    let next = parsed;
    if (min !== undefined && next < min) next = min;
    if (max !== undefined && next > max) next = max;
    onChange(next);
    setText(formatNum(next, digits));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(text);
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setText(formatNum(value, digits));
      e.currentTarget.blur();
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
      const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * mult;
      const base = Number.parseFloat(text);
      let next = (Number.isFinite(base) ? base : value) + delta;
      if (min !== undefined && next < min) next = min;
      if (max !== undefined && next > max) next = max;
      next = Number(next.toFixed(Math.max(digits, 3)));
      onChange(next);
      setText(formatNum(next, digits));
    }
  };

  const axisClass = axis ? `axis-${axis.toLowerCase()}` : '';

  return (
    <div className="wme-num-wrap">
      {axis && <span className={`wme-axis-tag ${axisClass}`}>{axis}</span>}
      <input
        type="text"
        inputMode="decimal"
        className="wme-num-input"
        value={focused ? text : formatNum(value, digits)}
        disabled={disabled}
        aria-label={ariaLabel}
        onFocus={(e) => {
          setFocused(true);
          setText(formatNum(value, digits));
          e.currentTarget.select();
        }}
        onChange={(e) => {
          const nextRaw = e.target.value;
          setText(nextRaw);
          const parsed = Number.parseFloat(nextRaw.trim());
          if (Number.isFinite(parsed) && !nextRaw.endsWith('.') && nextRaw.trim() !== '-') {
            let clamped = parsed;
            if (min !== undefined && clamped < min) clamped = min;
            if (max !== undefined && clamped > max) clamped = max;
            onChange(clamped);
          }
        }}
        onBlur={() => {
          setFocused(false);
          commit(text);
        }}
        onKeyDown={handleKeyDown}
      />
      {suffix && <span className="wme-num-suffix wm-mono">{suffix}</span>}
    </div>
  );
}

interface KeyframeControlsProps {
  analysis: KeyframeAnalysis;
  layer: AmLayer;
  canEdit: boolean;
  onToggleKeyframe: () => void;
  onSeek: (timeMs: number) => void;
  onOpenCurve?: () => void;
}

function KeyframeControls({
  analysis,
  layer,
  canEdit,
  onToggleKeyframe,
  onSeek,
  onOpenCurve,
}: KeyframeControlsProps) {
  const duration = layer.endTime - layer.startTime;
  const seekToKfT = (kfT: number) => {
    const targetMs = layer.startTime + kfT * duration;
    onSeek(Math.max(0, targetMs));
  };

  const hasCustomCurve = Boolean(
    analysis.interval &&
      analysis.interval.currentEasing &&
      analysis.interval.currentEasing.trim() !== 'linear',
  );

  return (
    <div className="wme-kf-cluster">
      {analysis.hasKeyframes && (
        <button
          type="button"
          className="wme-kf-btn"
          disabled={analysis.prevKfT === null}
          onClick={() => analysis.prevKfT !== null && seekToKfT(analysis.prevKfT)}
          title="Jump to previous keyframe"
          aria-label="Previous keyframe"
        >
          <ChevronLeftIcon size={10} />
        </button>
      )}

      <button
        type="button"
        className={`wme-kf-btn wme-kf-diamond-btn ${
          analysis.isAtKf ? 'is-at-kf' : analysis.hasKeyframes ? 'is-keyed' : ''
        }`}
        disabled={!canEdit}
        onClick={onToggleKeyframe}
        title={
          analysis.isAtKf
            ? 'Remove keyframe at playhead'
            : analysis.hasKeyframes
              ? 'Add keyframe at playhead'
              : 'Enable keyframing at playhead'
        }
        aria-label="Toggle keyframe"
      >
        <KeyframeIcon size={10} />
      </button>

      {analysis.hasKeyframes && (
        <button
          type="button"
          className="wme-kf-btn"
          disabled={analysis.nextKfT === null}
          onClick={() => analysis.nextKfT !== null && seekToKfT(analysis.nextKfT)}
          title="Jump to next keyframe"
          aria-label="Next keyframe"
        >
          <ChevronRightIcon size={10} />
        </button>
      )}

      {onOpenCurve && analysis.interval && (
        <button
          type="button"
          className={`wme-kf-btn wme-kf-curve-btn ${hasCustomCurve ? 'has-custom-curve' : ''}`}
          disabled={!canEdit}
          onClick={onOpenCurve}
          title={`Edit easing curve (${analysis.interval.currentEasing})`}
          aria-label="Edit easing curve"
        >
          <CurveIcon size={11} />
        </button>
      )}
    </div>
  );
}

interface ColorControlProps {
  color: SolidColor;
  disabled?: boolean;
  onChange: (next: SolidColor) => void;
  ariaLabel?: string;
}

function ColorControl({ color, disabled, onChange, ariaLabel }: ColorControlProps) {
  const alphaPct = Math.round(clamp(color.a, 0, 1) * 100);
  return (
    <div className="wme-color-row">
      <div className="wme-color-picker-wrap" title="Pick color">
        <div
          className="wme-color-preview-fill"
          style={{ background: solidColorToCss(color) }}
        />
        <input
          type="color"
          className="wme-color-native"
          disabled={disabled}
          value={solidColorToRgbHex(color)}
          aria-label={ariaLabel ?? 'Color picker'}
          onChange={(e) => {
            const rgb = parseAmColor(e.target.value, color);
            onChange({ r: rgb.r, g: rgb.g, b: rgb.b, a: color.a });
          }}
        />
      </div>

      <span className="wme-hex-badge wm-mono">{colorToHex(color)}</span>

      <div className="wme-alpha-wrap">
        <input
          type="range"
          className="wme-range"
          min={0}
          max={100}
          step={1}
          disabled={disabled}
          value={alphaPct}
          aria-label={`${ariaLabel ?? 'Color'} opacity`}
          onChange={(e) => {
            const a = clamp(Number(e.target.value) / 100, 0, 1);
            onChange({ ...color, a });
          }}
        />
        <span className="wme-alpha-pct wm-mono">{alphaPct}%</span>
      </div>
    </div>
  );
}

export function LayerInspector({
  project,
  catalog,
  layerStates,
  currentTimeMs,
  selectedLayerId,
  hiddenOverrides,
  onSelectLayer,
  onToggleVisibility,
  onSeek,
  editor,
  panelMode = 'full',
  includeEffectsInProperties = true,
}: LayerInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('layers');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedEffects, setExpandedEffects] = useState<Record<string, boolean>>({});
  const [scaleLocked, setScaleLocked] = useState(true);
  const effectiveTab: InspectorTab =
    panelMode === 'layers' ? 'layers' : panelMode === 'full' ? activeTab : 'inspector';
  const showPropertiesSections = panelMode !== 'effects';
  const showEffectsSection =
    panelMode === 'effects' || panelMode === 'full' || includeEffectsInProperties;
  const [copiedFxKey, setCopiedFxKey] = useState<string | null>(null);

  const prevSelectedLayerIdRef = useRef<string | null>(null);
  const prevEffectCountRef = useRef<number>(0);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const copiedFxTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedFxTimerRef.current !== null) {
        window.clearTimeout(copiedFxTimerRef.current);
      }
    };
  }, []);

  const catalogById = useMemo(() => {
    const map = new Map<string, EffectCatalogEntry>();
    if (!catalog) return map;
    for (const entry of catalog.effects) {
      map.set(entry.id, entry);
    }
    return map;
  }, [catalog]);

  const layerStateById = useMemo(() => {
    const map = new Map<string, LayerRenderState>();
    for (const st of layerStates) {
      map.set(st.id, st);
    }
    return map;
  }, [layerStates]);

  // Top-to-bottom AM stacking order = reversed XML order
  const reversedLayers = useMemo(() => {
    if (!project) return [];
    return [...project.layers].reverse();
  }, [project]);

  const layerIndexInProject = useMemo(() => {
    const map = new Map<string, number>();
    if (!project) return map;
    project.layers.forEach((l, i) => map.set(l.id, i));
    return map;
  }, [project]);

  const filteredLayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return reversedLayers;
    return reversedLayers.filter((layer) => {
      const label = (layer.label ?? '').toLowerCase();
      const id = layer.id.toLowerCase();
      const tag = layer.tag.toLowerCase();
      const blend = (layer.blending ?? '').toLowerCase();
      const hasEffectMatch = layer.effects.some((fx) => fx.id.toLowerCase().includes(q));
      return (
        label.includes(q) ||
        id.includes(q) ||
        tag.includes(q) ||
        blend.includes(q) ||
        hasEffectMatch
      );
    });
  }, [reversedLayers, searchQuery]);

  const selectedLayer = useMemo(() => {
    if (!project || !selectedLayerId) return null;
    return project.layers.find((l) => l.id === selectedLayerId) ?? null;
  }, [project, selectedLayerId]);

  const selectedEffectsCount = selectedLayer?.effects.length ?? 0;

  // Auto-expand first two effects ONLY when switching selectedLayerId,
  // and auto-expand newly appended effect when adding an effect on the same layer.
  useEffect(() => {
    if (!selectedLayer) {
      prevSelectedLayerIdRef.current = null;
      prevEffectCountRef.current = 0;
      setExpandedEffects({});
      return;
    }

    if (prevSelectedLayerIdRef.current !== selectedLayer.id) {
      const next: Record<string, boolean> = {};
      selectedLayer.effects.forEach((fx, idx) => {
        next[`${selectedLayer.id}:${idx}:${fx.id}`] = idx < 2;
      });
      setExpandedEffects(next);
      prevSelectedLayerIdRef.current = selectedLayer.id;
      prevEffectCountRef.current = selectedLayer.effects.length;
      return;
    }

    if (selectedLayer.effects.length > prevEffectCountRef.current) {
      const lastIdx = selectedLayer.effects.length - 1;
      const lastFx = selectedLayer.effects[lastIdx];
      if (lastFx) {
        setExpandedEffects((prev) => ({
          ...prev,
          [`${selectedLayer.id}:${lastIdx}:${lastFx.id}`]: true,
        }));
      }
    }
    prevEffectCountRef.current = selectedLayer.effects.length;
  }, [selectedLayerId, selectedEffectsCount, selectedLayer]);

  const activeLayerCount = useMemo(() => {
    if (!project) return 0;
    let count = 0;
    for (const layer of project.layers) {
      const st = layerStateById.get(layer.id);
      const isActive = st
        ? st.active
        : currentTimeMs >= layer.startTime && currentTimeMs < layer.endTime;
      if (isActive) count += 1;
    }
    return count;
  }, [project, layerStateById, currentTimeMs]);

  const selectedState = selectedLayer ? layerStateById.get(selectedLayer.id) : undefined;
  const layerT = selectedLayer ? layerFractionalTime(selectedLayer, currentTimeMs) : 0;
  // Always evaluate the layer's own local keyable transform (avoids double-applying parent or script offsets on edit)
  const evaluatedTransform: AmEvaluatedTransform | null = useMemo(() => {
    if (!selectedLayer || !project) return null;
    return evaluateTransform(selectedLayer.transform, layerT, project.scene);
  }, [selectedLayer, project, layerT]);

  const canEdit = Boolean(editor);

  const resolveEffectName = (effectId: string): string => {
    const entry = catalogById.get(effectId);
    return (
      (entry?.name && entry.name.toLowerCase() !== 'name' ? entry.name : null) ||
      formatShortEffectId(effectId)
    );
  };

  const copiedEffect = editor?.copiedEffect ?? null;
  const copiedEffectName = copiedEffect ? resolveEffectName(copiedEffect.id) : null;

  const handleCopyEffect = (effect: AmEffect, fxKey: string) => {
    editor?.copyEffect?.(effect);
    setCopiedFxKey(fxKey);
    if (copiedFxTimerRef.current !== null) {
      window.clearTimeout(copiedFxTimerRef.current);
    }
    copiedFxTimerRef.current = window.setTimeout(() => {
      setCopiedFxKey(null);
      copiedFxTimerRef.current = null;
    }, 1200);
  };

  const toggleEffectExpanded = (key: string) => {
    setExpandedEffects((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const openTransformCurve = (
    layer: AmLayer,
    prop: TransformPropName,
    displayLabel: string,
    analysis: KeyframeAnalysis,
  ) => {
    if (!editor || !analysis.interval) return;
    const target: CurveEditorTarget = {
      layerId: layer.id,
      label: `${layer.label || `#${layer.id}`} · ${displayLabel}`,
      targetKind: 'transform',
      propName: prop,
      kfIndex: analysis.interval.afterIndex,
      currentEasing: analysis.interval.currentEasing,
      prevKfT: analysis.interval.prevT,
      nextKfT: analysis.interval.nextT,
    };
    editor.openCurveEditor(target);
  };

  const evaluatedFillColor = useMemo<SolidColor>(() => {
    if (!selectedLayer?.fillColor) {
      return { r: 0.25, g: 0.78, b: 0.65, a: 1 };
    }
    return evaluateKeyable(selectedLayer.fillColor, layerT);
  }, [selectedLayer, layerT]);

  const canSplitNow = Boolean(
    selectedLayer &&
      canEdit &&
      currentTimeMs > selectedLayer.startTime &&
      currentTimeMs < selectedLayer.endTime,
  );

  const renderEffectParamEditor = (
    layer: AmLayer,
    effect: AmEffect,
    fxIdx: number,
    friendlyEffectName: string,
    paramId: string,
    paramLabel: string,
    paramDef: EffectParamDef | undefined,
    existingProp: AmProperty | undefined,
  ) => {
    const rawType =
      existingProp?.rawType ||
      existingProp?.type ||
      (paramDef ? inferRawTypeFromCatalogParam(paramDef) : 'float');

    const evaluatedVal: AmPropertyValue = existingProp
      ? evaluateProperty(existingProp, layerT)
      : paramDef
        ? parseCatalogParamDefault(paramDef)
        : 0;

    const keyframes = existingProp?.keyframes ?? [];
    const kfAnalysis = analyzeKeyframes(keyframes, layerT);
    const txKey = `fx:${layer.id}:${fxIdx}:${paramId}`;

    const commitParam = (nextVal: AmPropertyValue) => {
      editor?.updateEffectParam(layer.id, fxIdx, paramId, rawType, nextVal, txKey);
    };

    const handleToggleKf = () => {
      editor?.toggleEffectParamKeyframe(layer.id, fxIdx, paramId, rawType, evaluatedVal);
    };

    const handleOpenCurve = kfAnalysis.interval
      ? () => {
          if (!editor || !kfAnalysis.interval) return;
          editor.openCurveEditor({
            layerId: layer.id,
            label: `${friendlyEffectName} · ${paramLabel}`,
            targetKind: 'effect',
            propName: paramId,
            effectIndex: fxIdx,
            kfIndex: kfAnalysis.interval.afterIndex,
            currentEasing: kfAnalysis.interval.currentEasing,
            prevKfT: kfAnalysis.interval.prevT,
            nextKfT: kfAnalysis.interval.nextT,
          });
        }
      : undefined;

    const kind = paramDef?.kind;
    const propType = existingProp?.type;

    const renderControl = () => {
      // 1. Boolean switch
      if (kind === 'switch' || (!kind && propType === 'bool')) {
        const checked = Boolean(evaluatedVal);
        return (
          <div className="wme-switch-row">
            <span className="wm-mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              {checked ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={checked}
              aria-label={paramLabel}
              className={`wme-switch ${checked ? 'is-on' : ''}`}
              disabled={!canEdit}
              onClick={() => commitParam(!checked)}
            >
              <span className="wme-switch-thumb" />
            </button>
          </div>
        );
      }

      // 2. Selector dropdown
      if (kind === 'selector' && paramDef?.choices && paramDef.choices.length > 0) {
        const curInt =
          typeof evaluatedVal === 'number'
            ? Math.round(evaluatedVal)
            : Number.parseInt(String(evaluatedVal), 10) || 0;
        return (
          <select
            className="wme-select"
            disabled={!canEdit}
            value={String(curInt)}
            aria-label={paramLabel}
            onChange={(e) => {
              const parsed = Number.parseInt(e.target.value, 10);
              commitParam(Number.isFinite(parsed) ? parsed : 0);
            }}
          >
            {paramDef.choices.map((choice, cIdx) => {
              const val = choice.value ?? String(cIdx);
              const label = choice.label || val;
              return (
                <option key={`${val}-${cIdx}`} value={val}>
                  {label}
                </option>
              );
            })}
          </select>
        );
      }

      // 3. Color picker + alpha
      if (kind === 'color' || (!kind && propType === 'color')) {
        const col: SolidColor = isSolidColor(evaluatedVal) ? evaluatedVal : { ...SOLID_WHITE };
        return (
          <ColorControl
            color={col}
            disabled={!canEdit}
            ariaLabel={paramLabel}
            onChange={(nextCol) => commitParam(nextCol)}
          />
        );
      }

      // 4. Vec2 / Point
      if (kind === 'point' || (!kind && propType === 'vec2')) {
        const v: Vec2 = isVec2(evaluatedVal) ? evaluatedVal : { x: 0, y: 0 };
        const step = parseFirstFinite(paramDef?.step) ?? 0.05;
        return (
          <div className="wme-vec-row wme-vec-2">
            <NumericInput
              axis="X"
              value={v.x}
              step={step}
              digits={3}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} X`}
              onChange={(x) => commitParam({ x, y: v.y })}
            />
            <NumericInput
              axis="Y"
              value={v.y}
              step={step}
              digits={3}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} Y`}
              onChange={(y) => commitParam({ x: v.x, y })}
            />
          </div>
        );
      }

      // 5. Vec3 / XYZ / Hue-Disc
      if (kind === 'xyz' || kind === 'hue-disc' || (!kind && propType === 'vec3')) {
        const v: Vec3 = isVec3(evaluatedVal)
          ? evaluatedVal
          : kind === 'hue-disc'
            ? { x: 0, y: 1, z: 0 }
            : { x: 0, y: 0, z: 0 };
        const step = parseFirstFinite(paramDef?.step) ?? (kind === 'hue-disc' ? 0.05 : 1);
        return (
          <div className="wme-vec-row wme-vec-3">
            <NumericInput
              axis="X"
              value={v.x}
              step={step}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} X`}
              onChange={(x) => commitParam({ x, y: v.y, z: v.z })}
            />
            <NumericInput
              axis="Y"
              value={v.y}
              step={step}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} Y`}
              onChange={(y) => commitParam({ x: v.x, y, z: v.z })}
            />
            <NumericInput
              axis="Z"
              value={v.z}
              step={step}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} Z`}
              onChange={(z) => commitParam({ x: v.x, y: v.y, z })}
            />
          </div>
        );
      }

      // 6. Vec4 / Quaternion / Orient
      if (kind === 'orient' || (!kind && (propType === 'vec4' || propType === 'quat'))) {
        const q: Quaternion = isVec4(evaluatedVal)
          ? evaluatedVal
          : { x: 0, y: 0, z: 0, w: 1 };
        return (
          <div className="wme-vec-row wme-vec-4">
            <NumericInput
              axis="X"
              value={q.x}
              step={0.05}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} X`}
              onChange={(x) => commitParam({ ...q, x })}
            />
            <NumericInput
              axis="Y"
              value={q.y}
              step={0.05}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} Y`}
              onChange={(y) => commitParam({ ...q, y })}
            />
            <NumericInput
              axis="Z"
              value={q.z}
              step={0.05}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} Z`}
              onChange={(z) => commitParam({ ...q, z })}
            />
            <NumericInput
              axis="W"
              value={q.w}
              step={0.05}
              digits={2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} W`}
              onChange={(w) => commitParam({ ...q, w })}
            />
          </div>
        );
      }

      // 7. Numeric slider / spinner / float / int
      if (
        kind === 'slider' ||
        kind === 'spinner' ||
        kind === 'float' ||
        kind === 'selector' ||
        typeof evaluatedVal === 'number' ||
        propType === 'float' ||
        propType === 'int'
      ) {
        const numVal = typeof evaluatedVal === 'number' && Number.isFinite(evaluatedVal) ? evaluatedVal : 0;
        const isInt =
          paramDef?.type === 'integer' ||
          kind === 'selector' ||
          rawType.toLowerCase() === 'int' ||
          propType === 'int';
        const { min, max, step } = resolveSliderBounds(paramDef, numVal, isInt);
        const clampedSliderVal = clamp(numVal, min, max);

        return (
          <div className="wme-slider-row">
            <input
              type="range"
              className="wme-range"
              min={min}
              max={max}
              step={step}
              disabled={!canEdit}
              value={clampedSliderVal}
              aria-label={paramLabel}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) {
                  commitParam(isInt ? Math.round(n) : n);
                }
              }}
            />
            <NumericInput
              value={numVal}
              step={step}
              digits={isInt ? 0 : step < 0.05 ? 3 : 2}
              disabled={!canEdit}
              ariaLabel={`${paramLabel} value`}
              onChange={(n) => commitParam(isInt ? Math.round(n) : n)}
            />
          </div>
        );
      }

      // 8. String property
      if (typeof evaluatedVal === 'string' || propType === 'string') {
        return (
          <input
            type="text"
            className="wme-text-input wm-mono"
            disabled={!canEdit}
            value={String(evaluatedVal ?? '')}
            aria-label={paramLabel}
            onChange={(e) => commitParam(e.target.value)}
          />
        );
      }

      // Fallback readonly formatted value (e.g. gradient/path)
      return (
        <span className="wm-mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
          {formatPropertyValue(evaluatedVal)}
        </span>
      );
    };

    return (
      <div key={`${effect.id}:${paramId}`} className="wme-prop-block">
        <div className="wme-prop-top">
          <div className="wme-prop-label-wrap">
            <span className="wme-prop-label" title={`${paramLabel} (${paramId})`}>
              {paramLabel}
            </span>
            {paramDef?.type &&
              !paramLabel.toLowerCase().includes(paramDef.type.toLowerCase()) && (
                <span className="wme-prop-unit wm-mono">{paramDef.type}</span>
              )}
          </div>
          <KeyframeControls
            analysis={kfAnalysis}
            layer={layer}
            canEdit={canEdit}
            onToggleKeyframe={handleToggleKf}
            onSeek={onSeek}
            onOpenCurve={handleOpenCurve}
          />
        </div>
        {renderControl()}
      </div>
    );
  };

  return (
    <aside className="wm-inspector-pane">
      {panelMode === 'full' && (
        <div className="wm-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'layers'}
            className={`wm-tab ${activeTab === 'layers' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('layers')}
          >
            Layers
            {project && (
              <span className="wm-tab-count wm-mono">
                {activeLayerCount}/{project.layers.length}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'inspector'}
            className={`wm-tab ${activeTab === 'inspector' ? 'is-active' : ''}`}
            onClick={() => setActiveTab('inspector')}
          >
            Inspector
            {selectedLayer && selectedLayer.effects.length > 0 && (
              <span className="wm-tab-count wm-mono">{selectedLayer.effects.length} fx</span>
            )}
          </button>
        </div>
      )}

      {effectiveTab === 'layers' ? (
        <>
          {project && (
            <>
              <div
                className="wme-add-bar"
                role="toolbar"
                aria-label="Add layer"
                style={
                  editor?.addMediaFilesAsLayers
                    ? { gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 3 }
                    : undefined
                }
              >
                {NEW_LAYER_BUTTONS.map((item) => (
                  <button
                    key={item.preset}
                    type="button"
                    className="wme-add-btn"
                    style={
                      editor?.addMediaFilesAsLayers
                        ? { fontSize: 10, padding: '0 2px' }
                        : undefined
                    }
                    disabled={!canEdit}
                    title={item.title}
                    onClick={() => editor?.addLayer(item.preset)}
                  >
                    {item.label}
                  </button>
                ))}
                {editor?.addMediaFilesAsLayers && (
                  <button
                    type="button"
                    className="wme-add-btn"
                    style={{ fontSize: 10, padding: '0 2px' }}
                    disabled={!canEdit}
                    title="Upload image, video, or audio files as new layers"
                    onClick={() => mediaInputRef.current?.click()}
                  >
                    + Media
                  </button>
                )}
              </div>
              {editor?.addMediaFilesAsLayers && (
                <input
                  ref={mediaInputRef}
                  type="file"
                  multiple
                  accept="image/*,video/*,audio/*"
                  className="wm-hidden-input"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    e.target.value = '';
                    if (files.length > 0) {
                      void editor.addMediaFilesAsLayers?.(files);
                    }
                  }}
                />
              )}

              <div className="wm-layer-toolbar">
                <input
                  type="search"
                  className="wm-search-input"
                  placeholder="Filter layers, tags, or effect IDs…"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </>
          )}

          <div className="wm-panel-scroll">
            {!project ? (
              <div className="wm-panel-empty">
                No project loaded. Open an Alight Motion XML file to inspect its layer stack.
              </div>
            ) : filteredLayers.length === 0 ? (
              <div className="wm-panel-empty">
                {project.layers.length === 0
                  ? 'No layers yet. Use the + buttons above to add your first layer.'
                  : `No layers match "${searchQuery}".`}
              </div>
            ) : (
              <ul className="wm-layer-list">
                {filteredLayers.map((layer, idx) => {
                  const st = layerStateById.get(layer.id);
                  const hidden = isLayerHidden(layer, hiddenOverrides);
                  const activeNow =
                    !hidden &&
                    (st
                      ? st.active
                      : currentTimeMs >= layer.startTime && currentTimeMs < layer.endTime);
                  const selected = selectedLayerId === layer.id;
                  const fxCount = layer.effects.length || layer.effectIds.length;
                  const showBlend = Boolean(layer.blending && layer.blending !== 'normal');
                  const origIdx = layerIndexInProject.get(layer.id) ?? 0;
                  const isTop = origIdx >= project.layers.length - 1;
                  const isBottom = origIdx <= 0;

                  return (
                    <li
                      key={`${layer.id}-${idx}`}
                      className={`wm-layer-row ${activeNow ? 'is-active-now' : ''} ${selected ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''}`}
                      onClick={() => onSelectLayer(layer.id)}
                      onDoubleClick={() => {
                        if (layer.tag === 'embedScene' && editor?.enterEmbedScene) {
                          editor.enterEmbedScene(layer.id);
                          return;
                        }
                        onSelectLayer(layer.id);
                        setActiveTab('inspector');
                      }}
                    >
                      <div className="wm-layer-row-top">
                        <button
                          type="button"
                          className={`wm-eye-btn ${hidden ? 'is-off' : ''}`}
                          title={hidden ? 'Show layer' : 'Hide layer'}
                          aria-label={hidden ? 'Show layer' : 'Hide layer'}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleVisibility(layer);
                          }}
                          onDoubleClick={(e) => e.stopPropagation()}
                        >
                          {hidden ? (
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                              <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                              <line x1="1" y1="1" x2="23" y2="23" />
                            </svg>
                          ) : (
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          )}
                        </button>

                        <span className={`wm-tag ${getTagBadgeClass(layer.tag)}`}>
                          {layer.tag}
                        </span>

                        {activeNow && <span className="wm-active-dot" title="Active at playhead" />}

                        <span className="wm-layer-label" title={layer.label || `#${layer.id}`}>
                          {layer.label || `#${layer.id}`}
                        </span>

                        {canEdit && (
                          <div
                            className="wme-layer-actions"
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="wme-mini-btn"
                              disabled={isTop}
                              title="Move layer up"
                              aria-label="Move layer up"
                              onClick={() => editor?.reorderLayer(layer.id, 'up')}
                            >
                              <ArrowUpIcon size={11} />
                            </button>
                            <button
                              type="button"
                              className="wme-mini-btn"
                              disabled={isBottom}
                              title="Move layer down"
                              aria-label="Move layer down"
                              onClick={() => editor?.reorderLayer(layer.id, 'down')}
                            >
                              <ArrowDownIcon size={11} />
                            </button>
                            <button
                              type="button"
                              className="wme-mini-btn"
                              title="Duplicate layer"
                              aria-label="Duplicate layer"
                              onClick={() => editor?.duplicateLayer(layer.id)}
                            >
                              <DuplicateIcon size={11} />
                            </button>
                            <button
                              type="button"
                              className="wme-mini-btn is-danger"
                              title="Delete layer"
                              aria-label="Delete layer"
                              onClick={() => editor?.deleteLayer(layer.id)}
                            >
                              <CloseIcon size={11} />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="wm-layer-row-meta wm-mono">
                        <span>
                          {layer.startTime}–{layer.endTime}ms
                        </span>
                        {showBlend && <span className="wm-chip wm-chip-blend">{layer.blending}</span>}
                        {layer.clippingMask && <span className="wm-chip wm-chip-blend">mask</span>}
                        {fxCount > 0 && <span className="wm-chip wm-chip-fx">{fxCount} fx</span>}
                        {layer.parent && <span className="wm-chip">↳ #{layer.parent}</span>}
                        {layer.tag === 'embedScene' && layer.nestedScene && (
                          <span className="wm-chip">{layer.nestedScene.layers.length} layers</span>
                        )}
                        {layer.tag === 'embedScene' && editor?.enterEmbedScene && (
                          <button
                            type="button"
                            className="wme-mini-btn is-active"
                            style={{
                              marginLeft: 'auto',
                              height: 18,
                              padding: '0 6px',
                              fontSize: 10,
                              fontWeight: 600,
                              gap: 3,
                            }}
                            title="Open embedded group scene (or double-click row)"
                            aria-label={`Open group ${layer.label || layer.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              editor.enterEmbedScene?.(layer.id);
                            }}
                            onDoubleClick={(e) => e.stopPropagation()}
                          >
                            ↳ Open
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      ) : (
        <div className="wm-panel-scroll">
          {!project || !selectedLayer || !evaluatedTransform ? (
            <div className="wm-panel-empty">
              Select a layer from the <strong>Layers</strong> list or timeline to inspect and edit
              its transform, fill, text, keyframes, and effect stack.
            </div>
          ) : (
            <div className="wm-insp-stack">
              {panelMode === 'effects' && (
                <div className="wm-insp-head" style={{ padding: '7px 8px' }}>
                  <div className="wm-insp-head-top">
                    <span className={`wm-tag ${getTagBadgeClass(selectedLayer.tag)}`}>
                      {selectedLayer.tag}
                    </span>
                    <span className="wm-insp-title" style={{ flex: 1 }}>
                      {selectedLayer.label || `Layer #${selectedLayer.id}`}
                    </span>
                    <span className="wm-mono" style={{ fontSize: 10.5, color: 'var(--text-secondary)' }}>
                      {selectedLayer.effects.length} FX
                    </span>
                  </div>
                </div>
              )}

              {showPropertiesSections && (
                <>
              {/* Layer Identity & Metadata Header */}
              <div className="wm-insp-head">
                <div className="wm-insp-head-top">
                  <span className={`wm-tag ${getTagBadgeClass(selectedLayer.tag)}`}>
                    {selectedLayer.tag}
                  </span>
                  <input
                    type="text"
                    className="wme-label-input"
                    value={selectedLayer.label ?? ''}
                    placeholder={`Layer #${selectedLayer.id}`}
                    disabled={!canEdit}
                    aria-label="Layer label"
                    onChange={(e) =>
                      editor?.updateLayerMeta(
                        selectedLayer.id,
                        { label: e.target.value },
                        `meta:${selectedLayer.id}:label`,
                      )
                    }
                  />
                  <button
                    type="button"
                    className="wm-btn wm-btn-sm"
                    onClick={() => onToggleVisibility(selectedLayer)}
                    title={isLayerHidden(selectedLayer, hiddenOverrides) ? 'Show layer' : 'Hide layer'}
                  >
                    {isLayerHidden(selectedLayer, hiddenOverrides) ? 'Hidden' : 'Visible'}
                  </button>
                </div>

                <div className="wm-insp-sub wm-mono">
                  <span>ID #{selectedLayer.id}</span>
                  <span>
                    {selectedState?.active ??
                    (currentTimeMs >= selectedLayer.startTime && currentTimeMs < selectedLayer.endTime)
                      ? '● Active'
                      : '○ Inactive'}
                  </span>
                </div>

                {/* Quick Layer Actions */}
                <div className="wme-head-actions">
                  <button
                    type="button"
                    className="wm-btn wm-btn-sm"
                    disabled={!canSplitNow}
                    title={
                      canSplitNow
                        ? `Split layer at ${Math.round(currentTimeMs)} ms`
                        : 'Move playhead inside layer start/end to split'
                    }
                    onClick={() => editor?.splitLayerAtTime(selectedLayer.id, currentTimeMs)}
                  >
                    Split
                  </button>
                  <button
                    type="button"
                    className="wm-btn wm-btn-sm"
                    disabled={!canEdit}
                    onClick={() => editor?.duplicateLayer(selectedLayer.id)}
                  >
                    Duplicate
                  </button>
                  {selectedLayer.tag === 'embedScene' ? (
                    <>
                      {editor?.enterEmbedScene && (
                        <button
                          type="button"
                          className="wm-btn wm-btn-sm wm-btn-accent-outline"
                          disabled={!canEdit}
                          title="Open and edit layers inside this group"
                          onClick={() => editor.enterEmbedScene?.(selectedLayer.id)}
                        >
                          Edit Group
                        </button>
                      )}
                      {editor?.ungroupEmbedScene && (
                        <button
                          type="button"
                          className="wm-btn wm-btn-sm"
                          disabled={!canEdit || Boolean(selectedLayer.locked)}
                          title="Ungroup layers back into the parent scene"
                          onClick={() => editor.ungroupEmbedScene?.(selectedLayer.id)}
                        >
                          Ungroup
                        </button>
                      )}
                    </>
                  ) : (
                    !selectedLayer.locked &&
                    editor?.groupLayers && (
                      <button
                        type="button"
                        className="wm-btn wm-btn-sm"
                        disabled={!canEdit}
                        title="Group this layer into an embedded scene"
                        onClick={() => editor.groupLayers?.([selectedLayer.id])}
                      >
                        Group
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    className="wm-btn wm-btn-sm wm-btn-danger"
                    disabled={!canEdit}
                    onClick={() => editor?.deleteLayer(selectedLayer.id)}
                  >
                    Delete
                  </button>
                </div>

                {/* Blending & Parent */}
                <div className="wme-meta-grid">
                  <div className="wme-field">
                    <label className="wme-field-label" htmlFor="wme-blend-select">
                      Blend Mode
                    </label>
                    <select
                      id="wme-blend-select"
                      className="wme-select"
                      disabled={!canEdit}
                      value={selectedLayer.blending ?? 'normal'}
                      onChange={(e) =>
                        editor?.updateLayerMeta(selectedLayer.id, {
                          blending: e.target.value as AmBlendingMode,
                        })
                      }
                    >
                      {BLENDING_MODE_GROUPS.map((grp) => (
                        <optgroup key={grp.group} label={grp.group}>
                          {grp.modes.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </div>

                  <div className="wme-field">
                    <label className="wme-field-label" htmlFor="wme-parent-select">
                      Parent Layer
                    </label>
                    <select
                      id="wme-parent-select"
                      className="wme-select"
                      disabled={!canEdit}
                      value={selectedLayer.parent && selectedLayer.parent !== '0' ? selectedLayer.parent : ''}
                      onChange={(e) =>
                        editor?.updateLayerMeta(selectedLayer.id, {
                          parent: e.target.value,
                        })
                      }
                    >
                      <option value="">None</option>
                      {reversedLayers
                        .filter((l) => l.id !== selectedLayer.id)
                        .map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.label ? `${l.label} (#${l.id})` : `#${l.id} (${l.tag})`}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <label className="wme-checkbox-row">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(selectedLayer.clippingMask)}
                    onChange={(e) =>
                      editor?.updateLayerMeta(selectedLayer.id, {
                        clippingMask: e.target.checked,
                      })
                    }
                  />
                  <span>Clipping Mask</span>
                </label>
              </div>

              {/* Timing Section */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Timing</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className="wm-btn wm-btn-sm wm-btn-ghost"
                      onClick={() => onSeek(selectedLayer.startTime)}
                      title="Jump playhead to layer startTime"
                    >
                      In
                    </button>
                    <button
                      type="button"
                      className="wm-btn wm-btn-sm wm-btn-ghost"
                      onClick={() =>
                        onSeek(Math.max(selectedLayer.startTime, selectedLayer.endTime - 1))
                      }
                      title="Jump playhead to layer endTime"
                    >
                      Out
                    </button>
                  </div>
                </div>

                <div className="wme-prop-stack">
                  <div className="wme-vec-row wme-vec-2">
                    <div className="wme-field">
                      <span className="wme-field-label">Start (ms)</span>
                      <NumericInput
                        value={selectedLayer.startTime}
                        step={50}
                        min={0}
                        digits={0}
                        suffix="ms"
                        disabled={!canEdit}
                        ariaLabel="Layer start time"
                        onChange={(nextStart) => {
                          const clampedStart = Math.max(0, Math.round(nextStart));
                          const nextEnd = Math.max(clampedStart + 33, selectedLayer.endTime);
                          editor?.updateLayerTiming(
                            selectedLayer.id,
                            clampedStart,
                            nextEnd,
                            true,
                            `timing:${selectedLayer.id}`,
                          );
                        }}
                      />
                    </div>
                    <div className="wme-field">
                      <span className="wme-field-label">End (ms)</span>
                      <NumericInput
                        value={selectedLayer.endTime}
                        step={50}
                        min={selectedLayer.startTime + 33}
                        digits={0}
                        suffix="ms"
                        disabled={!canEdit}
                        ariaLabel="Layer end time"
                        onChange={(nextEnd) => {
                          const clampedEnd = Math.max(
                            selectedLayer.startTime + 33,
                            Math.round(nextEnd),
                          );
                          editor?.updateLayerTiming(
                            selectedLayer.id,
                            selectedLayer.startTime,
                            clampedEnd,
                            true,
                            `timing:${selectedLayer.id}`,
                          );
                        }}
                      />
                    </div>
                  </div>
                  <div className="wm-kv-row wm-mono" style={{ fontSize: 10.5 }}>
                    <span className="wm-kv-key">
                      Dur: {Math.max(0, selectedLayer.endTime - selectedLayer.startTime)} ms
                    </span>
                    <span className="wm-kv-val">Local t: {formatNum(layerT, 3)}</span>
                  </div>
                </div>
              </div>

              {/* Text Editor Card (shown when layer.tag === 'text') */}
              {selectedLayer.tag === 'text' && (
                <div className="wm-insp-section">
                  <div className="wm-insp-section-title">
                    <span>Text</span>
                    <span className="wm-mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                      {selectedLayer.text?.fontSize ?? 48}px
                    </span>
                  </div>

                  {(() => {
                    const textData = selectedLayer.text ?? {
                      content: '',
                      fontSize: 48,
                      font: 'googlefonts?name=Roboto',
                      wrapWidth: 0,
                      align: 'center' as AmTextAlign,
                    };
                    const activeFontPreset = matchFontPreset(textData.font, editor?.customFonts);

                    return (
                      <div className="wme-prop-stack">
                        <div className="wme-field">
                          <label className="wme-field-label" htmlFor="wme-text-content">
                            Content
                          </label>
                          <textarea
                            id="wme-text-content"
                            className="wme-textarea"
                            disabled={!canEdit}
                            value={textData.content}
                            placeholder="Enter text…"
                            onChange={(e) =>
                              editor?.updateLayerText(
                                selectedLayer.id,
                                { content: e.target.value },
                                `text:${selectedLayer.id}:content`,
                              )
                            }
                          />
                        </div>

                        <div className="wme-field">
                          <span className="wme-field-label">Font Size</span>
                          <div className="wme-slider-row">
                            <input
                              type="range"
                              className="wme-range"
                              min={8}
                              max={240}
                              step={1}
                              disabled={!canEdit}
                              value={clamp(textData.fontSize, 8, 240)}
                              aria-label="Font size slider"
                              onChange={(e) =>
                                editor?.updateLayerText(
                                  selectedLayer.id,
                                  { fontSize: Number(e.target.value) },
                                  `text:${selectedLayer.id}:fontSize`,
                                )
                              }
                            />
                            <NumericInput
                              value={textData.fontSize}
                              min={1}
                              max={1000}
                              step={1}
                              digits={0}
                              suffix="px"
                              disabled={!canEdit}
                              ariaLabel="Font size"
                              onChange={(fontSize) =>
                                editor?.updateLayerText(
                                  selectedLayer.id,
                                  { fontSize },
                                  `text:${selectedLayer.id}:fontSize`,
                                )
                              }
                            />
                          </div>
                        </div>

                        <div className="wme-field">
                          <label className="wme-field-label" htmlFor="wme-font-preset">
                            Font Family
                          </label>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <select
                              id="wme-font-preset"
                              className="wme-select"
                              style={{ flex: 1, minWidth: 0 }}
                              disabled={!canEdit}
                              value={activeFontPreset}
                              onChange={(e) => {
                                if (e.target.value !== '__custom__') {
                                  editor?.updateLayerText(selectedLayer.id, {
                                    font: e.target.value,
                                  });
                                }
                              }}
                            >
                              {editor?.customFonts && editor.customFonts.length > 0 && (
                                <optgroup label="Custom Fonts">
                                  {editor.customFonts.map((font) => (
                                    <option key={font.id} value={font.amFontUri}>
                                      {font.name}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label="Google Fonts">
                                {GOOGLE_FONT_PRESETS.map((fp) => (
                                  <option key={fp.uri} value={fp.uri}>
                                    {fp.label}
                                  </option>
                                ))}
                              </optgroup>
                              <option value="__custom__">Custom Font URI…</option>
                            </select>
                            {editor?.openFontManager && (
                              <button
                                type="button"
                                className="wm-btn wm-btn-sm"
                                style={{
                                  height: 26,
                                  padding: '0 7px',
                                  fontSize: 10.5,
                                  flexShrink: 0,
                                }}
                                disabled={!canEdit}
                                title="Upload or manage custom font files"
                                onClick={() => editor.openFontManager?.()}
                              >
                                Upload Font
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="wme-field">
                          <label className="wme-field-label" htmlFor="wme-font-uri">
                            Font URI
                          </label>
                          <input
                            id="wme-font-uri"
                            type="text"
                            className="wme-text-input wm-mono"
                            disabled={!canEdit}
                            value={textData.font}
                            placeholder="googlefonts?name=Roboto&weight=700"
                            spellCheck={false}
                            onChange={(e) =>
                              editor?.updateLayerText(
                                selectedLayer.id,
                                { font: e.target.value },
                                `text:${selectedLayer.id}:font`,
                              )
                            }
                          />
                        </div>

                        <div className="wme-meta-grid">
                          <div className="wme-field">
                            <span className="wme-field-label">Wrap Width</span>
                            <NumericInput
                              value={textData.wrapWidth}
                              min={0}
                              max={4096}
                              step={10}
                              digits={0}
                              suffix="px"
                              disabled={!canEdit}
                              ariaLabel="Wrap width"
                              onChange={(wrapWidth) =>
                                editor?.updateLayerText(
                                  selectedLayer.id,
                                  { wrapWidth: Math.max(0, wrapWidth) },
                                  `text:${selectedLayer.id}:wrapWidth`,
                                )
                              }
                            />
                          </div>

                          <div className="wme-field">
                            <span className="wme-field-label">Align</span>
                            <div className="wm-segmented" style={{ width: '100%' }}>
                              {TEXT_ALIGN_OPTIONS.map((opt) => (
                                <button
                                  key={opt.value}
                                  type="button"
                                  style={{ flex: 1 }}
                                  disabled={!canEdit}
                                  className={textData.align === opt.value ? 'is-active' : ''}
                                  onClick={() =>
                                    editor?.updateLayerText(selectedLayer.id, { align: opt.value })
                                  }
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Interactive Transform Card */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Transform</span>
                  <span className="wm-mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    {selectedLayer.parent && selectedLayer.parent !== '0' ? 'Local (Parented)' : 'Local'}
                  </span>
                </div>

                {(() => {
                  const locKf = analyzeKeyframes(selectedLayer.transform.location.keyframes, layerT);
                  const pivKf = analyzeKeyframes(selectedLayer.transform.pivot.keyframes, layerT);
                  const rotKf = analyzeKeyframes(selectedLayer.transform.rotation.keyframes, layerT);
                  const sclKf = analyzeKeyframes(selectedLayer.transform.scale.keyframes, layerT);
                  const skwKf = analyzeKeyframes(selectedLayer.transform.skew.keyframes, layerT);
                  const opaKf = analyzeKeyframes(selectedLayer.transform.opacity.keyframes, layerT);

                  const loc = evaluatedTransform.location;
                  const piv = evaluatedTransform.pivot;
                  const rot = evaluatedTransform.rotation;
                  const scl = evaluatedTransform.scale;
                  const skw = evaluatedTransform.skew;
                  const opa = evaluatedTransform.opacity;

                  return (
                    <div className="wme-prop-stack">
                      {/* Location X / Y / Z */}
                      <div className="wme-prop-block">
                        <div className="wme-prop-top">
                          <span className="wme-prop-label">Location</span>
                          <KeyframeControls
                            analysis={locKf}
                            layer={selectedLayer}
                            canEdit={canEdit}
                            onSeek={onSeek}
                            onToggleKeyframe={() =>
                              editor?.toggleTransformKeyframe(selectedLayer.id, 'location', loc)
                            }
                            onOpenCurve={
                              locKf.interval
                                ? () => openTransformCurve(selectedLayer, 'location', 'Location', locKf)
                                : undefined
                            }
                          />
                        </div>
                        <div className="wme-vec-row wme-vec-3">
                          <NumericInput
                            axis="X"
                            value={loc.x}
                            step={1}
                            digits={1}
                            disabled={!canEdit}
                            ariaLabel="Location X"
                            onChange={(x) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'location',
                                { x, y: loc.y, z: loc.z },
                                `tr:${selectedLayer.id}:location`,
                              )
                            }
                          />
                          <NumericInput
                            axis="Y"
                            value={loc.y}
                            step={1}
                            digits={1}
                            disabled={!canEdit}
                            ariaLabel="Location Y"
                            onChange={(y) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'location',
                                { x: loc.x, y, z: loc.z },
                                `tr:${selectedLayer.id}:location`,
                              )
                            }
                          />
                          <NumericInput
                            axis="Z"
                            value={loc.z}
                            step={1}
                            digits={1}
                            disabled={!canEdit}
                            ariaLabel="Location Z"
                            onChange={(z) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'location',
                                { x: loc.x, y: loc.y, z },
                                `tr:${selectedLayer.id}:location`,
                              )
                            }
                          />
                        </div>
                      </div>

                      {/* Pivot X / Y */}
                      <div className="wme-prop-block">
                        <div className="wme-prop-top">
                          <span className="wme-prop-label">Pivot</span>
                          <KeyframeControls
                            analysis={pivKf}
                            layer={selectedLayer}
                            canEdit={canEdit}
                            onSeek={onSeek}
                            onToggleKeyframe={() =>
                              editor?.toggleTransformKeyframe(selectedLayer.id, 'pivot', piv)
                            }
                            onOpenCurve={
                              pivKf.interval
                                ? () => openTransformCurve(selectedLayer, 'pivot', 'Pivot', pivKf)
                                : undefined
                            }
                          />
                        </div>
                        <div className="wme-vec-row wme-vec-2">
                          <NumericInput
                            axis="X"
                            value={piv.x}
                            step={1}
                            digits={1}
                            disabled={!canEdit}
                            ariaLabel="Pivot X"
                            onChange={(x) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'pivot',
                                { x, y: piv.y },
                                `tr:${selectedLayer.id}:pivot`,
                              )
                            }
                          />
                          <NumericInput
                            axis="Y"
                            value={piv.y}
                            step={1}
                            digits={1}
                            disabled={!canEdit}
                            ariaLabel="Pivot Y"
                            onChange={(y) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'pivot',
                                { x: piv.x, y },
                                `tr:${selectedLayer.id}:pivot`,
                              )
                            }
                          />
                        </div>
                      </div>

                      {/* Rotation */}
                      <div className="wme-prop-block">
                        <div className="wme-prop-top">
                          <span className="wme-prop-label">Rotation</span>
                          <KeyframeControls
                            analysis={rotKf}
                            layer={selectedLayer}
                            canEdit={canEdit}
                            onSeek={onSeek}
                            onToggleKeyframe={() =>
                              editor?.toggleTransformKeyframe(selectedLayer.id, 'rotation', rot)
                            }
                            onOpenCurve={
                              rotKf.interval
                                ? () => openTransformCurve(selectedLayer, 'rotation', 'Rotation', rotKf)
                                : undefined
                            }
                          />
                        </div>
                        <div className="wme-slider-row">
                          <input
                            type="range"
                            className="wme-range"
                            min={-360}
                            max={360}
                            step={0.5}
                            disabled={!canEdit}
                            value={clamp(rot, -360, 360)}
                            aria-label="Rotation slider"
                            onChange={(e) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'rotation',
                                Number(e.target.value),
                                `tr:${selectedLayer.id}:rotation`,
                              )
                            }
                          />
                          <NumericInput
                            value={rot}
                            step={0.5}
                            digits={1}
                            suffix="°"
                            disabled={!canEdit}
                            ariaLabel="Rotation degrees"
                            onChange={(nextRot) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'rotation',
                                nextRot,
                                `tr:${selectedLayer.id}:rotation`,
                              )
                            }
                          />
                        </div>
                      </div>

                      {/* Scale X / Y + Lock */}
                      <div className="wme-prop-block">
                        <div className="wme-prop-top">
                          <span className="wme-prop-label">Scale</span>
                          <KeyframeControls
                            analysis={sclKf}
                            layer={selectedLayer}
                            canEdit={canEdit}
                            onSeek={onSeek}
                            onToggleKeyframe={() =>
                              editor?.toggleTransformKeyframe(selectedLayer.id, 'scale', scl)
                            }
                            onOpenCurve={
                              sclKf.interval
                                ? () => openTransformCurve(selectedLayer, 'scale', 'Scale', sclKf)
                                : undefined
                            }
                          />
                        </div>
                        <div className="wme-vec-row wme-vec-2-lock">
                          <NumericInput
                            axis="X"
                            value={scl.x}
                            step={0.05}
                            digits={3}
                            disabled={!canEdit}
                            ariaLabel="Scale X"
                            onChange={(x) => {
                              const nextY = scaleLocked
                                ? Math.abs(scl.x) > 1e-6
                                  ? scl.y * (x / scl.x)
                                  : x
                                : scl.y;
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'scale',
                                { x, y: nextY },
                                `tr:${selectedLayer.id}:scale`,
                              );
                            }}
                          />
                          <button
                            type="button"
                            className={`wme-lock-btn ${scaleLocked ? 'is-locked' : ''}`}
                            onClick={() => setScaleLocked((v) => !v)}
                            title={
                              scaleLocked
                                ? 'Proportional scale locked (click to unlock)'
                                : 'Proportional scale unlocked (click to lock)'
                            }
                            aria-pressed={scaleLocked}
                            aria-label="Lock proportional scale"
                          >
                            🔗
                          </button>
                          <NumericInput
                            axis="Y"
                            value={scl.y}
                            step={0.05}
                            digits={3}
                            disabled={!canEdit}
                            ariaLabel="Scale Y"
                            onChange={(y) => {
                              const nextX = scaleLocked
                                ? Math.abs(scl.y) > 1e-6
                                  ? scl.x * (y / scl.y)
                                  : y
                                : scl.x;
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'scale',
                                { x: nextX, y },
                                `tr:${selectedLayer.id}:scale`,
                              );
                            }}
                          />
                        </div>
                      </div>

                      {/* Skew X / Y */}
                      <div className="wme-prop-block">
                        <div className="wme-prop-top">
                          <span className="wme-prop-label">Skew</span>
                          <KeyframeControls
                            analysis={skwKf}
                            layer={selectedLayer}
                            canEdit={canEdit}
                            onSeek={onSeek}
                            onToggleKeyframe={() =>
                              editor?.toggleTransformKeyframe(selectedLayer.id, 'skew', skw)
                            }
                            onOpenCurve={
                              skwKf.interval
                                ? () => openTransformCurve(selectedLayer, 'skew', 'Skew', skwKf)
                                : undefined
                            }
                          />
                        </div>
                        <div className="wme-vec-row wme-vec-2">
                          <NumericInput
                            axis="X"
                            value={skw.x}
                            step={0.5}
                            digits={2}
                            disabled={!canEdit}
                            ariaLabel="Skew X"
                            onChange={(x) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'skew',
                                { x, y: skw.y },
                                `tr:${selectedLayer.id}:skew`,
                              )
                            }
                          />
                          <NumericInput
                            axis="Y"
                            value={skw.y}
                            step={0.5}
                            digits={2}
                            disabled={!canEdit}
                            ariaLabel="Skew Y"
                            onChange={(y) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'skew',
                                { x: skw.x, y },
                                `tr:${selectedLayer.id}:skew`,
                              )
                            }
                          />
                        </div>
                      </div>

                      {/* Opacity */}
                      <div className="wme-prop-block">
                        <div className="wme-prop-top">
                          <span className="wme-prop-label">Opacity</span>
                          <KeyframeControls
                            analysis={opaKf}
                            layer={selectedLayer}
                            canEdit={canEdit}
                            onSeek={onSeek}
                            onToggleKeyframe={() =>
                              editor?.toggleTransformKeyframe(selectedLayer.id, 'opacity', opa)
                            }
                            onOpenCurve={
                              opaKf.interval
                                ? () => openTransformCurve(selectedLayer, 'opacity', 'Opacity', opaKf)
                                : undefined
                            }
                          />
                        </div>
                        <div className="wme-slider-row">
                          <input
                            type="range"
                            className="wme-range"
                            min={0}
                            max={100}
                            step={1}
                            disabled={!canEdit}
                            value={Math.round(clamp(opa, 0, 1) * 100)}
                            aria-label="Opacity slider"
                            onChange={(e) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'opacity',
                                clamp(Number(e.target.value) / 100, 0, 1),
                                `tr:${selectedLayer.id}:opacity`,
                              )
                            }
                          />
                          <NumericInput
                            value={clamp(opa, 0, 1) * 100}
                            min={0}
                            max={100}
                            step={1}
                            digits={0}
                            suffix="%"
                            disabled={!canEdit}
                            ariaLabel="Opacity percent"
                            onChange={(pct) =>
                              editor?.updateTransformProp(
                                selectedLayer.id,
                                'opacity',
                                clamp(pct / 100, 0, 1),
                                `tr:${selectedLayer.id}:opacity`,
                              )
                            }
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Fill & Appearance Card */}
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Fill &amp; Appearance</span>
                  {selectedLayer.shapeType && (
                    <span className="wm-mono">{selectedLayer.shapeType}</span>
                  )}
                </div>

                {(() => {
                  const fillColorKf = analyzeKeyframes(
                    selectedLayer.fillColor?.keyframes ?? [],
                    layerT,
                  );
                  const currentFillType: AmFillType = selectedLayer.fillType ?? 'none';
                  const showColorPicker =
                    currentFillType === 'color' ||
                    selectedLayer.fillColor !== undefined ||
                    selectedLayer.tag === 'text';

                  return (
                    <div className="wme-prop-stack">
                      <div className="wme-field">
                        <label className="wme-field-label" htmlFor="wme-fill-type">
                          Fill Type
                        </label>
                        <select
                          id="wme-fill-type"
                          className="wme-select"
                          disabled={!canEdit}
                          value={currentFillType}
                          onChange={(e) =>
                            editor?.updateLayerMeta(selectedLayer.id, {
                              fillType: e.target.value as AmFillType,
                            })
                          }
                        >
                          {FILL_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                          {currentFillType === 'intrinsic' && (
                            <option value="intrinsic">Intrinsic</option>
                          )}
                        </select>
                      </div>

                      {showColorPicker && (
                        <div className="wme-prop-block">
                          <div className="wme-prop-top">
                            <span className="wme-prop-label">Fill Color</span>
                            <KeyframeControls
                              analysis={fillColorKf}
                              layer={selectedLayer}
                              canEdit={canEdit}
                              onSeek={onSeek}
                              onToggleKeyframe={() =>
                                editor?.toggleFillColorKeyframe(
                                  selectedLayer.id,
                                  evaluatedFillColor,
                                )
                              }
                            />
                          </div>
                          <ColorControl
                            color={evaluatedFillColor}
                            disabled={!canEdit}
                            ariaLabel="Fill Color"
                            onChange={(nextCol) =>
                              editor?.updateFillColor(
                                selectedLayer.id,
                                nextCol,
                                `fill:${selectedLayer.id}:color`,
                              )
                            }
                          />
                        </div>
                      )}

                      {selectedLayer.fillGradient && (
                        <div className="wme-field">
                          <span className="wme-field-label">
                            Gradient ({selectedLayer.fillGradient.type})
                          </span>
                          <div
                            className="wm-gradient-bar"
                            style={{
                              background: `linear-gradient(90deg, ${solidColorToCss(selectedLayer.fillGradient.startColor)}, ${solidColorToCss(selectedLayer.fillGradient.endColor)})`,
                            }}
                          />
                        </div>
                      )}

                      {currentFillType === 'media' && (
                        <div className="wme-field">
                          <span className="wme-field-label">Media Crop Mode</span>
                          <div className="wm-segmented" style={{ width: '100%' }}>
                            {MEDIA_CROP_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                style={{ flex: 1 }}
                                disabled={!canEdit}
                                className={
                                  (selectedLayer.mediaFillMode ?? 'fill') === opt.value
                                    ? 'is-active'
                                    : ''
                                }
                                onClick={() =>
                                  editor?.updateLayerMeta(selectedLayer.id, {
                                    mediaFillMode: opt.value,
                                  })
                                }
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selectedLayer.fillImage || selectedLayer.fillVideo || selectedLayer.src) && (
                        <div className="wm-kv-row wm-mono">
                          <span className="wm-kv-key">Media URI</span>
                          <span
                            className="wm-kv-val"
                            title={
                              selectedLayer.fillImage ?? selectedLayer.fillVideo ?? selectedLayer.src
                            }
                          >
                            {selectedLayer.fillImage ?? selectedLayer.fillVideo ?? selectedLayer.src}
                          </span>
                        </div>
                      )}

                      {selectedLayer.nestedScene && (
                        <div className="wm-kv-row wm-mono">
                          <span className="wm-kv-key">Nested Scene</span>
                          <span className="wm-kv-val">
                            {selectedLayer.nestedScene.layers.length} layers ·{' '}
                            {selectedLayer.nestedScene.scene.width}×
                            {selectedLayer.nestedScene.scene.height}
                          </span>
                        </div>
                      )}

                      {selectedLayer.camera && (
                        <div className="wm-kv-row wm-mono">
                          <span className="wm-kv-key">Camera</span>
                          <span className="wm-kv-val">
                            {selectedLayer.camera.type} · FOV{' '}
                            {formatNum(selectedLayer.camera.fov.value, 1)}°
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
                </>
              )}

              {/* Dynamic Effect Stack Card */}
              {showEffectsSection && (
              <div className="wm-insp-section">
                <div className="wm-insp-section-title">
                  <span>Effect Stack ({selectedLayer.effects.length})</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {selectedLayer.effects.length > 0 && (
                      <button
                        type="button"
                        className="wm-btn wm-btn-sm wm-btn-ghost"
                        style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                        onClick={() => {
                          const allOpen = selectedLayer.effects.every(
                            (fx, idx) => expandedEffects[`${selectedLayer.id}:${idx}:${fx.id}`],
                          );
                          const next: Record<string, boolean> = {};
                          selectedLayer.effects.forEach((fx, idx) => {
                            next[`${selectedLayer.id}:${idx}:${fx.id}`] = !allOpen;
                          });
                          setExpandedEffects(next);
                        }}
                      >
                        Toggle
                      </button>
                    )}
                    {editor?.pasteEffect && (
                      <button
                        type="button"
                        className={`wm-btn wm-btn-sm ${copiedEffect ? 'wm-btn-cyan' : 'wm-btn-ghost'}`}
                        style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                        disabled={!canEdit || !copiedEffect || Boolean(selectedLayer.locked)}
                        title={
                          selectedLayer.locked
                            ? copiedEffectName
                              ? `Layer is locked — cannot paste "${copiedEffectName}"`
                              : 'Layer is locked'
                            : copiedEffectName
                              ? `Paste "${copiedEffectName}"`
                              : 'Copy an effect first to paste'
                        }
                        onClick={() => editor.pasteEffect?.(selectedLayer.id)}
                      >
                        Paste FX
                      </button>
                    )}
                    <button
                      type="button"
                      className="wm-btn wm-btn-sm wm-btn-accent-outline"
                      style={{ height: 22, padding: '0 7px', fontSize: 10.5 }}
                      disabled={!canEdit || Boolean(selectedLayer.locked)}
                      onClick={() => editor?.openAddEffectModal(selectedLayer.id)}
                    >
                      + Add Effect
                    </button>
                  </div>
                </div>

                {selectedLayer.effects.length === 0 ? (
                  <div className="wm-panel-empty" style={{ padding: '16px 12px' }}>
                    No effects attached. Click <strong>+ Add Effect</strong> to browse the catalog.
                  </div>
                ) : (
                  <div className="wm-fx-list">
                    {selectedLayer.effects.map((effect, fxIdx) => {
                      const key = `${selectedLayer.id}:${fxIdx}:${effect.id}`;
                      const isOpen = Boolean(expandedEffects[key]);
                      const catalogEntry = catalogById.get(effect.id);
                      const friendlyName = resolveEffectName(effect.id);

                      const xmlProps = getEffectProperties(effect);
                      const xmlPropMap = new Map<string, AmProperty>();
                      for (const p of xmlProps) {
                        if (p.name) xmlPropMap.set(p.name, p);
                      }

                      const catalogParams = (catalogEntry?.params ?? []).filter(
                        (p) =>
                          Boolean(p.id) &&
                          p.kind !== 'texture' &&
                          p.kind !== 'tip' &&
                          p.kind !== 'section',
                      );
                      const renderedIds = new Set(catalogParams.map((p) => p.id));
                      const extraXmlProps = xmlProps.filter(
                        (p) => p.name && !renderedIds.has(p.name),
                      );

                      const keyedCount = xmlProps.filter(
                        (p) => p.keyed || p.keyframes.length > 0,
                      ).length;

                      return (
                        <div
                          key={key}
                          className={`wme-fx-card ${effect.hidden ? 'is-hidden' : ''}`}
                        >
                          <div className="wme-fx-head">
                            <button
                              type="button"
                              className="wme-fx-toggle-btn"
                              onClick={() => toggleEffectExpanded(key)}
                              aria-expanded={isOpen}
                            >
                              <svg
                                className={`wm-fx-chevron ${isOpen ? 'is-open' : ''}`}
                                width="12"
                                height="12"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <polyline points="9 18 15 12 9 6" />
                              </svg>
                              <span className="wm-fx-name" title={`${friendlyName} (${effect.id})`}>
                                {friendlyName}
                              </span>
                              {keyedCount > 0 && (
                                <span className="wm-chip wm-chip-kf wm-mono">
                                  <KeyframeIcon size={9} /> {keyedCount}
                                </span>
                              )}
                            </button>

                            <div className="wme-fx-actions">
                              <button
                                type="button"
                                className={`wme-mini-btn ${effect.hidden ? 'is-off' : ''}`}
                                disabled={!canEdit}
                                title={effect.hidden ? 'Enable effect' : 'Bypass/hide effect'}
                                aria-label={effect.hidden ? 'Enable effect' : 'Hide effect'}
                                onClick={() => editor?.toggleEffectHidden(selectedLayer.id, fxIdx)}
                              >
                                {effect.hidden ? (
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                                    <line x1="1" y1="1" x2="23" y2="23" />
                                  </svg>
                                ) : (
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                                    <circle cx="12" cy="12" r="3" />
                                  </svg>
                                )}
                              </button>

                              {editor?.copyEffect && (
                                <button
                                  type="button"
                                  className={`wme-mini-btn ${copiedFxKey === key ? 'is-active' : ''}`}
                                  disabled={!canEdit}
                                  title="Copy effect (including keyframes)"
                                  aria-label={`Copy ${friendlyName} effect`}
                                  onClick={() => handleCopyEffect(effect, key)}
                                >
                                  <svg
                                    width="12"
                                    height="12"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                  >
                                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                  </svg>
                                </button>
                              )}

                              <button
                                type="button"
                                className="wme-mini-btn"
                                disabled={!canEdit || fxIdx === 0}
                                title="Move effect up"
                                aria-label="Move effect up"
                                onClick={() =>
                                  editor?.reorderEffect(selectedLayer.id, fxIdx, fxIdx - 1)
                                }
                              >
                                <ArrowUpIcon size={11} />
                              </button>

                              <button
                                type="button"
                                className="wme-mini-btn"
                                disabled={!canEdit || fxIdx >= selectedLayer.effects.length - 1}
                                title="Move effect down"
                                aria-label="Move effect down"
                                onClick={() =>
                                  editor?.reorderEffect(selectedLayer.id, fxIdx, fxIdx + 1)
                                }
                              >
                                <ArrowDownIcon size={11} />
                              </button>

                              <button
                                type="button"
                                className="wme-mini-btn is-danger"
                                disabled={!canEdit}
                                title="Remove effect"
                                aria-label="Remove effect"
                                onClick={() => editor?.removeEffect(selectedLayer.id, fxIdx)}
                              >
                                <CloseIcon size={11} />
                              </button>
                            </div>
                          </div>

                          <div className="wm-fx-id wm-mono" title={effect.id}>
                            {effect.id}
                          </div>

                          {isOpen && (
                            <div className="wme-fx-body">
                              {catalogParams.length === 0 && extraXmlProps.length === 0 ? (
                                <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                                  No editable parameters
                                </span>
                              ) : (
                                <>
                                  {catalogParams.map((paramDef) =>
                                    renderEffectParamEditor(
                                      selectedLayer,
                                      effect,
                                      fxIdx,
                                      friendlyName,
                                      paramDef.id,
                                      paramDef.label || paramDef.id,
                                      paramDef,
                                      xmlPropMap.get(paramDef.id),
                                    ),
                                  )}

                                  {catalogParams.length > 0 && extraXmlProps.length > 0 && (
                                    <div className="wme-fx-divider" />
                                  )}

                                  {extraXmlProps.map((prop) =>
                                    renderEffectParamEditor(
                                      selectedLayer,
                                      effect,
                                      fxIdx,
                                      friendlyName,
                                      prop.name,
                                      prop.name,
                                      undefined,
                                      prop,
                                    ),
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
