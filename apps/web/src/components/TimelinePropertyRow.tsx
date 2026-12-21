import { useMemo, useRef, type MouseEvent, type PointerEvent } from 'react';
import { frameNumberFromTime, type AmLayer } from '@web-motion/am-core';
import type { ProjectEditorActions } from '../editorTypes.js';
import {
  keyInterpolation,
  keyRefId,
  keyTimeMs,
  TIME_EPSILON_MS,
  type KeyframeChannel,
  type KeyInterp,
} from '../timelineKeyframes.js';
import { ChevronLeftIcon, ChevronRightIcon } from './AeIcons.js';

export interface KeyPointerHandlers {
  /** Pointer down on a keyframe: select it (Shift/Ctrl toggles) and start dragging the selection. */
  onKeyPointerDown: (event: PointerEvent<HTMLElement | SVGElement>, layer: AmLayer, channel: KeyframeChannel, index: number) => void;
  onKeyContextMenu: (event: MouseEvent<HTMLElement | SVGElement>, layer: AmLayer, channel: KeyframeChannel, index: number) => void;
  /** Click on the property name: select all its keys (Shift adds). */
  onSelectChannel: (layer: AmLayer, channel: KeyframeChannel, additive: boolean) => void;
}

interface Props extends KeyPointerHandlers {
  layer: AmLayer;
  channel: KeyframeChannel;
  editor: ProjectEditorActions;
  currentTimeMs: number;
  totalTime: number;
  fphs: number;
  onSeek: (ms: number) => void;
  selected: ReadonlySet<string>;
  /** Live offset of the selected keys while they are dragged. */
  dragDeltaMs: number;
}

// Left half of the After Effects keyframe icon (the in side); the out side is its mirror.
export const HALF_PATHS: Record<KeyInterp, string> = {
  linear: 'M6 0.8 L0.8 6 L6 11.2 Z',
  ease: 'M6 0.8 L1.6 0.8 L4.6 6 L1.6 11.2 L6 11.2 Z',
  hold: 'M6 1.6 L1.6 1.6 L1.6 10.4 L6 10.4 Z',
  bezier: 'M6 0.8 A5.2 5.2 0 0 0 6 11.2 Z',
};

const INTERP_LABEL: Record<KeyInterp, string> = { linear: 'Linear', ease: 'Easy Ease', hold: 'Hold', bezier: 'Bezier' };

function KeyIcon({ inSide, outSide }: { inSide: KeyInterp; outSide: KeyInterp }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d={HALF_PATHS[inSide]} />
      <path d={HALF_PATHS[outSide]} transform="matrix(-1 0 0 1 12 0)" />
    </svg>
  );
}

