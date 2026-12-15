import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { frameNumberFromTime, type AmLayer } from '@web-motion/am-core';
import type { ProjectEditorActions } from '../editorTypes.js';
import { keyTimeMs, nudgedKeyTime, TIME_EPSILON_MS, type KeyframeChannel } from '../timelineKeyframes.js';
import { ChevronLeftIcon, ChevronRightIcon } from './AeIcons.js';

interface Props {
  layer: AmLayer;
  channels: KeyframeChannel[];
  channel: KeyframeChannel;
  editor: ProjectEditorActions;
  currentTimeMs: number;
  totalTime: number;
  fphs: number;
  zoom: number;
  onChannelChange: (id: string) => void;
  onSeek: (ms: number) => void;
}

interface KeyDrag {
  layer: AmLayer;
  channel: KeyframeChannel;
  index: number;
  pointerId: number;
  startX: number;
  framesPerPixel: number;
}

export function TimelineKeyframeLane({ layer, channels, channel, editor, currentTimeMs, totalTime, fphs, zoom, onChannelChange, onSeek }: Props) {
  const laneRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<KeyDrag | null>(null);
  const [preview, setPreview] = useState<{ drag: KeyDrag; ms: number } | null>(null);
  const live = preview?.drag.layer === layer && preview.drag.channel === channel ? preview : null;
  const points = useMemo(() => channel.keyable.keyframes.map((key, index) => ({ index, ms: keyTimeMs(layer, key.t), t: key.t }))
    .filter(p => Number.isFinite(p.ms)).sort((a, b) => a.t - b.t), [layer, channel]);
  const start = Math.max(0, layer.startTime);
  const end = Math.min(totalTime, layer.endTime);
  const visible = useMemo(() => points.filter(p => p.ms >= start && p.ms <= end), [points, start, end]);
  let at: typeof visible[number] | undefined;
  let previous: typeof at;
  let next: typeof at;
  for (const point of visible) {
    if (point.ms < currentTimeMs - TIME_EPSILON_MS) previous = point;
    else if (point.ms > currentTimeMs + TIME_EPSILON_MS) { next = point; break; }
    else at ??= point;
  }
  const canAdd = !layer.locked && start < end && currentTimeMs >= start && currentTimeMs <= end;
  const nudge = (index: number, steps: number) => nudgedKeyTime(layer, channel, index, steps, fphs, totalTime);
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
  const moveTo = (index: number, ms: number) => {
    if (editor.editTimelineKey(layer, channel, { kind: 'move', index, timeMs: ms })) seekVisible(ms);
  };
  const toggleKey = () => {
    if (at) editor.editTimelineKey(layer, channel, { kind: 'remove', index: at.index });
    else if (canAdd) editor.editTimelineKey(layer, channel, { kind: 'add', timeMs: currentTimeMs });
  };

  // Easing belongs to the end key. For the first key, edit its outgoing interval, as in Inspector.
  const atTime = at?.t;
  const before = atTime === undefined ? undefined : points[points.findIndex(p => p.t >= atTime) - 1];
  const after = atTime === undefined ? undefined : before ? at : points.find(p => p.t > atTime);
  const openCurve = () => {
    if (!at || !after || channel.kind === 'fill' || layer.locked) return;
    editor.openCurveEditor({
      layerId: layer.id, label: `${layer.label || layer.id} · ${channel.label}`, targetKind: channel.kind,
      propName: channel.propName, effectIndex: channel.kind === 'effect' ? channel.effectIndex : undefined,
      kfIndex: after.index, currentEasing: channel.keyable.keyframes[after.index]?.easing ?? 'linear',
      prevKfT: (before || at).t, nextKfT: after.t,
    });
  };

  const dragTime = (event: PointerEvent<HTMLButtonElement>, drag: KeyDrag) => {
    const dx = event.clientX - drag.startX;
    return nudge(drag.index, Math.abs(dx) < 3 ? 0 : Math.round(dx * drag.framesPerPixel));
  };
  const activeDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    return drag?.pointerId === event.pointerId && drag.layer === layer && drag.channel === channel ? drag : null;
  };
  const cancelDrag = (button: HTMLButtonElement) => {
    const drag = dragRef.current;
    dragRef.current = null;
    setPreview(null);
    if (drag && button.hasPointerCapture(drag.pointerId)) button.releasePointerCapture(drag.pointerId);
  };
  const frameLabel = (ms: number) => `Frame ${frameNumberFromTime(ms, fphs)} · ${Number(ms.toFixed(2))} ms`;
  const hint = layer.locked ? 'Locked · navigation only'
    : !canAdd ? 'Move the playhead inside the clip to add a key.'
    : !visible.length ? 'Add a key at the playhead to start animating.'
    : 'Drag a key or use ← / → to move it.';

  return (
    <section className={`wm-kf-editor${layer.locked ? ' is-locked' : ''}`} aria-label="Timeline keyframe editor" onKeyDown={e => { if (e.key === ' ') e.stopPropagation(); }}>
      <div className="wm-kf-tools" style={{ width: `${100 / zoom}%` }}>
        <label className="wm-kf-picker">
          <span>Property</span>
          <select aria-label="Keyframe property" value={channel.id} onChange={e => onChannelChange(e.target.value)}>
            {channels.map(ch => <option key={ch.id} value={ch.id}>{ch.label}{ch.keyable.keyframes.length ? ` (${ch.keyable.keyframes.length})` : ''}</option>)}
          </select>
        </label>
        <div className="wm-kf-actions" role="group" aria-label="Keyframe navigation and editing">
          <button type="button" className="wm-tl-tool-btn" aria-label="Previous property keyframe" title="Previous key on this property" disabled={!previous} onClick={() => previous && seekVisible(previous.ms)}><ChevronLeftIcon size={11} /></button>
          <button type="button" className={`wm-tl-tool-btn ${at ? 'is-danger' : 'is-accent'}`} disabled={at ? layer.locked : !canAdd}
            title={layer.locked ? 'Layer is locked' : at ? 'Remove this property keyframe' : !canAdd ? 'Move the playhead inside the clip' : 'Add a key with the current property value'}
            onClick={toggleKey}>{at ? 'Remove key' : 'Add key'}</button>
          <button type="button" className="wm-tl-tool-btn" aria-label="Next property keyframe" title="Next key on this property" disabled={!next} onClick={() => next && seekVisible(next.ms)}><ChevronRightIcon size={11} /></button>
        </div>
        <div className="wm-kf-actions" role="group" aria-label="Keyframe timing">
          {([-1, 1] as const).map(step => <button type="button" key={step} className="wm-tl-tool-btn wm-mono"
            title={`Move key one frame ${step < 0 ? 'earlier' : 'later'}`} disabled={!at || layer.locked || Math.abs(nudge(at.index, step) - at.ms) <= TIME_EPSILON_MS}
            onClick={() => at && moveTo(at.index, nudge(at.index, step))}>{step < 0 ? '−1f' : '+1f'}</button>)}
        </div>
        {channel.kind !== 'fill' && <button type="button" className="wm-tl-tool-btn" disabled={!after || layer.locked} title="Edit easing for the keyframe interval" onClick={openCurve}>Curve…</button>}
        <span className={`wm-kf-hint ${live ? 'is-live' : ''}`}>{live ? frameLabel(live.ms) : hint}</span>
      </div>
      <div className="wm-kf-row">
        <div className="wm-track-label wm-kf-row-label" ref={labelRef} title={layer.label || layer.id}>
          <span className="wm-track-name">{layer.label || `#${layer.id}`}</span>
          <span className="wm-kf-count wm-mono">{visible.length} {visible.length === 1 ? 'key' : 'keys'}</span>
        </div>
        <div className="wm-kf-lane" ref={laneRef} onPointerDown={e => {
          if (e.button !== 0 || !e.isPrimary) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width > 0) onSeek(Math.round(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * totalTime));
        }}>
          {end > start && <span className="wm-kf-span" style={{ left: `${100 * start / totalTime}%`, width: `${100 * (end - start) / totalTime}%` }} />}
          <span className="wm-kf-cursor" aria-hidden="true" style={{ left: `${100 * currentTimeMs / totalTime}%` }} />
          {visible.map(point => {
            const dragging = live?.drag.index === point.index;
            const ms = dragging ? live.ms : point.ms;
            const selected = at?.index === point.index;
            return <button type="button" key={`${channel.id}:${point.index}`} className={`wm-kf-point ${selected ? 'is-selected' : ''} ${dragging ? 'is-dragging' : ''}`}
              style={{ left: `clamp(5px, ${100 * ms / totalTime}%, calc(100% - 5px))` }} aria-label={`${channel.label} keyframe · ${frameLabel(ms)}`} aria-pressed={selected}
              title={`${channel.label} · ${frameLabel(ms)}${layer.locked ? ' · Locked' : ' · Drag or ←/→ to move · Shift: 10 frames · Delete to remove'}`}
              onClick={e => { e.stopPropagation(); if (e.detail === 0) seekVisible(point.ms); }}
              onPointerDown={e => {
                e.stopPropagation();
                if (e.button !== 0 || !e.isPrimary) return;
                onSeek(point.ms);
                const width = laneRef.current?.clientWidth;
                if (layer.locked || !width) return;
                e.currentTarget.focus({ preventScroll: true });
                dragRef.current = { layer, channel, index: point.index, pointerId: e.pointerId, startX: e.clientX, framesPerPixel: totalTime * fphs / (width * 100_000) };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e => {
                const drag = activeDrag(e);
                if (!drag || (Math.abs(e.clientX - drag.startX) < 3 && !live)) return;
                const ms = dragTime(e, drag);
                if (!live || live.ms !== ms) setPreview({ drag, ms });
              }}
              onPointerUp={e => {
                const drag = activeDrag(e);
                if (drag) moveTo(drag.index, dragTime(e, drag));
                if (dragRef.current?.pointerId === e.pointerId) cancelDrag(e.currentTarget);
              }}
              onLostPointerCapture={e => { if (dragRef.current?.pointerId === e.pointerId) cancelDrag(e.currentTarget); }}
              onPointerCancel={e => { if (dragRef.current?.pointerId === e.pointerId) cancelDrag(e.currentTarget); }}
              onKeyDown={e => {
                if (e.key === 'Escape' && dragRef.current) { cancelDrag(e.currentTarget); e.stopPropagation(); return; }
                if (e.ctrlKey || e.metaKey || e.altKey || layer.locked || dragRef.current) return;
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault(); e.stopPropagation();
                  moveTo(point.index, nudge(point.index, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1)));
                } else if (e.key === 'Delete' || e.key === 'Backspace') {
                  e.preventDefault(); e.stopPropagation();
                  if (!e.repeat) editor.editTimelineKey(layer, channel, { kind: 'remove', index: point.index });
                }
              }}
            ><span aria-hidden="true" /></button>;
          })}
        </div>
      </div>
    </section>
  );
}
