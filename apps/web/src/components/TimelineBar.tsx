import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent,
} from 'react';
import { frameNumberFromTime, type AmLayer, type AmProject } from '@web-motion/am-core';
import { keyTimeMs, layerKeyframeTracks, TIME_EPSILON_MS, type LayerKeyframeTracks } from '../timelineKeyframes.js';
import { TimelineKeyframeLane } from './TimelineKeyframeLane.js';
import { PanelSplitter } from './PanelSplitter.js';
import { ASSET_DRAG_TYPE } from '../import/dropFiles.js';
import type { NewLayerPreset, ProjectEditorActions } from '../editorTypes.js';
import {
  BookmarkIcon,
  DuplicateIcon,
  EyeIcon,
  EyeOffIcon,
  GroupIcon,
  KeyframeIcon,
  LockIcon,
  LoopIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SkipEndIcon,
  SkipStartIcon,
  SplitIcon,
  StepBackIcon,
  StepFwdIcon,
  TrashIcon,
  UnlockIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from './AeIcons.js';
import '../editor-stage-timeline.css';

export interface TimelineBarProps {
  project: AmProject | null;
  currentTimeMs: number;
  isPlaying: boolean;
  loop: boolean;
  playbackRate: number;
  muted: boolean;
  selectedLayerId: string | null;
  hiddenOverrides: Record<string, boolean>;
  onSeek: (timeMs: number) => void;
  onSeekKeyframe: (timeMs: number) => void;
  onTogglePlay: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onJumpStart: () => void;
  onJumpEnd: () => void;
  onToggleLoop: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onToggleMute: () => void;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility?: (layer: AmLayer) => void;
  onOpenLayerEffects?: (layerId: string) => void;
  focused?: boolean;
  onFocusPanel?: () => void;
  gutterWidth?: number;
  onGutterWidthChange?: (width: number) => void;
  onResetGutterWidth?: () => void;
  editor?: ProjectEditorActions;
  getAudioWaveform?: (uri: string, bucketCount?: number) => { peaks: Float32Array; durationSec: number } | null;
  waveformRevision?: number;
  /** RAM-preview-cached `[startMs, endMs]` runs, drawn as a green bar on the ruler. */
  ramCachedRanges?: ReadonlyArray<readonly [number, number]>;
  /** Frames cached only on disk, drawn as a blue bar. */
  diskCachedRanges?: ReadonlyArray<readonly [number, number]>;
  /** Files dropped on the timeline, with the time under the pointer. */
  onDropFiles?: (files: File[], timeMs: number) => void;
  /** A Project panel asset dropped on the timeline, with the time under the pointer. */
  onDropAsset?: (uri: string, timeMs: number) => void;
}

const SPEED_OPTIONS = [0.25, 0.5, 1, 2] as const;
const ZOOM_OPTIONS = [1, 2, 4] as const;
const DRAG_THRESHOLD_PX = 3;
const SNAP_THRESHOLD_MS = 80;
const MIN_CLIP_DURATION_MS = 32;
const WAVEFORM_BUCKETS = 160;
const WAVEFORM_VIEWBOX_H = 32;

const ADD_LAYER_OPTIONS: ReadonlyArray<{
  preset: NewLayerPreset;
  label: string;
  color: string;
}> = [
  { preset: 'rect', label: 'Rectangle', color: '#4e9a7b' },
  { preset: 'circle', label: 'Circle / Ellipse', color: '#4e9a7b' },
  { preset: 'text', label: 'Text Layer', color: '#c85a53' },
  { preset: 'nullobj', label: 'Null Object', color: '#b88642' },
  { preset: 'camera', label: '2.5D Camera', color: '#b86d8a' },
];

type ClipDragMode = 'move' | 'trim-start' | 'trim-end';

interface ClipDragSession {
  mode: ClipDragMode;
  layerId: string;
  pointerId: number;
  startClientX: number;
  origStart: number;
  origEnd: number;
  activated: boolean;
}

interface ClipDragVisual {
  mode: ClipDragMode;
  layerId: string;
  startTime: number;
  endTime: number;
  clientX: number;
  clientY: number;
  snappedMs: number | null;
}

interface ClipWaveformVisual {
  bucketCount: number;
  pathD: string;
}

function formatSmpte(ms: number, fps: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const safeFps = fps > 0 ? fps : 60;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const maxFrame = Math.max(0, Math.round(safeFps) - 1);
  const frameInSec = Math.min(maxFrame, Math.floor(((safeMs % 1000) / 1000) * safeFps));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frameInSec).padStart(2, '0')}`;
}

function formatTickLabel(ms: number): string {
  if (ms === 0) return '0s';
  const secs = ms / 1000;
  if (secs < 60) {
    return Number.isInteger(secs) ? `${secs}s` : `${secs.toFixed(1)}s`;
  }
  const m = Math.floor(secs / 60);
  const rem = secs % 60;
  const remStr = Number.isInteger(rem) ? String(rem).padStart(2, '0') : rem.toFixed(1).padStart(4, '0');
  return `${m}:${remStr}`;
}

function getTagClipClass(tag: string): string {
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
      return `clip-${tag}`;
    default:
      return 'clip-default';
  }
}

function getTagColor(tag: string): string {
  switch (tag) {
    case 'shape':
      return '#4e9a7b';
    case 'embedScene':
      return '#9c78c8';
    case 'text':
      return '#c85a53';
    case 'audio':
      return '#3c948b';
    case 'camera':
      return '#b86d8a';
    case 'nullobj':
      return '#b88642';
    case 'image':
    case 'video':
      return '#4c82b8';
    case 'drawing':
      return '#c46c9c';
    default:
      return '#7c7c7c';
  }
}

function isLayerHidden(layer: AmLayer, hiddenOverrides: Record<string, boolean>): boolean {
  const override = hiddenOverrides[layer.id];
  if (override !== undefined) return override;
  return Boolean(layer.hidden);
}

function findSnapCandidate(
  timeMs: number,
  targets: readonly number[],
  thresholdMs: number,
): number | null {
  let bestTarget: number | null = null;
  let bestDist = thresholdMs + 1;
  for (const target of targets) {
    const dist = Math.abs(timeMs - target);
    if (dist <= thresholdMs && dist < bestDist) {
      bestDist = dist;
      bestTarget = target;
    }
  }
  return bestTarget;
}

function samplePeakRange(
  peaks: Float32Array,
  durationSec: number,
  startSec: number,
  endSec: number,
): number {
  const count = peaks.length;
  if (count === 0 || durationSec <= 0) return 0;
  const s0 = Math.max(0, Math.min(durationSec, startSec));
  const s1 = Math.max(s0, Math.min(durationSec, endSec));
  const rawIdx0 = Math.floor((s0 / durationSec) * count);
  const rawIdx1 = Math.ceil((s1 / durationSec) * count);
  const idx0 = Math.max(0, Math.min(count - 1, rawIdx0));
  const idx1 = Math.max(idx0 + 1, Math.min(count, rawIdx1));
  let peak = 0;
  for (let i = idx0; i < idx1; i++) {
    const v = peaks[i] ?? 0;
    if (Number.isFinite(v) && v > peak) {
      peak = v;
    }
  }
  return peak > 1 ? 1 : peak < 0 ? 0 : peak;
}

function buildAudioClipWaveform(
  layer: AmLayer,
  totalTime: number,
  peaks: Float32Array,
  durationSec: number,
): ClipWaveformVisual | null {
  if (peaks.length === 0 || !Number.isFinite(durationSec) || durationSec <= 0 || totalTime <= 0) {
    return null;
  }

  const visStartMs = Math.max(0, Math.min(totalTime, layer.startTime));
  const visEndMs = Math.max(visStartMs, Math.min(totalTime, layer.endTime));
  const visSpanMs = visEndMs - visStartMs;
  if (visSpanMs <= 0) return null;

  const layerSpeed = Math.max(0.01, Number.isFinite(layer.speed) ? (layer.speed as number) : 1);
  const maxDur = Math.max(0.001, durationSec);
  const rawInSec = Math.max(0, (layer.inTime ?? 0) / 1000);
  const inSec = Math.min(rawInSec, Math.max(0, maxDur - 0.001));
  const rawOutSec =
    layer.outTime !== undefined && layer.outTime > (layer.inTime ?? 0)
      ? layer.outTime / 1000
      : maxDur;
  const outSec = Math.max(inSec + 0.001, Math.min(maxDur, rawOutSec));
  const loopSpanSec = Math.max(0.001, outSec - inSec);
  const isLoop = Boolean(layer.loop);

  const bucketCount = Math.min(WAVEFORM_BUCKETS, Math.max(1, peaks.length));
  const halfH = WAVEFORM_VIEWBOX_H / 2;
  const maxHalfBar = halfH - 1;
  const minHalfBar = 0.75;
  const parts: string[] = [];

  for (let i = 0; i < bucketCount; i++) {
    const u0 = i / bucketCount;
    const u1 = (i + 1) / bucketCount;
    const sceneSec0 = (visStartMs + u0 * visSpanMs - layer.startTime) / 1000;
    const sceneSec1 = (visStartMs + u1 * visSpanMs - layer.startTime) / 1000;
    const mediaElapsed0 = Math.max(0, sceneSec0) * layerSpeed;
    const mediaElapsed1 = Math.max(mediaElapsed0, sceneSec1) * layerSpeed;

    let amp = -1;
    if (isLoop) {
      const span = mediaElapsed1 - mediaElapsed0;
      if (span >= loopSpanSec) {
        amp = samplePeakRange(peaks, durationSec, inSec, outSec);
      } else {
        const w0 = ((mediaElapsed0 % loopSpanSec) + loopSpanSec) % loopSpanSec;
        const w1 = w0 + span;
        if (w1 <= loopSpanSec) {
          amp = samplePeakRange(peaks, durationSec, inSec + w0, inSec + w1);
        } else {
          const p1 = samplePeakRange(peaks, durationSec, inSec + w0, outSec);
          const p2 = samplePeakRange(peaks, durationSec, inSec, inSec + (w1 - loopSpanSec));
          amp = Math.max(p1, p2);
        }
      }
    } else {
      const t0 = inSec + mediaElapsed0;
      if (t0 < outSec) {
        const t1 = Math.min(outSec, inSec + mediaElapsed1);
        amp = samplePeakRange(peaks, durationSec, t0, t1);
      }
    }

    if (amp < 0) continue;

    const h2 = Math.max(minHalfBar, amp * maxHalfBar);
    const y = (halfH - h2).toFixed(2);
    const h = (h2 * 2).toFixed(2);
    const x = (i + 0.16).toFixed(2);
    parts.push(`M${x} ${y}h0.68v${h}h-0.68Z`);
  }

  if (parts.length === 0) return null;
  return { bucketCount, pathD: parts.join('') };
}

export function TimelineBar({
  project,
  currentTimeMs,
  isPlaying,
  loop,
  playbackRate,
  muted,
  selectedLayerId,
  hiddenOverrides,
  onSeek,
  onSeekKeyframe,
  onTogglePlay,
  onStepFrame,
  onJumpStart,
  onJumpEnd,
  onToggleLoop,
  onChangePlaybackRate,
  onToggleMute,
  onSelectLayer,
  onToggleVisibility,
  onOpenLayerEffects,
  focused,
  onFocusPanel,
  gutterWidth = 288,
  onGutterWidthChange,
  onResetGutterWidth,
  editor,
  getAudioWaveform,
  waveformRevision,
  ramCachedRanges,
  diskCachedRanges,
  onDropFiles,
  onDropAsset,
}: TimelineBarProps) {
  const [timelineZoom, setTimelineZoom] = useState<number>(1);
  const [keysOpen, setKeysOpen] = useState(false);
  const [pickedChannel, setPickedChannel] = useState<{ layerId: string; id: string } | null>(null);
  const [addMenuPos, setAddMenuPos] = useState<{ left: number; bottom: number } | null>(null);
  const [dragVisual, setDragVisual] = useState<ClipDragVisual | null>(null);

  const scrubbingRef = useRef(false);
  const rulerTrackRef = useRef<HTMLDivElement | null>(null);
  const clipDragRef = useRef<ClipDragSession | null>(null);
  const addBtnRef = useRef<HTMLButtonElement | null>(null);
  const addPopoverRef = useRef<HTMLDivElement | null>(null);
  const mediaFileInputRef = useRef<HTMLInputElement | null>(null);

  const totalTime = project?.scene.totalTime && project.scene.totalTime > 0 ? project.scene.totalTime : 0;
  const fps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;
  const fphs = project?.scene.fphs && project.scene.fphs > 0 ? project.scene.fphs : Math.round(fps * 100);
  const totalFrames = totalTime > 0 ? Math.max(0, frameNumberFromTime(totalTime, fphs)) : 0;
  const currentFrame =
    totalTime > 0 ? Math.min(totalFrames, Math.max(0, frameNumberFromTime(currentTimeMs, fphs))) : 0;

  const reversedLayers = useMemo(() => {
    if (!project) return [];
    return [...project.layers].reverse();
  }, [project]);

  const selectedLayer = useMemo(() => {
    if (!project || !selectedLayerId) return null;
    return project.layers.find((l) => l.id === selectedLayerId) ?? null;
  }, [project, selectedLayerId]);

  const sortedBookmarks = useMemo(() => {
    if (!project) return [];
    return [...project.bookmarks].filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b);
  }, [project]);

  const hasBookmarkAtPlayhead = useMemo(() => {
    const roundedNow = Math.round(currentTimeMs);
    return sortedBookmarks.some((bm) => Math.abs(bm - roundedNow) <= 25);
  }, [sortedBookmarks, currentTimeMs]);

  const canSplitSelected = Boolean(
    editor &&
      project &&
      selectedLayer &&
      !selectedLayer.locked &&
      selectedLayer.startTime + 32 < currentTimeMs &&
      currentTimeMs < selectedLayer.endTime - 32,
  );

  // Layers are immutable: editing one property shouldn't rescan all other layers' effects.
  const tracksFor = useMemo(() => {
    const cache = new WeakMap<AmLayer, LayerKeyframeTracks>();
    return (layer: AmLayer) => {
      let tracks = cache.get(layer);
      if (!tracks) {
        tracks = layerKeyframeTracks(layer, totalTime);
        cache.set(layer, tracks);
      }
      return tracks;
    };
  }, [totalTime]);

  const tracks = selectedLayer && totalTime > 0 ? tracksFor(selectedLayer) : undefined;
  const pickedId = pickedChannel?.layerId === selectedLayerId ? pickedChannel?.id : undefined;
  const channel = tracks?.channels.find(ch => ch.id === pickedId) ?? tracks?.channels[0];

  const waveformsByLayerId = useMemo(() => {
    void waveformRevision;
    const map = new Map<string, ClipWaveformVisual>();
    if (!project || !getAudioWaveform || totalTime <= 0) return map;
    for (const layer of project.layers) {
      if (layer.tag !== 'audio' || !layer.src) continue;
      const wf = getAudioWaveform(layer.src, WAVEFORM_BUCKETS);
      if (!wf || wf.peaks.length === 0) continue;
      const visual = buildAudioClipWaveform(layer, totalTime, wf.peaks, wf.durationSec);
      if (visual) {
        map.set(layer.id, visual);
      }
    }
    return map;
  }, [project, totalTime, waveformRevision, getAudioWaveform]);

  const snapTargets = useMemo(() => {
    const targets: number[] = [Math.round(currentTimeMs)];
    for (const bm of sortedBookmarks) {
      targets.push(Math.round(bm));
    }
    return targets;
  }, [currentTimeMs, sortedBookmarks]);

  // Close the + Layer popover on outside click or Escape
  useEffect(() => {
    if (!addMenuPos) return;
    const onPointerDown = (e: globalThis.PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (addPopoverRef.current?.contains(target) || addBtnRef.current?.contains(target))
      ) {
        return;
      }
      setAddMenuPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuPos(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuPos]);

  const ticks = useMemo(() => {
    if (totalTime <= 0) return [];
    const visibleSpanMs = totalTime / timelineZoom;
    let majorStep = 5000;
    if (visibleSpanMs <= 4000) majorStep = 500;
    else if (visibleSpanMs <= 10000) majorStep = 1000;
    else if (visibleSpanMs <= 25000) majorStep = 2000;
    else if (visibleSpanMs <= 60000) majorStep = 5000;
    else majorStep = 10000;

    const minorStep = majorStep / 4;
    const result: Array<{ timeMs: number; pct: number; major: boolean }> = [];
    for (let t = 0; t <= totalTime; t += minorStep) {
      const rounded = Math.round(t);
      const isMajor = Math.abs(rounded % majorStep) < 1;
      result.push({
        timeMs: rounded,
        pct: (rounded / totalTime) * 100,
        major: isMajor,
      });
    }
    return result;
  }, [totalTime, timelineZoom]);

  const playheadPct = totalTime > 0 ? Math.min(100, Math.max(0, (currentTimeMs / totalTime) * 100)) : 0;
  const snapGuidePct =
    dragVisual?.snappedMs !== null && dragVisual?.snappedMs !== undefined && totalTime > 0
      ? Math.min(100, Math.max(0, (dragVisual.snappedMs / totalTime) * 100))
      : null;

  const [dropTimeMs, setDropTimeMs] = useState<number | null>(null);
  const acceptsDrop = (event: DragEvent<HTMLElement>) =>
    Boolean(project && totalTime > 0) &&
    (event.dataTransfer.types.includes(ASSET_DRAG_TYPE) || event.dataTransfer.types.includes('Files'));
  const timeAtClientX = (clientX: number): number => {
    const rect = rulerTrackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.round(Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * totalTime);
  };
  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    setDropTimeMs(timeAtClientX(event.clientX));
  };
  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTimeMs(null);
  };
  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!acceptsDrop(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setDropTimeMs(null);
    const timeMs = timeAtClientX(event.clientX);
    const assetUri = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    if (assetUri) {
      onDropAsset?.(assetUri, timeMs);
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    if (files.length) onDropFiles?.(files, timeMs);
  };

  const seekFromClientX = (clientX: number, targetEl: HTMLElement | null) => {
    if (!project || totalTime <= 0) return;
    const rectEl = rulerTrackRef.current ?? targetEl;
    if (!rectEl) return;
    const rect = rectEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    onSeek(Math.round(ratio * totalTime));
  };

  const handleScrubPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!project || totalTime <= 0) return;
    if (event.button !== 0) return;
    scrubbingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekFromClientX(event.clientX, event.currentTarget);
  };

  const handleScrubPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    seekFromClientX(event.clientX, event.currentTarget);
  };

  const handleScrubPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const startClipDrag = (
    event: PointerEvent<HTMLElement>,
    layer: AmLayer,
    mode: ClipDragMode,
  ) => {
    if (!editor || !project || totalTime <= 0) return;
    if (event.button !== 0) return;

    event.stopPropagation();
    onSelectLayer(layer.id);

    if (layer.locked) return;

    clipDragRef.current = {
      mode,
      layerId: layer.id,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      origStart: layer.startTime,
      origEnd: layer.endTime,
      activated: mode !== 'move',
    };

    event.currentTarget.setPointerCapture(event.pointerId);

    if (mode !== 'move') {
      setDragVisual({
        mode,
        layerId: layer.id,
        startTime: layer.startTime,
        endTime: layer.endTime,
        clientX: event.clientX,
        clientY: event.clientY,
        snappedMs: null,
      });
    }
  };

  const handleClipDragMove = (event: PointerEvent<HTMLElement>) => {
    const drag = clipDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !editor || totalTime <= 0) return;

    event.stopPropagation();

    const deltaPx = event.clientX - drag.startClientX;
    if (!drag.activated) {
      if (Math.abs(deltaPx) < DRAG_THRESHOLD_PX) return;
      drag.activated = true;
    }

    const trackRect = rulerTrackRef.current?.getBoundingClientRect();
    if (!trackRect || trackRect.width <= 0) return;

    const deltaMs = (deltaPx / trackRect.width) * totalTime;
    const snapEnabled = !event.altKey;
    const maxBound = Math.max(totalTime, drag.origEnd);
    const minDur = Math.min(MIN_CLIP_DURATION_MS, Math.max(1, drag.origEnd - drag.origStart));

    let nextStart = drag.origStart;
    let nextEnd = drag.origEnd;
    let snappedMs: number | null = null;

    if (drag.mode === 'move') {
      const duration = Math.max(1, drag.origEnd - drag.origStart);
      const maxStart = Math.max(0, maxBound - duration);
      const rawStart = Math.max(0, Math.min(maxStart, drag.origStart + deltaMs));
      const rawEnd = rawStart + duration;

      if (snapEnabled) {
        const startSnap = findSnapCandidate(rawStart, snapTargets, SNAP_THRESHOLD_MS);
        const endSnap = findSnapCandidate(rawEnd, snapTargets, SNAP_THRESHOLD_MS);
        const startDist = startSnap !== null ? Math.abs(rawStart - startSnap) : Infinity;
        const endDist = endSnap !== null ? Math.abs(rawEnd - endSnap) : Infinity;

        if (startSnap !== null && startDist <= endDist && startSnap >= 0 && startSnap + duration <= maxBound) {
          nextStart = Math.round(startSnap);
          nextEnd = Math.round(startSnap + duration);
          snappedMs = startSnap;
        } else if (endSnap !== null && endSnap - duration >= 0 && endSnap <= maxBound) {
          nextEnd = Math.round(endSnap);
          nextStart = Math.round(endSnap - duration);
          snappedMs = endSnap;
        } else {
          nextStart = Math.round(rawStart);
          nextEnd = Math.round(rawStart + duration);
        }
      } else {
        nextStart = Math.round(rawStart);
        nextEnd = Math.round(rawStart + duration);
      }

      editor.updateLayerTiming(
        drag.layerId,
        nextStart,
        nextEnd,
        false,
        `timeline:move:${drag.layerId}`,
      );
    } else if (drag.mode === 'trim-start') {
      const maxStart = drag.origEnd - minDur;
      let rawStart = Math.max(0, Math.min(maxStart, drag.origStart + deltaMs));
      if (snapEnabled) {
        const snapped = findSnapCandidate(rawStart, snapTargets, SNAP_THRESHOLD_MS);
        if (snapped !== null && snapped >= 0 && snapped <= maxStart) {
          rawStart = snapped;
          snappedMs = snapped;
        }
      }
      nextStart = Math.round(rawStart);
      nextEnd = drag.origEnd;
      editor.updateLayerTiming(
        drag.layerId,
        nextStart,
        nextEnd,
        true,
        `timeline:trim-start:${drag.layerId}`,
      );
    } else {
      const minEnd = drag.origStart + minDur;
      let rawEnd = Math.max(minEnd, Math.min(maxBound, drag.origEnd + deltaMs));
      if (snapEnabled) {
        const snapped = findSnapCandidate(rawEnd, snapTargets, SNAP_THRESHOLD_MS);
        if (snapped !== null && snapped >= minEnd && snapped <= maxBound) {
          rawEnd = snapped;
          snappedMs = snapped;
        }
      }
      nextStart = drag.origStart;
      nextEnd = Math.round(rawEnd);
      editor.updateLayerTiming(
        drag.layerId,
        nextStart,
        nextEnd,
        true,
        `timeline:trim-end:${drag.layerId}`,
      );
    }

    setDragVisual({
      mode: drag.mode,
      layerId: drag.layerId,
      startTime: nextStart,
      endTime: nextEnd,
      clientX: event.clientX,
      clientY: event.clientY,
      snappedMs,
    });
  };

  const endClipDrag = (event: PointerEvent<HTMLElement>) => {
    const drag = clipDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    clipDragRef.current = null;
    setDragVisual(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleToggleAddMenu = () => {
    if (addMenuPos) {
      setAddMenuPos(null);
      return;
    }
    const btn = addBtnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const clampedLeft = Math.max(8, Math.min(rect.left, window.innerWidth - 224));
    const bottom = Math.max(8, window.innerHeight - rect.top + 6);
    setAddMenuPos({ left: clampedLeft, bottom });
  };

  const handleMediaFilesChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) {
      void editor?.addMediaFilesAsLayers?.(files);
    }
  };

  const handleBookmarkClick = (e: ReactMouseEvent<HTMLButtonElement>, bmMs: number) => {
    e.stopPropagation();
    if (editor && e.altKey) {
      editor.toggleBookmarkAtTime(Math.round(bmMs));
      return;
    }
    onSeek(Math.min(totalTime, Math.max(0, bmMs)));
  };

  const handleBookmarkContextMenu = (e: ReactMouseEvent<HTMLButtonElement>, bmMs: number) => {
    if (!editor) return;
    e.preventDefault();
    e.stopPropagation();
    editor.toggleBookmarkAtTime(Math.round(bmMs));
  };

  return (
    <footer
      className={`wm-timeline ae-panel ${focused ? 'is-focused' : ''} ${dropTimeMs !== null ? 'is-drop-target' : ''}`}
      style={{ '--ae-tl-gutter': `${gutterWidth}px` } as CSSProperties}
      onPointerDown={onFocusPanel}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="wm-transport">
        <div className="wm-transport-group">
          <button
            type="button"
            className="wm-icon-btn"
            onClick={onJumpStart}
            disabled={!project}
            title="Jump to start (Home)"
            aria-label="Jump to start"
          >
            <SkipStartIcon size={13} />
          </button>

          <button
            type="button"
            className="wm-icon-btn"
            onClick={() => onStepFrame(-1)}
            disabled={!project}
            title="Previous frame (Left Arrow)"
            aria-label="Previous frame"
          >
            <StepBackIcon size={13} />
          </button>

          <button
            type="button"
            className="wm-play-btn"
            onClick={onTogglePlay}
            disabled={!project}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
          </button>

          <button
            type="button"
            className="wm-icon-btn"
            onClick={() => onStepFrame(1)}
            disabled={!project}
            title="Next frame (Right Arrow)"
            aria-label="Next frame"
          >
            <StepFwdIcon size={13} />
          </button>

          <button
            type="button"
            className="wm-icon-btn"
            onClick={onJumpEnd}
            disabled={!project}
            title="Jump to end (End)"
            aria-label="Jump to end"
          >
            <SkipEndIcon size={13} />
          </button>

          <div className="wm-divider" style={{ margin: '0 4px' }} />

          <button
            type="button"
            className={`wm-icon-btn ${loop ? 'is-active' : ''}`}
            onClick={onToggleLoop}
            disabled={!project}
            title={loop ? 'Loop enabled' : 'Loop disabled'}
            aria-label="Toggle loop"
            aria-pressed={loop}
          >
            <LoopIcon size={13} />
          </button>

          <select
            className="wm-speed-select"
            value={playbackRate}
            onChange={(e) => onChangePlaybackRate(Number(e.target.value))}
            disabled={!project}
            aria-label="Playback speed"
            title="Playback speed"
          >
            {SPEED_OPTIONS.map((rate) => (
              <option key={rate} value={rate}>
                {rate}x
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`wm-icon-btn ${muted ? 'is-active' : ''}`}
            onClick={onToggleMute}
            disabled={!project}
            title={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            aria-pressed={muted}
          >
            {muted ? <VolumeMuteIcon size={13} /> : <VolumeIcon size={13} />}
          </button>

          {editor && (
            <>
              <div className="wm-divider" style={{ margin: '0 4px' }} />
              <div className="wm-tl-edit-tools" role="group" aria-label="Timeline editing tools">
                <button
                  ref={addBtnRef}
                  type="button"
                  className="wm-tl-tool-btn is-accent"
                  disabled={!project}
                  onClick={handleToggleAddMenu}
                  title="Add a new layer or import media (Rect, Circle, Text, Null, Camera, Image/Video/Audio)"
                  aria-expanded={Boolean(addMenuPos)}
                >
                  <PlusIcon size={11} />
                  <span>Layer</span>
                </button>

                <button
                  type="button"
                  className="wm-tl-tool-btn"
                  disabled={!canSplitSelected}
                  onClick={() => {
                    if (selectedLayer) {
                      editor.splitLayerAtTime(selectedLayer.id, Math.round(currentTimeMs));
                    }
                  }}
                  title={
                    canSplitSelected
                      ? `Split "${selectedLayer?.label || selectedLayer?.id}" at ${formatSmpte(currentTimeMs, fps)}`
                      : 'Select an unlocked layer spanning the playhead to split'
                  }
                >
                  <SplitIcon size={11} />
                  <span>Split</span>
                </button>

                <button
                  type="button"
                  className={`wm-tl-tool-btn ${keysOpen && selectedLayer ? 'is-accent' : ''}`}
                  disabled={!tracks}
                  aria-expanded={Boolean(keysOpen && tracks)}
                  title="Show or hide the selected layer’s keyframe editor"
                  onKeyDown={e => { if (e.key === ' ') e.stopPropagation(); }}
                  onClick={() => {
                    if (!keysOpen && selectedLayer && tracks && channel) {
                      if (isPlaying) onTogglePlay();
                      setPickedChannel({ layerId: selectedLayer.id, id: pickedId ?? tracks.markers[0]?.channelId ?? channel.id });
                    }
                    setKeysOpen(!keysOpen);
                  }}
                >
                  <KeyframeIcon size={11} />
                  <span>Keyframes</span>
                </button>

                <button
                  type="button"
                  className={`wm-tl-tool-btn ${hasBookmarkAtPlayhead ? 'is-mark-active' : ''}`}
                  disabled={!project}
                  onClick={() => editor.toggleBookmarkAtTime(Math.round(currentTimeMs))}
                  title={
                    hasBookmarkAtPlayhead
                      ? 'Remove beat bookmark at playhead'
                      : 'Add beat bookmark at playhead'
                  }
                  aria-pressed={hasBookmarkAtPlayhead}
                >
                  <BookmarkIcon size={11} />
                  <span>Mark</span>
                </button>

                <button
                  type="button"
                  className="wm-tl-tool-btn"
                  disabled={!project || !selectedLayerId}
                  onClick={() => {
                    if (selectedLayerId) {
                      editor.duplicateLayer(selectedLayerId);
                    }
                  }}
                  title="Duplicate selected layer"
                >
                  <DuplicateIcon size={11} />
                  <span>Dup</span>
                </button>

                <button
                  type="button"
                  className="wm-tl-tool-btn is-danger"
                  disabled={!project || !selectedLayerId || Boolean(selectedLayer?.locked)}
                  onClick={() => {
                    if (selectedLayerId) {
                      editor.deleteLayer(selectedLayerId);
                    }
                  }}
                  title="Delete selected layer"
                >
                  <TrashIcon size={11} />
                  <span>Del</span>
                </button>

                {selectedLayer?.tag === 'embedScene' ? (
                  <>
                    <button
                      type="button"
                      className="wm-tl-tool-btn is-accent"
                      disabled={!project}
                      onClick={() => editor.enterEmbedScene?.(selectedLayer.id)}
                      title={`Enter "${selectedLayer.label || selectedLayer.id}" group scene`}
                    >
                      <span>Enter Group</span>
                    </button>
                    <button
                      type="button"
                      className="wm-tl-tool-btn"
                      disabled={!project || Boolean(selectedLayer.locked)}
                      onClick={() => editor.ungroupEmbedScene?.(selectedLayer.id)}
                      title={
                        selectedLayer.locked
                          ? 'Unlock group to ungroup'
                          : `Ungroup "${selectedLayer.label || selectedLayer.id}" into parent scene`
                      }
                    >
                      <GroupIcon size={11} />
                      <span>Ungroup</span>
                    </button>
                  </>
                ) : selectedLayer && !selectedLayer.locked ? (
                  <button
                    type="button"
                    className="wm-tl-tool-btn"
                    disabled={!project}
                    onClick={() => editor.groupLayers?.([selectedLayer.id])}
                    title="Wrap selected layer into an EmbedScene Group"
                  >
                    <GroupIcon size={11} />
                    <span>Pre-comp</span>
                  </button>
                ) : null}
              </div>
            </>
          )}
        </div>

        <div className="wm-timecode wm-mono">
          <span>
            <span className="wm-timecode-now">{formatSmpte(currentTimeMs, fps)}</span>
            <span className="wm-timecode-sep"> / </span>
            <span>{formatSmpte(totalTime, fps)}</span>
          </span>
          <span className="wm-timecode-sep wm-timecode-extra">·</span>
          <span className="wm-timecode-extra">
            Frame {currentFrame} / {totalFrames} ({fps} fps)
          </span>
        </div>

        <div className="wm-transport-group">
          {sortedBookmarks.length > 0 && (
            <span className="wm-chip wm-mono" title="Clickable beat bookmarks on ruler">
              <BookmarkIcon size={10} /> {sortedBookmarks.length} Marks
            </span>
          )}
          <div className="wm-segmented" role="group" aria-label="Timeline horizontal zoom">
            {ZOOM_OPTIONS.map((z) => (
              <button
                key={z}
                type="button"
                className={timelineZoom === z ? 'is-active' : ''}
                onClick={() => setTimelineZoom(z)}
                title={`Timeline zoom ${z}x`}
              >
                {z}x
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hidden Media File Picker (stays mounted when + Layer popover closes) */}
      {editor && (
        <input
          ref={mediaFileInputRef}
          type="file"
          multiple
          accept="image/*,video/*,audio/*"
          className="wm-hidden-input"
          style={{ display: 'none' }}
          onChange={handleMediaFilesChange}
        />
      )}

      {/* Quick Add Layer Popover */}
      {editor && addMenuPos && (
        <div
          ref={addPopoverRef}
          className="wm-tl-add-popover"
          style={{ left: `${addMenuPos.left}px`, bottom: `${addMenuPos.bottom}px` }}
          role="menu"
          aria-label="Add layer preset"
        >
          <div className="wm-tl-add-popover-head">New Layer</div>
          {ADD_LAYER_OPTIONS.map((opt) => (
            <button
              key={opt.preset}
              type="button"
              className="wm-tl-add-option"
              role="menuitem"
              onClick={() => {
                editor.addLayer(opt.preset);
                setAddMenuPos(null);
              }}
            >
              <span className="wm-tl-add-dot" style={{ backgroundColor: opt.color }} />
              <span>{opt.label}</span>
            </button>
          ))}
          <div
            role="separator"
            style={{
              height: 1,
              margin: '4px 4px',
              background: 'var(--border-hairline)',
            }}
          />
          <button
            type="button"
            className="wm-tl-add-option"
            role="menuitem"
            onClick={() => {
              setAddMenuPos(null);
              mediaFileInputRef.current?.click();
            }}
          >
            <span className="wm-tl-add-dot" style={{ backgroundColor: '#60a5fa' }} />
            <span>Import Image / Video / Audio…</span>
          </button>
        </div>
      )}

      <div className="wm-timeline-scroll">
        {project ? (
          <div
            className="wm-timeline-grid"
            style={{ width: `${timelineZoom * 100}%` }}
          >
            {/* Sticky Ruler */}
            <div className="wm-ruler-row">
              <div className="wm-gutter-head">
                <div className="ae-tl-head-cols">
                  {onToggleVisibility && (
                    <span className="ae-tl-head-switch" title="Video visibility">
                      <EyeIcon size={10} />
                    </span>
                  )}
                  {editor && (
                    <span className="ae-tl-head-switch" title="Layer lock">
                      <LockIcon size={10} />
                    </span>
                  )}
                  <span className="ae-tl-index wm-mono">#</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    Source Name ({reversedLayers.length})
                  </span>
                  <span className="ae-tl-head-parent">FX / Parent</span>
                </div>
                {onGutterWidthChange && (
                  <PanelSplitter
                    orientation="vertical"
                    label="Resize timeline layer column width"
                    value={gutterWidth}
                    min={180}
                    max={480}
                    direction={1}
                    className="ae-tl-gutter-splitter"
                    onChange={onGutterWidthChange}
                    onReset={() => onResetGutterWidth?.()}
                  />
                )}
              </div>

              <div
                ref={rulerTrackRef}
                className="wm-ruler-track"
                onPointerDown={handleScrubPointerDown}
                onPointerMove={handleScrubPointerMove}
                onPointerUp={handleScrubPointerUp}
              >
                {ticks.map((tick) => (
                  <div
                    key={tick.timeMs}
                    className={`wm-ruler-tick ${tick.major ? 'is-major' : 'is-minor'}`}
                    style={{ left: `${tick.pct}%` }}
                  >
                    {tick.major && (
                      <span className="wm-ruler-tick-label wm-mono">
                        {formatTickLabel(tick.timeMs)}
                      </span>
                    )}
                  </div>
                ))}

                {totalTime > 0 &&
                  diskCachedRanges?.map(([startMs, endMs]) => (
                    <span
                      key={`disk-${startMs}`}
                      className="wm-ram-cache-seg is-disk"
                      aria-hidden="true"
                      style={{
                        left: `${Math.max(0, (startMs / totalTime) * 100)}%`,
                        width: `${Math.max(0, ((Math.min(endMs, totalTime) - startMs) / totalTime) * 100)}%`,
                      }}
                    />
                  ))}

                {totalTime > 0 &&
                  ramCachedRanges?.map(([startMs, endMs]) => (
                    <span
                      key={startMs}
                      className="wm-ram-cache-seg"
                      aria-hidden="true"
                      style={{
                        left: `${Math.max(0, (startMs / totalTime) * 100)}%`,
                        width: `${Math.max(0, ((Math.min(endMs, totalTime) - startMs) / totalTime) * 100)}%`,
                      }}
                    />
                  ))}

                {sortedBookmarks.map((bmMs, idx) => {
                  const pct = totalTime > 0 ? Math.min(100, Math.max(0, (bmMs / totalTime) * 100)) : 0;
                  return (
                    <button
                      key={`${bmMs}-${idx}`}
                      type="button"
                      className="wm-bookmark-pin"
                      style={{ left: `${pct}%` }}
                      title={
                        editor
                          ? `Bookmark #${idx + 1} · ${formatSmpte(bmMs, fps)} (${bmMs} ms) — Click to jump, Alt+Click or Right-click to remove`
                          : `Bookmark #${idx + 1} · ${formatSmpte(bmMs, fps)} (${bmMs} ms)`
                      }
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => handleBookmarkClick(e, bmMs)}
                      onContextMenu={(e) => handleBookmarkContextMenu(e, bmMs)}
                    >
                      <span className="wm-bookmark-diamond" />
                    </button>
                  );
                })}
              </div>
            </div>

            {keysOpen && editor && selectedLayer && tracks && channel && (
              <TimelineKeyframeLane
                key={selectedLayer.id}
                layer={selectedLayer}
                channels={tracks.channels}
                channel={channel}
                editor={editor}
                currentTimeMs={currentTimeMs}
                totalTime={totalTime}
                fphs={fphs}
                zoom={timelineZoom}
                onChannelChange={id => setPickedChannel({ layerId: selectedLayer.id, id })}
                onSeek={onSeekKeyframe}
              />
            )}

            {/* Multi-Track Layer Clip Bars */}
            <div className="wm-tracks-wrap">
              {reversedLayers.map((layer, idx) => {
                const startPct = totalTime > 0 ? Math.max(0, Math.min(100, (layer.startTime / totalTime) * 100)) : 0;
                const endPct = totalTime > 0 ? Math.max(startPct, Math.min(100, (layer.endTime / totalTime) * 100)) : 0;
                const widthPct = Math.max(0.35, endPct - startPct);
                const selected = selectedLayerId === layer.id;
                const hidden = isLayerHidden(layer, hiddenOverrides);
                const locked = Boolean(layer.locked);
                const editable = Boolean(editor && !locked);
                const isDraggingThis = dragVisual?.layerId === layer.id;
                const displayName = layer.label || `#${layer.id}`;
                const layerTracks = totalTime > 0 ? tracksFor(layer) : undefined;
                const audioWaveform =
                  layer.tag === 'audio' ? waveformsByLayerId.get(layer.id) : undefined;

                return (
                  <div
                    key={`${layer.id}-${idx}`}
                    className={`wm-track-row ${selected ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''}`}
                  >
                    <div
                      className="wm-track-label"
                      onClick={() => onSelectLayer(layer.id)}
                      title={`${displayName} (${layer.tag})${locked ? ' · Locked' : ''}`}
                    >
                      {onToggleVisibility && (
                        <button
                          type="button"
                          className={`ae-tl-switch-btn ${hidden ? 'is-off' : ''}`}
                          title={hidden ? 'Show layer video' : 'Hide layer video'}
                          aria-label={hidden ? `Show ${displayName}` : `Hide ${displayName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleVisibility(layer);
                          }}
                        >
                          {hidden ? <EyeOffIcon size={11} /> : <EyeIcon size={11} />}
                        </button>
                      )}

                      {editor && (
                        <button
                          type="button"
                          className={`ae-tl-switch-btn ${locked ? 'is-locked' : 'is-off'}`}
                          title={locked ? 'Unlock layer' : 'Lock layer'}
                          aria-label={locked ? `Unlock ${displayName}` : `Lock ${displayName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            editor.updateLayerMeta(layer.id, { locked: !locked });
                          }}
                        >
                          {locked ? <LockIcon size={10} /> : <UnlockIcon size={10} />}
                        </button>
                      )}

                      <span className="ae-tl-index wm-mono">{idx + 1}</span>
                      <span
                        className="ae-tl-swatch"
                        style={{ backgroundColor: getTagColor(layer.tag) }}
                      />
                      <span className="wm-track-name">{displayName}</span>

                      {layer.effects.length > 0 && (
                        <button
                          type="button"
                          className="ae-tl-fx-pill wm-mono"
                          title={`Inspect ${layer.effects.length} effect(s) on ${displayName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectLayer(layer.id);
                            onOpenLayerEffects?.(layer.id);
                          }}
                        >
                          {layer.effects.length}fx
                        </button>
                      )}

                      {layer.parent && layer.parent !== '0' && (
                        <span
                          className="ae-tl-parent-pill wm-mono"
                          title={`Parented to layer #${layer.parent}`}
                        >
                          P:{layer.parent.slice(-4)}
                        </span>
                      )}
                    </div>

                    <div
                      className="wm-track-lane"
                      onPointerDown={handleScrubPointerDown}
                      onPointerMove={handleScrubPointerMove}
                      onPointerUp={handleScrubPointerUp}
                    >
                      <div
                        className={`wm-clip-bar ${getTagClipClass(layer.tag)} ${selected ? 'is-selected' : ''} ${
                          editable ? 'is-editable' : ''
                        } ${locked ? 'is-locked' : ''} ${isDraggingThis ? 'is-dragging' : ''}`}
                        style={{
                          left: `${startPct}%`,
                          width: `${widthPct}%`,
                        }}
                        title={`${displayName} · ${layer.startTime}–${layer.endTime} ms${
                          layer.effects.length > 0 ? ` · ${layer.effects.length} fx` : ''
                        }${
                          editable
                            ? ' — Drag clip to move (Alt: no snap), drag edges to trim'
                            : locked
                              ? ' · Locked'
                              : ''
                        }${
                          layer.tag === 'embedScene' && editor?.enterEmbedScene
                            ? ' · Double-click to enter group'
                            : ''
                        }`}
                        onPointerDown={(e) => {
                          if (editor) {
                            startClipDrag(e, layer, 'move');
                          } else {
                            onSelectLayer(layer.id);
                            if (e.button === 0) {
                              scrubbingRef.current = true;
                              const lane = e.currentTarget.parentElement;
                              if (lane) {
                                lane.setPointerCapture(e.pointerId);
                                seekFromClientX(e.clientX, lane);
                              }
                            }
                            e.stopPropagation();
                          }
                        }}
                        onPointerMove={editor ? handleClipDragMove : undefined}
                        onPointerUp={editor ? endClipDrag : undefined}
                        onPointerCancel={editor ? endClipDrag : undefined}
                        onDoubleClick={(e) => {
                          if (layer.tag === 'embedScene' && editor?.enterEmbedScene) {
                            e.stopPropagation();
                            editor.enterEmbedScene(layer.id);
                          }
                        }}
                      >
                        {audioWaveform && (
                          <svg
                            viewBox={`0 0 ${audioWaveform.bucketCount} ${WAVEFORM_VIEWBOX_H}`}
                            preserveAspectRatio="none"
                            aria-hidden="true"
                            style={{
                              position: 'absolute',
                              inset: '2px 4px',
                              width: 'calc(100% - 8px)',
                              height: 'calc(100% - 4px)',
                              pointerEvents: 'none',
                              opacity: 0.45,
                              display: 'block',
                            }}
                          >
                            <path d={audioWaveform.pathD} fill="#fffbeb" />
                          </svg>
                        )}
                        <div className="wm-clip-content">
                          {locked && (
                            <span className="wm-clip-lock-badge" aria-hidden="true">
                              <LockIcon size={10} />
                            </span>
                          )}
                          <span className="wm-clip-bar-text">{displayName}</span>
                        </div>

                        {/* Left & Right 6px Edge Trim Handles */}
                        {editable && (
                          <>
                            <div
                              className={`wm-clip-trim-handle is-left ${
                                isDraggingThis && dragVisual?.mode === 'trim-start' ? 'is-active' : ''
                              }`}
                              title="Trim clip start (preserves keyframe scene times · Alt: no snap)"
                              onPointerDown={(e) => startClipDrag(e, layer, 'trim-start')}
                              onPointerMove={handleClipDragMove}
                              onPointerUp={endClipDrag}
                              onPointerCancel={endClipDrag}
                              onDoubleClick={(e) => e.stopPropagation()}
                            />
                            <div
                              className={`wm-clip-trim-handle is-right ${
                                isDraggingThis && dragVisual?.mode === 'trim-end' ? 'is-active' : ''
                              }`}
                              title="Trim clip end (preserves keyframe scene times · Alt: no snap)"
                              onPointerDown={(e) => startClipDrag(e, layer, 'trim-end')}
                              onPointerMove={handleClipDragMove}
                              onPointerUp={endClipDrag}
                              onPointerCancel={endClipDrag}
                              onDoubleClick={(e) => e.stopPropagation()}
                            />
                          </>
                        )}

                        {/* Keyframe Diamonds Inside Clip Bar */}
                        {layerTracks?.markers.map((kf, kIdx) => {
                          const atPlayhead = Math.abs(currentTimeMs - kf.sceneTimeMs) <= TIME_EPSILON_MS;
                          return (
                            <button
                              key={`${layer.id}-kf-${kf.sceneTimeMs}-${kIdx}`}
                              type="button"
                              className="wm-kf-diamond-btn"
                              style={{ left: `${kf.pctInClip}%` }}
                              title={`Keyframe · ${formatSmpte(kf.sceneTimeMs, fps)} (${Number(kf.sceneTimeMs.toFixed(2))} ms)${
                                kf.count > 1 ? ` · ${kf.count} keys` : ''
                              }${editor ? ' — Click to edit by property' : ''}`}
                              onKeyDown={e => { if (e.key === ' ') e.stopPropagation(); }}
                              onPointerDown={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectLayer(layer.id);
                                onSeekKeyframe(kf.sceneTimeMs);
                                if (editor) {
                                  const id = keysOpen && selected && channel && channel.keyable.keyframes.some(
                                    key => Math.abs(keyTimeMs(layer, key.t) - kf.sceneTimeMs) <= TIME_EPSILON_MS,
                                  ) ? channel.id : kf.channelId;
                                  setPickedChannel({ layerId: layer.id, id });
                                  setKeysOpen(true);
                                }
                              }}
                            >
                              <span
                                className={`wm-kf-diamond ${kf.effectOnly ? 'is-effect' : ''} ${
                                  atPlayhead ? 'is-at-playhead' : ''
                                }`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Synchronized Bookmark Vertical Guides, Active Snap Guide + Playhead */}
            <div className="wm-timeline-overlay">
              {sortedBookmarks.map((bmMs, idx) => {
                const pct = totalTime > 0 ? Math.min(100, Math.max(0, (bmMs / totalTime) * 100)) : 0;
                return (
                  <div
                    key={`guide-${bmMs}-${idx}`}
                    className="wm-bookmark-guide"
                    style={{ left: `${pct}%` }}
                  />
                );
              })}
              {snapGuidePct !== null && (
                <div className="wm-snap-guide" style={{ left: `${snapGuidePct}%` }} />
              )}
              {dropTimeMs !== null && totalTime > 0 && (
                <div className="wm-drop-time-line" style={{ left: `${(dropTimeMs / totalTime) * 100}%` }}>
                  <span className="wm-drop-time-label wm-mono">{formatTickLabel(dropTimeMs)}</span>
                </div>
              )}
              <div className="wm-playhead-line" style={{ left: `${playheadPct}%` }}>
                <div className="wm-playhead-head" />
              </div>
            </div>
          </div>
        ) : (
          <div className="wm-panel-empty">
            Load an Alight Motion XML project to scrub the timeline, inspect tracks, and jump to
            beat bookmarks.
          </div>
        )}
      </div>

      {/* Floating Clip Timing Pill During Move / Trim */}
      {dragVisual && (
        <div
          className="wm-tl-drag-readout wm-mono"
          style={{
            left: `${Math.max(90, Math.min(dragVisual.clientX, window.innerWidth - 90))}px`,
            top: `${Math.max(28, dragVisual.clientY - 14)}px`,
          }}
        >
          <span>
            {formatSmpte(dragVisual.startTime, fps)} – {formatSmpte(dragVisual.endTime, fps)}
          </span>
          <span className="wm-timecode-sep">
            ({((dragVisual.endTime - dragVisual.startTime) / 1000).toFixed(2)}s)
          </span>
          {dragVisual.snappedMs !== null && <span className="wm-tl-drag-snap-pill">SNAP</span>}
        </div>
      )}
    </footer>
  );
}
