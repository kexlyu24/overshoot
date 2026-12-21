import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { AmLayer, AmProject } from '@web-motion/am-core';
import type { ProjectEditorActions } from '../editorTypes.js';
import {
  copyKeyframes,
  keyRefId,
  parseKeyRefId,
  type KeyBatchEdit,
  type KeyClipboard,
  type KeyframeChannel,
  type KeyRef,
} from '../timelineKeyframes.js';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu.js';
import type { KeyPointerHandlers } from './TimelinePropertyRow.js';

const EMPTY: ReadonlySet<string> = new Set();
const DRAG_THRESHOLD_PX = 3;

// Survives timeline remounts (entering a pre-comp), like the After Effects clipboard.
let clipboard: { data: KeyClipboard; sourceLayerId: string } | null = null;

interface Options {
  project: AmProject | null;
  editor?: ProjectEditorActions;
  currentTimeMs: number;
  totalTime: number;
  fphs: number;
  selectedLayerId: string | null;
  /** Every selected key, on each change (feeds the Graph panel). */
  onSelectionChange?: (refs: KeyRef[]) => void;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * After Effects keyframe selection for the twirled-down property rows: click / Shift+click, marquee,
 * drag to move, Alt+←/→ nudge, Delete, F9 Easy Ease (Shift: in, Ctrl+Shift: out), Ctrl+Alt+H hold,
 * Ctrl+C / Ctrl+V at the playhead, and a right-click Keyframe Interpolation menu.
 */
export function useKeyframeSelection({ project, editor, currentTimeMs, totalTime, fphs, selectedLayerId, onSelectionChange }: Options) {
  const [selected, setSelectedState] = useState<ReadonlySet<string>>(EMPTY);
  const [dragDeltaMs, setDragDeltaMs] = useState(0);
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const selectedRef = useRef(selected);
  const onChangeRef = useRef(onSelectionChange);
  onChangeRef.current = onSelectionChange;
  useEffect(() => { onChangeRef.current?.([...selected].map(parseKeyRefId)); }, [selected]);
  const live = useRef({ project, editor, currentTimeMs, selectedLayerId });
  live.current = { project, editor, currentTimeMs, selectedLayerId };
  const step = 100_000 / fphs;

  const setSelected = useCallback((next: ReadonlySet<string>) => {
    selectedRef.current = next;
    setSelectedState(next);
  }, []);

  const run = useCallback((edit: KeyBatchEdit) => {
    const { editor: ed } = live.current;
    if (!ed) return;
    const next = ed.editTimelineKeys([...selectedRef.current].map(parseKeyRefId), edit);
    if (next) setSelected(new Set(next.map(keyRefId)));
  }, [setSelected]);

  const copy = useCallback(() => {
    const { project: proj } = live.current;
    const refs = [...selectedRef.current].map(parseKeyRefId);
    const data = proj && copyKeyframes(proj, refs);
    if (data) clipboard = { data, sourceLayerId: refs[0]!.layerId };
    return Boolean(data);
  }, []);

  const paste = useCallback(() => {
    const { editor: ed, project: proj, currentTimeMs: now, selectedLayerId: layerId } = live.current;
    const target = layerId ?? clipboard?.sourceLayerId;
    if (!ed || !clipboard || !target || !proj?.layers.some(l => l.id === target)) return false;
    const next = ed.editTimelineKeys([], { kind: 'paste', clipboard: clipboard.data, layerId: target, timeMs: now });
    if (next) setSelected(new Set(next.map(keyRefId)));
    return true;
  }, [setSelected]);

  // Keys win over the editor's own shortcuts (Delete = delete keys, not the layer) while any are selected.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target) || document.querySelector('.wm-modal-backdrop')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const has = selectedRef.current.size > 0;
      let handled = true;
      if (e.key === 'F9' && has) {
        run({ kind: 'interpolation', side: mod && e.shiftKey ? 'out' : e.shiftKey ? 'in' : 'both', type: 'ease' });
      } else if (mod && e.altKey && key === 'h' && has) {
        run({ kind: 'toggle-hold' });
      } else if (!mod && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace') && has) {
        if (!e.repeat) run({ kind: 'delete' });
      } else if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && has) {
        run({ kind: 'shift', deltaMs: (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1) * step });
      } else if (mod && !e.shiftKey && !e.altKey && key === 'c' && has) {
        handled = copy();
      } else if (mod && !e.shiftKey && !e.altKey && key === 'v' && clipboard) {
        handled = paste();
      } else if (e.key === 'Escape' && has && !menu) {
        setSelected(EMPTY);
      } else {
        handled = false;
      }
      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    // Copying anything else (text, a link) ends the keyframe clipboard, so Ctrl+V pastes that instead.
    const onNativeCopy = () => { clipboard = null; };
    // Clicking anywhere but a key, a property row or the key menu ends the selection, as in AE.
    const onPointerDown = (e: globalThis.PointerEvent) => {
      if (!selectedRef.current.size || !(e.target instanceof Element)) return;
      if (e.target.closest('[data-key], .wm-kf-lane, .wm-prop-row-label, .wm-graph-panel, .ae-menu-dropdown, .wm-modal-backdrop')) return;
      setSelected(EMPTY);
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('copy', onNativeCopy);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('copy', onNativeCopy);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [run, copy, paste, setSelected, step, menu]);