/** One twirled-down property row, like After Effects: keyframe navigator in the gutter, keys on the comp time axis. */
export function TimelinePropertyRow({
  layer, channel, editor, currentTimeMs, totalTime, fphs, onSeek, selected, dragDeltaMs,
  onKeyPointerDown, onKeyContextMenu, onSelectChannel,
}: Props) {
  const laneRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const keys = channel.keyable.keyframes;
  const points = useMemo(() => keys.map((key, index) => ({ index, ms: keyTimeMs(layer, key.t), t: key.t, interp: keyInterpolation(keys, index) }))
    .filter(p => Number.isFinite(p.ms)).sort((a, b) => a.t - b.t), [layer, keys]);
  const start = Math.max(0, layer.startTime);
  const end = Math.min(totalTime, layer.endTime);
  // Keys outside the clip still animate nothing visible but stay editable, as in After Effects.
  const visible = useMemo(() => points.filter(p => p.ms >= 0 && p.ms <= totalTime), [points, totalTime]);
  let at: typeof visible[number] | undefined;
  let previous: typeof at;
  let next: typeof at;
  for (const point of visible) {
    if (point.ms < currentTimeMs - TIME_EPSILON_MS) previous = point;
    else if (point.ms > currentTimeMs + TIME_EPSILON_MS) { next = point; break; }
    else at ??= point;
  }
  const canAdd = !layer.locked && start < end && currentTimeMs >= start && currentTimeMs <= end;
  const seekVisible = (ms: number) => {
    onSeek(ms);
    const lane = laneRef.current;
    const scroll = lane?.closest<HTMLElement>('.wm-timeline-scroll');
    if (!lane || !scroll || !labelRef.current) return;
    const rect = lane.getBoundingClientRect();
    const x = rect.left + rect.width * ms / totalTime;
    const left = labelRef.current.getBoundingClientRect().right + 10;
    const right = scroll.getBoundingClientRect().left + scroll.clientWidth - 10;
    if (x < left) scroll.scrollLeft += x - left;
    else if (x > right) scroll.scrollLeft += x - right;
  };
  const toggleKey = () => {
    if (at) editor.editTimelineKey(layer, channel, { kind: 'remove', index: at.index });
    else if (canAdd) editor.editTimelineKey(layer, channel, { kind: 'add', timeMs: currentTimeMs });
  };

  // Easing belongs to the end key. For the first key, edit its outgoing interval, as in Inspector.
  const openCurve = (key: typeof visible[number]) => {
    const before = points[points.findIndex(p => p.t >= key.t) - 1];
    const after = before ? key : points.find(p => p.t > key.t);
    if (!after || channel.kind === 'fill' || layer.locked) return;
    editor.openCurveEditor({
      layerId: layer.id, label: `${layer.label || layer.id} · ${channel.label}`, targetKind: channel.kind,
      propName: channel.propName, effectIndex: channel.kind === 'effect' ? channel.effectIndex : undefined,
      kfIndex: after.index, currentEasing: keys[after.index]?.easing ?? 'linear',
      prevKfT: (before || key).t, nextKfT: after.t,
    });
  };
  const frameLabel = (ms: number) => `Frame ${frameNumberFromTime(ms, fphs)} · ${Number(ms.toFixed(2))} ms`;

  return (
    <div className={`wm-track-row wm-prop-row${layer.locked ? ' is-locked' : ''}`}>
      <div className="wm-track-label wm-prop-row-label" ref={labelRef}>
        <span className="wm-prop-nav" role="group" aria-label={`${channel.label} keyframe navigator`}>
          <button type="button" aria-label="Previous keyframe" title="Go to previous keyframe" disabled={!previous} onClick={() => previous && seekVisible(previous.ms)}><ChevronLeftIcon size={9} /></button>
          <button type="button" className={`wm-prop-nav-key ${at ? 'is-on' : ''}`} disabled={at ? layer.locked : !canAdd}
            aria-label={at ? 'Remove keyframe at playhead' : 'Add keyframe at playhead'}
            title={layer.locked ? 'Layer is locked' : at ? 'Remove keyframe at playhead' : !canAdd ? 'Move the playhead inside the clip' : 'Add keyframe at playhead'}
            onClick={toggleKey}><span aria-hidden="true" /></button>
          <button type="button" aria-label="Next keyframe" title="Go to next keyframe" disabled={!next} onClick={() => next && seekVisible(next.ms)}><ChevronRightIcon size={9} /></button>
        </span>
        <button type="button" className="wm-track-name wm-prop-name" title={`${channel.label} · click to select its keyframes (Shift adds)`}
          onClick={e => onSelectChannel(layer, channel, e.shiftKey || e.ctrlKey || e.metaKey)}>
          {channel.label}
        </button>
        {visible.length > 0 && <span className="wm-kf-count wm-mono">{visible.length}</span>}
      </div>
      <div className="wm-kf-lane" ref={laneRef}>
        {visible.map(point => {
          const id = keyRefId({ layerId: layer.id, channelId: channel.id, index: point.index });
          const isSelected = selected.has(id);
          const ms = isSelected ? point.ms + dragDeltaMs : point.ms;
          const interp = `${INTERP_LABEL[point.interp.in]} in · ${INTERP_LABEL[point.interp.out]} out`;
          return <button type="button" key={id} data-key={id}
            className={`wm-kf-point ${isSelected ? 'is-selected' : ''} ${isSelected && dragDeltaMs ? 'is-dragging' : ''} ${point.ms < start || point.ms > end ? 'is-outside' : ''}`}
            style={{ left: `${100 * ms / totalTime}%` }} aria-label={`${channel.label} keyframe · ${frameLabel(ms)} · ${interp}`} aria-pressed={isSelected}
            title={`${channel.label} · ${frameLabel(ms)} · ${interp}${layer.locked ? ' · Locked' : '\nDrag to move · Shift/Ctrl+click: add to selection · Double-click: easing curve · Right-click: interpolation'}`}
            onPointerDown={e => onKeyPointerDown(e, layer, channel, point.index)}
            onContextMenu={e => onKeyContextMenu(e, layer, channel, point.index)}
            onDoubleClick={e => { e.stopPropagation(); openCurve(point); }}
          ><KeyIcon inSide={point.interp.in} outSide={point.interp.out} /></button>;
        })}
      </div>
    </div>
  );
}
