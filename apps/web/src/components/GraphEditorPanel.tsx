import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { AmProject } from '@web-motion/am-core';
import type { ProjectEditorActions } from '../editorTypes.js';
import { curveTargets, layerKeyframeTracks, parseHalves, serializeHalves, type KeyRef } from '../timelineKeyframes.js';

interface Props {
  project: AmProject | null;
  /** Keyframes selected in the timeline. */
  selection: KeyRef[];
  editor: ProjectEditorActions;
}

type Curve = [number, number, number, number];

const BUILT_IN: { name: string; curve: Curve }[] = [
  { name: 'Linear', curve: [0, 0, 1, 1] },
  { name: 'Easy Ease', curve: [0.3333, 0, 0.6667, 1] },
  { name: 'Ease In', curve: [0.3333, 0, 1, 1] },
  { name: 'Ease Out', curve: [0, 0, 0.6667, 1] },
  { name: 'Sine', curve: [0.37, 0, 0.63, 1] },
  { name: 'Cubic', curve: [0.65, 0, 0.35, 1] },
  { name: 'Quint', curve: [0.83, 0, 0.17, 1] },
  { name: 'Expo', curve: [0.87, 0, 0.13, 1] },
  { name: 'Expo Out', curve: [0.16, 1, 0.3, 1] },
  { name: 'Expo In', curve: [0.7, 0, 0.84, 0] },
  { name: 'Back Out', curve: [0.34, 1.56, 0.64, 1] },
  { name: 'Back In', curve: [0.36, 0, 0.66, -0.56] },
  { name: 'Back', curve: [0.68, -0.6, 0.32, 1.6] },
];

const STORE_KEY = 'overshoot.easingPresets';
const loadSaved = (): { name: string; curve: Curve }[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter(p => Array.isArray(p?.curve) && p.curve.length === 4) : [];
  } catch {
    return [];
  }
};

const SIZE = 240;
const PAD = 16;
const round = (v: number) => Math.round(v * 100) / 100;

/** Thumbnail path of a curve inside a w×h box (y range -0.6..1.6 so overshoot fits). */
function thumbPath([x1, y1, x2, y2]: Curve, w: number, h: number): string {
  const X = (v: number) => v * w;
  const Y = (v: number) => h - ((v + 0.6) / 2.2) * h;
  return `M${X(0)},${Y(0)} C${X(x1)},${Y(y1)} ${X(x2)},${Y(y2)} ${X(1)},${Y(1)}`;
}

/**
 * Graph panel, modelled on easing panels such as Wavy / Flow: one normalized easing curve with two
 * handles, presets, and Apply onto the intervals between the keys selected in the timeline.
 */