  const onKeyPointerDown = useCallback<KeyPointerHandlers['onKeyPointerDown']>((e, layer, channel, index) => {
    e.stopPropagation();
    if (e.button !== 0 || !e.isPrimary) return;
    const id = keyRefId({ layerId: layer.id, channelId: channel.id, index });
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const wasSelected = selectedRef.current.has(id);
    if (additive) {
      const next = new Set(selectedRef.current);
      if (wasSelected) {
        next.delete(id);
        setSelected(next);
        return;
      }
      next.add(id);
      setSelected(next);
    } else if (!wasSelected) {
      setSelected(new Set([id]));
    }
    e.currentTarget.focus({ preventScroll: true });
    const width = e.currentTarget.closest('.wm-kf-lane')?.clientWidth;
    if (layer.locked || !width || totalTime <= 0) return;

    const startX = e.clientX;
    const msPerPx = totalTime / width;
    let delta = 0;
    let moved = false;
    const finish = (commit: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onEscape, true);
      setDragDeltaMs(0);
      if (commit && delta) run({ kind: 'shift', deltaMs: delta });
      // A plain click on one of several selected keys selects just that key, as in AE.
      if (commit && !moved && !additive && wasSelected && selectedRef.current.size > 1) setSelected(new Set([id]));
    };
    const onMove = (ev: globalThis.PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      moved = true;
      delta = Math.round((dx * msPerPx) / step) * step;
      setDragDeltaMs(delta);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onEscape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.stopImmediatePropagation();
      delta = 0;
      finish(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onEscape, true);
  }, [run, setSelected, step, totalTime]);

  const onKeyContextMenu = useCallback<KeyPointerHandlers['onKeyContextMenu']>((e, layer, channel, index) => {
    e.preventDefault();
    e.stopPropagation();
    const id = keyRefId({ layerId: layer.id, channelId: channel.id, index });
    if (!selectedRef.current.has(id)) setSelected(new Set([id]));
    setMenu({ x: e.clientX, y: e.clientY });
  }, [setSelected]);

  const onSelectChannel = useCallback((layer: AmLayer, channel: KeyframeChannel, additive: boolean) => {
    const ids = channel.keyable.keyframes.map((_, index) => keyRefId({ layerId: layer.id, channelId: channel.id, index }));
    setSelected(new Set([...(additive ? selectedRef.current : []), ...ids]));
  }, [setSelected]);

  /** Pointer down on an empty part of a property lane: drag a marquee (Shift/Ctrl adds), click clears. */
  const onLanesPointerDown = useCallback((e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    if (!e.target.closest('.wm-kf-lane') || e.target.closest('[data-key]')) return;
    e.preventDefault();
    const container = e.currentTarget;
    const base = e.shiftKey || e.ctrlKey || e.metaKey ? selectedRef.current : EMPTY;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moved = false;
    const onMove = (ev: globalThis.PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_THRESHOLD_PX) return;
      moved = true;
      const left = Math.min(x0, ev.clientX);
      const top = Math.min(y0, ev.clientY);
      const right = Math.max(x0, ev.clientX);
      const bottom = Math.max(y0, ev.clientY);
      setMarquee({ left, top, width: right - left, height: bottom - top });
      const hits = [...container.querySelectorAll<HTMLElement | SVGElement>('[data-key]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom;
      }).map(el => el.dataset.key!);
      setSelected(new Set([...base, ...hits]));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setMarquee(null);
      if (!moved) setSelected(base);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [setSelected]);

  const closeMenu = useCallback(() => setMenu(null), []);
  const pasteTarget = selectedLayerId ?? clipboard?.sourceLayerId;
  const menuEntries: ContextMenuEntry[] = [
    { kind: 'label', label: 'Keyframe Interpolation' },
    { kind: 'item', label: 'Linear', onClick: () => run({ kind: 'interpolation', side: 'both', type: 'linear' }) },
    { kind: 'item', label: 'Easy Ease', shortcut: 'F9', onClick: () => run({ kind: 'interpolation', side: 'both', type: 'ease' }) },
    { kind: 'item', label: 'Easy Ease In', shortcut: 'Shift+F9', onClick: () => run({ kind: 'interpolation', side: 'in', type: 'ease' }) },
    { kind: 'item', label: 'Easy Ease Out', shortcut: 'Ctrl+Shift+F9', onClick: () => run({ kind: 'interpolation', side: 'out', type: 'ease' }) },
    { kind: 'item', label: 'Toggle Hold Keyframe', shortcut: 'Ctrl+Alt+H', onClick: () => run({ kind: 'toggle-hold' }) },
    { kind: 'sep' },
    { kind: 'item', label: 'Copy', shortcut: 'Ctrl+C', onClick: () => { copy(); } },
    { kind: 'item', label: 'Paste at Playhead', shortcut: 'Ctrl+V', disabled: !clipboard || !pasteTarget, onClick: () => { paste(); } },
    { kind: 'item', label: `Delete ${selected.size > 1 ? `${selected.size} Keyframes` : 'Keyframe'}`, shortcut: 'Delete', onClick: () => run({ kind: 'delete' }) },
    { kind: 'sep' },
    { kind: 'item', label: 'Nudge Left / Right', shortcut: 'Alt+← / →', disabled: true, onClick: () => {} },
  ];

  const overlays = (
    <>
      {marquee && <div className="wm-kf-marquee" style={marquee} aria-hidden="true" />}
      {menu && selected.size > 0 && (
        <ContextMenu x={menu.x} y={menu.y} entries={menuEntries} onClose={closeMenu} label="Keyframe menu" />
      )}
    </>
  );

  return {
    selected,
    dragDeltaMs,
    handlers: { onKeyPointerDown, onKeyContextMenu, onSelectChannel } satisfies KeyPointerHandlers,
    onLanesPointerDown,
    overlays,
  };
}