export function GraphEditorPanel({ project, selection, editor }: Props) {
  const [curve, setCurve] = useState<Curve>([0.3333, 0, 0.6667, 1]);
  const [saved, setSaved] = useState(loadSaved);
  const [note, setNote] = useState('');
  const dragRange = useRef<{ min: number; max: number } | null>(null);

  const targets = useMemo(() => (project ? curveTargets(project, selection) : []), [project, selection]);

  // Value range of the editor: 0..1 plus any overshoot, frozen while a handle is dragged.
  const range = dragRange.current ?? {
    min: Math.min(0, curve[1], curve[3]) - 0.1,
    max: Math.max(1, curve[1], curve[3]) + 0.1,
  };
  const inner = SIZE - 2 * PAD;
  const unit = inner / (range.max - range.min);
  const height = 2 * PAD + unit * (range.max - range.min);
  const X = (u: number) => PAD + u * inner;
  const Y = (v: number) => PAD + (range.max - v) * unit;

  const apply = (next: Curve) => {
    if (!targets.length) {
      setNote('Select keyframes in the timeline first (2 neighbouring keys, or 1 key for the interval after it).');
      return;
    }
    const [x1, y1, x2, y2] = next;
    const easing = serializeHalves({ hold: false, custom: false, x1, y1, x2, y2 });
    const done = editor.editTimelineKeys(targets, { kind: 'easing', easing });
    setNote(done ? `Applied to ${targets.length} interval${targets.length > 1 ? 's' : ''}.` : 'The intervals already use this curve.');
  };

  const easingAt = (ref: KeyRef | undefined) => {
    const layer = ref && project?.layers.find(l => l.id === ref.layerId);
    const channel = layer && project && layerKeyframeTracks(layer, project.scene.totalTime).channels.find(c => c.id === ref!.channelId);
    const key = channel?.keyable.keyframes[ref!.index];
    return key ? parseHalves(key.easing) : null;
  };

  /** Show the curve of the selected intervals (the first one when they differ). */
  const readFromKeys = (quiet = false) => {
    const h = easingAt(targets[0]);
    if (!h) {
      if (!quiet) setNote('Select keyframes in the timeline to read their curve.');
      return;
    }
    if (h.hold || h.custom) {
      setNote(h.hold ? 'The selected interval is Hold and has no curve. Click a preset or Apply to replace it.' : 'The selected interval is not a bezier (e.g. elastic/bounce). Click a preset or Apply to replace it.');
      return;
    }
    setCurve([h.x1, h.y1, h.x2, h.y2]);
    const differs = targets.slice(1).some(ref => {
      const o = easingAt(ref);
      return !o || o.hold || o.custom || [o.x1 - h.x1, o.y1 - h.y1, o.x2 - h.x2, o.y2 - h.y2].some(d => Math.abs(d) > 1e-3);
    });
    setNote(differs ? 'The selected intervals have different curves; showing the first one.' : quiet ? '' : 'Curve read from the selected keys.');
  };

  // Selecting keys in the timeline shows their curve here.
  const targetsKey = targets.map(r => `${r.layerId}:${r.channelId}:${r.index}`).join('|');
  useEffect(() => {
    if (targets.length) readFromKeys(true);
    else setNote('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetsKey]);

  const startHandle = (e: PointerEvent<SVGCircleElement>, which: 0 | 1) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const svg = e.currentTarget.ownerSVGElement!;
    dragRange.current = range;
    const frozen = range;
    const move = (ev: globalThis.PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      const scale = SIZE / rect.width;
      const u = Math.max(0, Math.min(1, ((ev.clientX - rect.left) * scale - PAD) / inner));
      const v = Math.max(-2, Math.min(3, frozen.max - ((ev.clientY - rect.top) * scale - PAD) / unit));
      setCurve(c => (which === 0 ? [u, v, c[2], c[3]] : [c[0], c[1], u, v]));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      dragRange.current = null;
      setCurve(c => [...c] as Curve);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const savePreset = () => {
    const next = [...saved, { name: `Custom ${saved.length + 1}`, curve }];
    setSaved(next);
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  };
  const deletePreset = (index: number) => {
    const next = saved.filter((_, i) => i !== index);
    setSaved(next);
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  };

  const [x1, y1, x2, y2] = curve;
  const bezier = `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`;
  const presetButton = (p: { name: string; curve: Curve }, onDelete?: () => void) => (
    <button
      key={`${p.name}:${p.curve.join()}`}
      type="button"
      className="wm-ease-preset"
      title={`${p.name}: click to apply${onDelete ? ' · right-click to delete' : ''}`}
      onClick={() => { setCurve(p.curve); apply(p.curve); }}
      onContextMenu={onDelete ? (e) => { e.preventDefault(); onDelete(); } : undefined}
    >
      <svg width={44} height={30} viewBox="0 0 44 30" aria-hidden="true">
        <path d={thumbPath(p.curve, 44, 30)} />
      </svg>
      <span>{p.name}</span>
    </button>
  );

  return (
    <div className="wm-graph-panel">
      <div className="wm-ease-stage">
      {targets.length > 0 && <div className="wm-ease-status">{`${targets.length} interval${targets.length > 1 ? 's' : ''} selected`}</div>}
      {note && <div className="wm-ease-note">{note}</div>}
      <svg className="wm-ease-editor" viewBox={`0 0 ${SIZE} ${height}`} role="img" aria-label="Easing curve">
        <rect x={X(0)} y={Y(1)} width={inner} height={Y(0) - Y(1)} className="wm-ease-box" />
        {[0.25, 0.5, 0.75].map(g => (
          <g key={g} className="wm-ease-grid">
            <line x1={X(g)} x2={X(g)} y1={Y(1)} y2={Y(0)} />
            <line x1={X(0)} x2={X(1)} y1={Y(g)} y2={Y(g)} />
          </g>
        ))}
        <line className="wm-ease-arm" x1={X(0)} y1={Y(0)} x2={X(x1)} y2={Y(y1)} />
        <line className="wm-ease-arm" x1={X(1)} y1={Y(1)} x2={X(x2)} y2={Y(y2)} />
        <path className="wm-ease-curve" d={`M${X(0)},${Y(0)} C${X(x1)},${Y(y1)} ${X(x2)},${Y(y2)} ${X(1)},${Y(1)}`} />
        <circle className="wm-ease-end" cx={X(0)} cy={Y(0)} r={3.5} />
        <circle className="wm-ease-end" cx={X(1)} cy={Y(1)} r={3.5} />
        <circle className="wm-ease-handle" cx={X(x1)} cy={Y(y1)} r={6} onPointerDown={e => startHandle(e, 0)}>
          <title>Out handle: drag</title>
        </circle>
        <circle className="wm-ease-handle" cx={X(x2)} cy={Y(y2)} r={6} onPointerDown={e => startHandle(e, 1)}>
          <title>In handle: drag</title>
        </circle>
      </svg>
      </div>

      <div className="wm-ease-preview" aria-hidden="true">
        <span key={bezier} className="wm-ease-ball" style={{ animationTimingFunction: bezier }} />
      </div>
      <div className="wm-ease-values wm-mono">{`${round(x1)}, ${round(y1)}, ${round(x2)}, ${round(y2)}`}</div>

      <div className="wm-ease-actions">
        <button type="button" className="is-primary" onClick={() => apply(curve)} disabled={!targets.length}
          title="Apply the curve to the intervals between the selected keys">Apply</button>
        <button type="button" onClick={() => readFromKeys()} disabled={!targets.length} title="Read the curve from the selected keys">Get</button>
        <button type="button" onClick={() => setCurve([round(1 - x2), round(1 - y2), round(1 - x1), round(1 - y1)])}
          title="Flip ease in ↔ out">Flip</button>
        <button type="button" onClick={savePreset} title="Save this curve as a preset">Save</button>
      </div>
      <div className="wm-ease-presets">
        {BUILT_IN.map(p => presetButton(p))}
        {saved.map((p, i) => presetButton(p, () => deletePreset(i)))}
      </div>
    </div>
  );
}
