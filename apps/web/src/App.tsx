import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ChangeEvent } from 'react';
import {
  EditorHistory,
  SOLID_WHITE,
  addEffectToLayer,
  addLayer,
  addMediaLayer,
  createBlankProject,
  createEmbedSceneGroup,
  deleteEffectPropertyKeyframe,
  deleteLayer,
  deleteTransformKeyframe,
  duplicateLayer,
  frameNumberFromTime,
  getSceneAtPath,
  importProjectAsEmbedScene,
  layerFractionalTime,
  parseAmColor,
  parseProject,
  pasteEffectToLayer,
  relinkAudioDuration,
  removeEffectFromLayer,
  reorderEffectOnLayer,
  reorderLayer,
  serializeProject,
  splitLayerAtTime,
  timeFromFrameNumber,
  toggleBookmark,
  toggleEffectHidden,
  toggleEffectPropertyKeyframeAtTime,
  toggleFillColorKeyframeAtTime,
  toggleTransformKeyframeAtTime,
  ungroupEmbedScene,
  updateEffectPropertyAtTime,
  updateEffectPropertyEasing,
  updateFillColorAtTime,
  updateLayerMeta,
  setMediaFillMode,
  updateLayerText,
  updateLayerTiming,
  updateSceneAtPath,
  updateSceneSettings,
  updateTransformEasing,
  updateTransformPropertyAtTime,
  type AmEffect,
  type AmKeyable,
  type AmLayer,
  type AmProject,
  type AmProperty,
  type AmPropertyType,
  type AmPropertyValue,
  type AmTextureCropMode,
  type AmTransform,
  type SolidColor,
} from '@web-motion/am-core';
import {
  createRenderer,
  type AmSceneRenderer,
  type EffectCatalog,
  type EffectCatalogEntry,
  type EffectParamDef,
  type LayerRenderState,
  type MediaAssetEntry,
  type RenderStats,
} from '@web-motion/am-render';
import type {
  CurveEditorTarget,
  CustomFontOption,
  NewLayerPreset,
  ProjectEditorActions,
  SceneSettingsPatch,
} from './editorTypes.js';
import catalogText from './effects-catalog.json?raw';
import { HomeScreen, type NewCompPresetOptions } from './components/HomeScreen.js';
import { AeTopChrome, type AeWorkspacePreset } from './components/AeTopChrome.js';
import { AeLeftDock, type LeftDockTab } from './components/AeLeftDock.js';
import { AeRightDock, type RightBottomTab } from './components/AeRightDock.js';
import { PanelSplitter } from './components/PanelSplitter.js';
import { CloseIcon } from './components/AeIcons.js';
import { ViewportStage } from './components/ViewportStage.js';
import { TimelineBar } from './components/TimelineBar.js';
import { adjacentKeyTime, editKeyframes, editTimelineKeyframe, nextTwirlView, type KeyRef, type TwirlView } from './timelineKeyframes.js';
import { ContextMenu, type ContextMenuEntry } from './components/ContextMenu.js';
import { ASSET_DRAG_TYPE, sortDroppedFiles, unlinkedMediaNames } from './import/dropFiles.js';
import { ramPreviewFrameAt } from './preview/ramPreview.js';
import { sceneFphs, usePreviewCache } from './preview/usePreviewCache.js';
import { MediaRelinkModal } from './components/MediaRelinkModal.js';
import { ExportPanel } from './components/ExportPanel.js';
import { CurveEditorModal } from './components/CurveEditorModal.js';
import { AddEffectModal } from './components/AddEffectModal.js';
import { SceneSettingsModal } from './components/SceneSettingsModal.js';
import { ProjectLibraryModal } from './components/ProjectLibraryModal.js';
import { ProjectLinkModal } from './components/ProjectLinkModal.js';
import { extractProjectLinkFromText, parseProjectLink } from './import/projectLink.js';
import {
  unpackProjectPayload,
  type UnpackedProjectPackage,
} from './import/projectPackage.js';
import {
  deleteCustomFont,
  deleteSavedProject,
  generateLibraryId,
  listCustomFonts,
  listProjectMediaBlobs,
  listSavedProjects,
  saveCustomFont,
  saveProjectMediaBlob,
  saveProjectRecord,
  type SavedFontRecord,
  type SavedProjectRecord,
} from './storage/projectLibraryDb.js';

function catalogParamToProperty(def: EffectParamDef): AmProperty | null {
  if (def.kind === 'texture' || def.kind === 'tip' || def.kind === 'section' || !def.id) {
    return null;
  }
  const raw = (def.default ?? def.value ?? '').trim();
  let type: AmPropertyType = 'float';
  let rawType = 'float';
  let value: AmPropertyValue = 0;

  if (def.kind === 'switch') {
    type = 'bool';
    rawType = 'bool';
    value = raw === 'true' || raw === '1';
  } else if (def.kind === 'selector') {
    type = 'int';
    rawType = 'int';
    const n = Number(raw);
    value = Number.isFinite(n) ? Math.round(n) : 0;
  } else if (def.kind === 'color') {
    type = 'color';
    rawType = 'color';
    value = parseAmColor(raw || '#ffffffff', SOLID_WHITE);
  } else if (def.kind === 'point') {
    type = 'vec2';
    rawType = 'vec2';
    const parts = raw.split(',').map((s) => Number(s.trim()));
    value = {
      x: Number.isFinite(parts[0]) ? parts[0]! : 0,
      y: Number.isFinite(parts[1]) ? parts[1]! : 0,
    };
  } else if (def.kind === 'xyz' || def.kind === 'hue-disc') {
    type = 'vec3';
    rawType = 'vec3';
    const parts = raw.split(',').map((s) => Number(s.trim()));
    value = {
      x: Number.isFinite(parts[0]) ? parts[0]! : 0,
      y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      z: Number.isFinite(parts[2]) ? parts[2]! : 0,
    };
  } else if (def.kind === 'orient') {
    type = 'quat';
    rawType = 'quat';
    const parts = raw.split(',').map((s) => Number(s.trim()));
    value = {
      x: Number.isFinite(parts[0]) ? parts[0]! : 0,
      y: Number.isFinite(parts[1]) ? parts[1]! : 0,
      z: Number.isFinite(parts[2]) ? parts[2]! : 0,
      w: Number.isFinite(parts[3]) ? parts[3]! : 1,
    };
  } else {
    const n = Number(raw);
    value = Number.isFinite(n) ? n : 0;
  }

  return {
    name: def.id,
    type,
    rawType,
    value,
    rawValue: raw || undefined,
    keyframes: [],
    keyed: false,
  };
}

interface LocalAssetsStatus {
  hasCatalog: boolean;
  hasSample: boolean;
  sampleName?: string;
}

function makeStaticKeyable<T>(value: T): AmKeyable<T> {
  return { value, keyframes: [], keyed: false };
}

function parseHexRgba(hex: string | undefined): SolidColor {
  if (!hex) return { r: 0, g: 0, b: 0, a: 1 };
  const clean = hex.trim().replace(/^#/, '');
  if (clean.length === 8) {
    return {
      a: parseInt(clean.slice(0, 2), 16) / 255,
      r: parseInt(clean.slice(2, 4), 16) / 255,
      g: parseInt(clean.slice(4, 6), 16) / 255,
      b: parseInt(clean.slice(6, 8), 16) / 255,
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
      a: 1,
    };
  }
  return { r: 0, g: 0, b: 0, a: 1 };
}

function makeDefaultTransform(width: number, height: number): AmTransform {
  return {
    location: makeStaticKeyable({ x: width / 2, y: height / 2, z: 0 }),
    pivot: makeStaticKeyable({ x: 0, y: 0 }),
    rotation: makeStaticKeyable(0),
    scale: makeStaticKeyable({ x: 1, y: 1 }),
    skew: makeStaticKeyable({ x: 0, y: 0 }),
    opacity: makeStaticKeyable(1),
    size: makeStaticKeyable(1),
    orientation: makeStaticKeyable(0),
  };
}

/**
 * Ensures parsed output conforms to the canonical AmProject shape whether
 * parseProject comes from the minimal Wave 1 parser or the full Wave 2 parser.
 */
function normalizeParsedProject(raw: unknown): AmProject {
  const input = raw as {
    scene?: Partial<AmProject['scene']>;
    media?: AmProject['media'];
    bookmarks?: number[];
    layers?: Array<Partial<AmLayer>>;
  };
  const sceneIn: Partial<AmProject['scene']> = input.scene ?? {};
  const width = typeof sceneIn.width === 'number' && sceneIn.width > 0 ? sceneIn.width : 540;
  const height = typeof sceneIn.height === 'number' && sceneIn.height > 0 ? sceneIn.height : 960;
  const fps = typeof sceneIn.fps === 'number' && sceneIn.fps > 0 ? sceneIn.fps : 60;
  const bgcolor = sceneIn.bgcolor ?? '#ff000000';

  const normalizedLayers: AmLayer[] = (input.layers ?? []).map((layer, idx) => {
    const effectIds = Array.isArray(layer.effectIds) ? layer.effectIds : [];
    const effects: AmEffect[] = Array.isArray(layer.effects)
      ? layer.effects
      : effectIds.map((id) => ({ id, properties: {}, propertyList: [] }));

    return {
      ...layer,
      tag: layer.tag ?? 'shape',
      id: layer.id ?? String(idx),
      startTime: typeof layer.startTime === 'number' ? layer.startTime : 0,
      endTime: typeof layer.endTime === 'number' ? layer.endTime : 0,
      transform: layer.transform ?? makeDefaultTransform(width, height),
      effects,
      effectIds: effectIds.length > 0 ? effectIds : effects.map((e) => e.id),
      edgeDecorations: Array.isArray(layer.edgeDecorations) ? layer.edgeDecorations : [],
      shapeProperties: layer.shapeProperties ?? {},
      nestedScene: layer.nestedScene ? normalizeParsedProject(layer.nestedScene) : undefined,
    };
  });

  return {
    scene: {
      ...sceneIn,
      title: sceneIn.title ?? '',
      width,
      height,
      fps,
      fphs: typeof sceneIn.fphs === 'number' ? sceneIn.fphs : Math.round(fps * 100),
      totalTime: typeof sceneIn.totalTime === 'number' ? sceneIn.totalTime : 0,
      bgcolor,
      bgcolorRgba: sceneIn.bgcolorRgba ?? parseHexRgba(bgcolor),
    },
    media: Array.isArray(input.media) ? input.media : [],
    bookmarks: Array.isArray(input.bookmarks) ? input.bookmarks : [],
    layers: normalizedLayers,
  };
}

function getUriBasename(uri: string): string {
  const withoutScheme = uri.replace(/^[a-z]+:\/\//i, '').replace(/^am:/i, '');
  const parts = withoutScheme.split(/[\\/]/);
  return parts[parts.length - 1] || uri;
}

function inferMediaKind(mimeOrName?: string): 'image' | 'video' | 'audio' | 'unknown' {
  const s = (mimeOrName ?? '').toLowerCase();
  if (s.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(s)) return 'image';
  if (s.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v)$/.test(s)) return 'video';
  if (s.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/.test(s)) return 'audio';
  return 'unknown';
}

const builtInCatalog: EffectCatalog = JSON.parse(catalogText);
const visibleEffectCount = builtInCatalog.effects.filter((e) => !e.internal).length;

const PANEL_LAYOUT_STORAGE_KEY = 'overshoot:ae-panel-layout:v1';

interface AePanelLayoutSizes {
  leftDockWidth: number;
  rightDockWidth: number;
  rightTopHeight: number;
  timelineHeight: number;
  timelineGutterWidth: number;
}

const DEFAULT_PANEL_LAYOUT: AePanelLayoutSizes = {
  leftDockWidth: 274,
  rightDockWidth: 312,
  rightTopHeight: 236,
  timelineHeight: 254,
  timelineGutterWidth: 288,
};

function loadSavedPanelLayout(): AePanelLayoutSizes {
  if (typeof window === 'undefined') return DEFAULT_PANEL_LAYOUT;
  try {
    const raw = window.localStorage.getItem(PANEL_LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_PANEL_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<AePanelLayoutSizes>;
    const pick = (v: unknown, fallback: number, min: number, max: number) =>
      typeof v === 'number' && Number.isFinite(v)
        ? Math.max(min, Math.min(max, Math.round(v)))
        : fallback;
    return {
      leftDockWidth: pick(parsed.leftDockWidth, DEFAULT_PANEL_LAYOUT.leftDockWidth, 180, 620),
      rightDockWidth: pick(parsed.rightDockWidth, DEFAULT_PANEL_LAYOUT.rightDockWidth, 220, 620),
      // Earlier defaults (114, 178) are too short for the preview cache controls: move them to the new default.
      rightTopHeight:
        parsed.rightTopHeight === 114 || parsed.rightTopHeight === 178
          ? DEFAULT_PANEL_LAYOUT.rightTopHeight
          : pick(parsed.rightTopHeight, DEFAULT_PANEL_LAYOUT.rightTopHeight, 76, 340),
      timelineHeight: pick(parsed.timelineHeight, DEFAULT_PANEL_LAYOUT.timelineHeight, 132, 720),
      timelineGutterWidth: pick(
        parsed.timelineGutterWidth,
        DEFAULT_PANEL_LAYOUT.timelineGutterWidth,
        180,
        480,
      ),
    };
  } catch {
    return DEFAULT_PANEL_LAYOUT;
  }
}

type LayerCommand =
  | 'twirl-keyed' | 'duplicate' | 'split' | 'delete' | 'precompose' | 'ungroup' | 'enter'
  | 'forward' | 'backward' | 'front' | 'back' | 'visibility' | 'lock'
  | 'add-effect' | 'paste-effect' | 'effect-controls'
  | 'in-to-playhead' | 'out-to-playhead' | 'trim-in' | 'trim-out';

/** Layer right-click menu, After Effects order and shortcuts. */
function layerMenuEntries(
  layer: AmLayer,
  ctx: { timeMs: number; hidden: boolean; revealed: boolean; canPaste: boolean; run: (command: LayerCommand) => void },
): ContextMenuEntry[] {
  const locked = Boolean(layer.locked);
  const item = (label: string, command: LayerCommand, shortcut?: string, disabled = false, checked?: boolean): ContextMenuEntry => ({
    kind: 'item', label, shortcut, disabled, checked, onClick: () => ctx.run(command),
  });
  const group = layer.tag === 'embedScene';
  return [
    item('Reveal Animated Properties', 'twirl-keyed', 'U', false, ctx.revealed),
    item('Effect Controls', 'effect-controls', 'F3'),
    item('Add Effect…', 'add-effect', undefined, locked),
    item('Paste Effect', 'paste-effect', undefined, locked || !ctx.canPaste),
    { kind: 'sep' },
    item('Duplicate', 'duplicate', 'Ctrl+D'),
    item('Split Layer', 'split', 'Ctrl+Shift+D', locked || !(layer.startTime + 32 < ctx.timeMs && ctx.timeMs < layer.endTime - 32)),
    item('Delete', 'delete', 'Delete', locked),
    { kind: 'sep' },
    ...(group
      ? [item('Open Pre-comp', 'enter'), item('Ungroup Pre-comp', 'ungroup', undefined, locked)]
      : [item('Pre-compose…', 'precompose', 'Ctrl+Shift+C', locked)]),
    { kind: 'sep' },
    { kind: 'label', label: 'Arrange' },
    item('Bring Layer to Front', 'front', 'Ctrl+Shift+]', locked),
    item('Bring Layer Forward', 'forward', 'Ctrl+]', locked),
    item('Send Layer Backward', 'backward', 'Ctrl+[', locked),
    item('Send Layer to Back', 'back', 'Ctrl+Shift+[', locked),
    { kind: 'sep' },
    { kind: 'label', label: 'Time' },
    item('Move In Point to Playhead', 'in-to-playhead', '[', locked),
    item('Move Out Point to Playhead', 'out-to-playhead', ']', locked),
    item('Trim In Point to Playhead', 'trim-in', 'Alt+[', locked || ctx.timeMs >= layer.endTime - 32),
    item('Trim Out Point to Playhead', 'trim-out', 'Alt+]', locked || ctx.timeMs <= layer.startTime + 32),
    { kind: 'sep' },
    item('Video (Visible)', 'visibility', undefined, false, !ctx.hidden),
    item('Lock', 'lock', 'Ctrl+L', false, locked),
  ];
}

function captureCanvasThumbnail(canvas: HTMLCanvasElement | null): string | undefined {
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return undefined;
  try {
    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const thumb = document.createElement('canvas');
    thumb.width = Math.max(2, Math.round(canvas.width * scale));
    thumb.height = Math.max(2, Math.round(canvas.height * scale));
    const ctx = thumb.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(canvas, 0, 0, thumb.width, thumb.height);
    return thumb.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}

export function App() {
  const [project, setProject] = useState<AmProject | null>(null);
  const [rawXml, setRawXml] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [localStatus, setLocalStatus] = useState<LocalAssetsStatus>({
    hasCatalog: false,
    hasSample: false,
  });

  const [currentTimeMs, setCurrentTimeMs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [loop, setLoop] = useState<boolean>(true);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [checkerboard, setCheckerboard] = useState<boolean>(false);
  const [isRecording, setIsRecording] = useState<boolean>(false);

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [twirl, setTwirl] = useState<Record<string, TwirlView>>({});
  const [graphKeys, setGraphKeys] = useState<KeyRef[]>([]);
  const [layerMenu, setLayerMenu] = useState<{ layerId: string; x: number; y: number } | null>(null);
  const [hiddenOverrides, setHiddenOverrides] = useState<Record<string, boolean>>({});
  const [stats, setStats] = useState<RenderStats | null>(null);
  const [layerStates, setLayerStates] = useState<LayerRenderState[]>([]);
  const [mediaAssets, setMediaAssets] = useState<MediaAssetEntry[]>([]);

  const [showMediaModal, setShowMediaModal] = useState<boolean>(false);
  const [showExportPanel, setShowExportPanel] = useState<boolean>(false);
  const [showSceneSettings, setShowSceneSettings] = useState<boolean>(false);
  const [showLibraryModal, setShowLibraryModal] = useState<boolean>(false);
  const [showLinkModal, setShowLinkModal] = useState<boolean>(false);
  const [linkModalMode, setLinkModalMode] = useState<'open' | 'import'>('open');
  const [initialLinkUrl, setInitialLinkUrl] = useState<string>('');
  const [addEffectLayerId, setAddEffectLayerId] = useState<string | null>(null);
  const [curveTarget, setCurveTarget] = useState<CurveEditorTarget | null>(null);
  const [scenePath, setScenePath] = useState<string[]>([]);
  const [copiedEffect, setCopiedEffect] = useState<AmEffect | null>(null);
  const [copiedCurve, setCopiedCurve] = useState<string | null>(null);
  const [waveformRevision, setWaveformRevision] = useState<number>(0);

  const [savedProjects, setSavedProjects] = useState<SavedProjectRecord[]>([]);
  const [savedFonts, setSavedFonts] = useState<SavedFontRecord[]>([]);
  const [activeLibraryId, setActiveLibraryId] = useState<string | null>(null);
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  const [hasEdits, setHasEdits] = useState<boolean>(false);
  const [historyMeta, setHistoryMeta] = useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  });
  const [loadingSample, setLoadingSample] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [toastMessage, setToastMessage] = useState<string>('');

  // After Effects Desktop Shell & Home Screen UI state
  const [viewMode, setViewMode] = useState<'home' | 'editor'>('home');
  const [workspacePreset, setWorkspacePreset] = useState<AeWorkspacePreset>('standard');
  const [leftDockTab, setLeftDockTab] = useState<LeftDockTab>('project');
  const [rightBottomTab, setRightBottomTab] = useState<RightBottomTab>('properties');
  const [showLeftDock, setShowLeftDock] = useState<boolean>(true);
  const [showRightDock, setShowRightDock] = useState<boolean>(true);
  const [showGizmo, setShowGizmo] = useState<boolean>(true);
  const [showHud, setShowHud] = useState<boolean>(true);
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const [focusedPanel, setFocusedPanel] = useState<
    'left' | 'comp' | 'right-top' | 'right-bottom' | 'timeline'
  >('comp');
  const [panelLayout, setPanelLayout] = useState<AePanelLayoutSizes>(loadSavedPanelLayout);
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1440,
    h: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));

  useEffect(() => {
    const onResize = () => {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(PANEL_LAYOUT_STORAGE_KEY, JSON.stringify(panelLayout));
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }, [panelLayout]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const topMediaInputRef = useRef<HTMLInputElement | null>(null);
  const rendererRef = useRef<AmSceneRenderer | null>(null);
  const historyRef = useRef<EditorHistory<AmProject> | null>(null);
  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const importProjectInputRef = useRef<HTMLInputElement | null>(null);

  const projectRef = useRef<AmProject | null>(null);
  const activeProjectRef = useRef<AmProject | null>(null);
  const scenePathRef = useRef<string[]>([]);
  const activeLibraryIdRef = useRef<string | null>(null);
  const fileNameRef = useRef<string>('');
  const copiedEffectRef = useRef<AmEffect | null>(null);
  const currentTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const loopRef = useRef<boolean>(true);
  const playbackRateRef = useRef<number>(1);
  const isRecordingRef = useRef<boolean>(false);
  const checkerboardRef = useRef<boolean>(false);
  const hiddenOverridesRef = useRef<Record<string, boolean>>({});
  const mediaFallbackMapRef = useRef<Map<string, MediaAssetEntry>>(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const renderAtTimeRef = useRef<(timeMs: number, playing: boolean) => void>(() => {});

  const activeSceneInfo = useMemo(
    () => (project ? getSceneAtPath(project, scenePath) : null),
    [project, scenePath],
  );
  const activeProject = activeSceneInfo?.project ?? project;
  const sceneBreadcrumbs = activeSceneInfo?.breadcrumbs ?? [];

  projectRef.current = project;
  activeProjectRef.current = activeProject;
  scenePathRef.current = scenePath;
  activeLibraryIdRef.current = activeLibraryId;
  fileNameRef.current = fileName;
  copiedEffectRef.current = copiedEffect;
  currentTimeRef.current = currentTimeMs;
  isPlayingRef.current = isPlaying;
  loopRef.current = loop;
  playbackRateRef.current = playbackRate;
  isRecordingRef.current = isRecording;
  checkerboardRef.current = checkerboard;
  hiddenOverridesRef.current = hiddenOverrides;

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage('');
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  const previewCache = usePreviewCache({
    rendererRef,
    canvasRef,
    activeProjectRef,
    currentTimeRef,
    isPlayingRef,
    isRecordingRef,
    checkerboardRef,
    hiddenOverridesRef,
    renderAtTimeRef,
    project,
    activeProject,
    isPlaying,
    isRecording,
    exportOpen: showExportPanel,
    editorVisible: viewMode !== 'home',
    currentTimeMs,
    hiddenOverrides,
    checkerboard,
    mediaAssets,
    startPlaybackFromStart: () => {
      currentTimeRef.current = 0;
      setCurrentTimeMs(0);
      isPlayingRef.current = true;
      setIsPlaying(true);
    },
    stopPlayback: () => {
      isPlayingRef.current = false;
      setIsPlaying(false);
    },
    showToast,
  });
  const {
    beforeRender: previewBeforeRender,
    cachedFrame: previewCachedFrame,
    abortBuild: previewAbortBuild,
    isBuilding: previewIsBuilding,
    isCachingForPlayback: previewIsCachingForPlayback,
    playbackFrame: previewPlaybackFrame,
    startRamPreview,
  } = previewCache;

  const syncMediaAssetsFromRenderer = useCallback((proj: AmProject | null) => {
    const renderer = rendererRef.current;
    const merged = new Map<string, MediaAssetEntry>();

    if (proj) {
      const registerTreeMedia = (scene: AmProject) => {
        for (const item of scene.media) {
          if (!merged.has(item.uri)) {
            merged.set(item.uri, {
              uri: item.uri,
              meta: item,
              status: 'missing',
              kind: inferMediaKind(item.type || item.filename || item.uri),
              width: item.width ?? 0,
              height: item.height ?? 0,
            });
          }
        }
        for (const layer of scene.layers) {
          if (layer.nestedScene) {
            registerTreeMedia(layer.nestedScene);
          }
        }
      };
      registerTreeMedia(proj);
    }

    for (const [uri, fallbackEntry] of mediaFallbackMapRef.current.entries()) {
      const existing = merged.get(uri);
      merged.set(uri, existing ? { ...existing, ...fallbackEntry, meta: fallbackEntry.meta ?? existing.meta } : fallbackEntry);
    }

    if (renderer) {
      const liveAssets = renderer.getMediaAssets();
      for (const entry of liveAssets) {
        const existing = merged.get(entry.uri);
        merged.set(entry.uri, existing ? { ...existing, ...entry, meta: entry.meta ?? existing.meta } : entry);
      }
    }

    setMediaAssets(Array.from(merged.values()));
  }, []);

  /** `audio`: play sound along (default: while playing). */
  const renderAtTime = useCallback((timeMs: number, playing: boolean, audio = playing) => {
    const renderer = rendererRef.current;
    const proj = activeProjectRef.current;
    if (!renderer || !proj) return;

    const totalTime = Math.max(0, proj.scene.totalTime);
    const clamped = totalTime > 0 ? Math.min(totalTime, Math.max(0, timeMs)) : 0;

    // Any interactive render (seek, step, edit) takes the canvas back from a preview cache build.
    previewBeforeRender(renderer);
    const frame = ramPreviewFrameAt(clamped, sceneFphs(proj));
    const cachedFrame = playing ? previewCachedFrame(proj, frame) : undefined;
    if (cachedFrame) {
      renderer.presentImage(cachedFrame);
      setStats((prev) => (prev ? { ...prev, frame, timeMs: clamped } : prev));
    } else {
      setStats(renderer.renderFrame(clamped));
    }
    const states = renderer.getLayerStates(clamped);
    renderer.syncAudio(clamped, audio, playbackRateRef.current);

    setLayerStates(states);
  }, [previewBeforeRender, previewCachedFrame]);
  renderAtTimeRef.current = renderAtTime;

  // Render the live preview at the size it is shown (After Effects' Auto resolution), not the
  // composition size: a 2160×3840 comp shown at 9% was drawing 8 MP per frame. Exports pass an
  // explicit size; recording turns the limit off because it captures the canvas itself.
  useEffect(() => {
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer) return;
    if (isRecording) {
      renderer.setViewportSize(null);
      return;
    }
    let frame = 0;
    const apply = () => {
      frame = 0;
      const dpr = window.devicePixelRatio || 1;
      const width = Math.round(canvas.clientWidth * dpr);
      const height = Math.round(canvas.clientHeight * dpr);
      if (!width || !height) return;
      renderer.setViewportSize({ width, height });
      if (!isPlayingRef.current) renderAtTimeRef.current(currentTimeRef.current, false);
    };
    const observer = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(apply);
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      renderer.setViewportSize(null);
    };
  }, [isRecording, activeProject]);

  // Initialize WebGL2 renderer once on mount
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      const renderer = createRenderer(canvas, {
        onAsyncFrameReady: (frameStats) => {
          setStats(frameStats);
        },
        onAudioDecoded: () => {
          setWaveformRevision((rev) => rev + 1);
        },
      });
      renderer.setCatalog(builtInCatalog);
      rendererRef.current = renderer;
      renderer.resize(540, 960);
      renderer.clear('#ff000000');

      const handleVisibilityChange = () => {
        if (document.hidden || !activeProjectRef.current || isPlayingRef.current || isRecordingRef.current) {
          return;
        }
        const refreshed = renderer.renderFrame(currentTimeRef.current);
        setStats(refreshed);
      };
      document.addEventListener('visibilitychange', handleVisibilityChange);

      return () => {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        renderer.dispose();
        rendererRef.current = null;
      };
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Load saved projects & register persisted custom fonts from IndexedDB on boot
  useEffect(() => {
    let cancelled = false;
    const hydrateLibrary = async () => {
      try {
        const [projectsList, fontsList] = await Promise.all([
          listSavedProjects(),
          listCustomFonts(),
        ]);
        if (cancelled) return;
        setSavedProjects(projectsList);
        setSavedFonts(fontsList);

        const renderer = rendererRef.current;
        if (renderer) {
          for (const font of fontsList) {
            await renderer.registerImportedFont(font.fileName, font.data);
          }
        }
      } catch {
        // IndexedDB unavailable in private mode; ignore gracefully
      }
    };
    void hydrateLibrary();
    return () => {
      cancelled = true;
    };
  }, []);

  // The optional sample is served by the development server.
  useEffect(() => {
    let cancelled = false;

    if (!import.meta.env.DEV) return;
    const probeLocalAssets = async () => {
      try {
        const res = await fetch('/__local/status', { cache: 'no-store' });
        if (!res.ok) return;
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('application/json')) return;
        const status = (await res.json()) as LocalAssetsStatus;
        if (cancelled) return;

        setLocalStatus({
          hasCatalog: Boolean(status.hasCatalog),
          hasSample: Boolean(status.hasSample),
          sampleName: status.sampleName,
        });

      } catch {
        // Strictly optional local dev endpoint — ignore silently in production builds
      }
    };

    void probeLocalAssets();
    return () => {
      cancelled = true;
    };
  }, []);

  const ensureActiveLibraryId = useCallback((): string => {
    if (activeLibraryIdRef.current) return activeLibraryIdRef.current;
    const id = generateLibraryId('proj');
    activeLibraryIdRef.current = id;
    setActiveLibraryId(id);
    return id;
  }, []);

  const persistCurrentProjectToLibrary = useCallback(
    async (opts?: { silent?: boolean }) => {
      const rootProj = projectRef.current;
      if (!rootProj) return;
      setAutoSaveStatus('saving');
      try {
        const id = ensureActiveLibraryId();
        const now = Date.now();
        const existing = savedProjects.find((p) => p.id === id);
        const xml = serializeProject(rootProj);
        const title = rootProj.scene.title || fileNameRef.current || 'Untitled Project';
        const record: SavedProjectRecord = {
          id,
          title,
          fileName: fileNameRef.current || `${title}.xml`,
          xml,
          width: rootProj.scene.width,
          height: rootProj.scene.height,
          fps: rootProj.scene.fps,
          totalTime: rootProj.scene.totalTime,
          layerCount: rootProj.layers.length,
          mediaCount: rootProj.media.length,
          thumbnailDataUrl: captureCanvasThumbnail(canvasRef.current) ?? existing?.thumbnailDataUrl,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        await saveProjectRecord(record);
        const refreshed = await listSavedProjects();
        setSavedProjects(refreshed);
        setLastSavedAt(now);
        setAutoSaveStatus('saved');
        if (!opts?.silent) {
          showToast(`Saved "${title}" to Library`);
        }
      } catch {
        setAutoSaveStatus('error');
        if (!opts?.silent) {
          showToast('Failed to save project to browser Library');
        }
      }
    },
    [ensureActiveLibraryId, savedProjects, showToast],
  );

  // Debounced auto-save to IndexedDB whenever project edits occur
  useEffect(() => {
    if (!project || !hasEdits) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistCurrentProjectToLibrary({ silent: true });
    }, 1800);
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [project, hasEdits, persistCurrentProjectToLibrary]);

  const loadXmlText = useCallback(
    (xmlText: string, sourceName: string, libraryId?: string, opts?: { silent?: boolean }): string | null => {
      try {
        const parsed = normalizeParsedProject(parseProject(xmlText));
        const renderer = rendererRef.current;

        mediaFallbackMapRef.current.clear();
        setIsPlaying(false);
        setCurrentTimeMs(0);
        currentTimeRef.current = 0;
        setScenePath([]);
        scenePathRef.current = [];
        setHiddenOverrides({});
        hiddenOverridesRef.current = {};
        setSelectedLayerId(parsed.layers[parsed.layers.length - 1]?.id ?? null);
        historyRef.current = new EditorHistory<AmProject>(parsed, 120);
        setHistoryMeta({ canUndo: false, canRedo: false });
        setHasEdits(false);
        setProject(parsed);
        projectRef.current = parsed;
        activeProjectRef.current = parsed;
        setRawXml(xmlText);
        setFileName(sourceName);
        fileNameRef.current = sourceName;
        const resolvedId = libraryId ?? generateLibraryId('proj');
        setActiveLibraryId(resolvedId);
        activeLibraryIdRef.current = resolvedId;
        setAutoSaveStatus(libraryId ? 'saved' : 'idle');
        setErrorMessage('');

        if (renderer) {
          renderer.resize(
            Math.max(1, parsed.scene.width || 540),
            Math.max(1, parsed.scene.height || 960),
          );
          renderer.setProject(parsed);
          renderer.setCheckerboard(checkerboard);
          renderer.setAudioMuted(muted);
          renderer.clear(parsed.scene.bgcolor);
          // Avoid a full-composition render while the viewport effect catches up.
          // Large portrait projects can otherwise render at their full scene size
          // once here and then immediately render again at the on-screen size.
          const canvas = canvasRef.current;
          if (!isRecordingRef.current && canvas) {
            const dpr = window.devicePixelRatio || 1;
            const width = Math.round(canvas.clientWidth * dpr);
            const height = Math.round(canvas.clientHeight * dpr);
            if (width > 0 && height > 0) renderer.setViewportSize({ width, height });
          }
          const initialStats = renderer.renderFrame(0);
          const initialStates = renderer.getLayerStates(0);
          renderer.syncAudio(0, false, playbackRateRef.current);
          setStats(initialStats);
          setLayerStates(initialStates);
        }

        syncMediaAssetsFromRenderer(parsed);
        setViewMode('editor');
        setFocusedPanel('comp');
        if (!opts?.silent) {
          showToast(
            `Loaded "${parsed.scene.title || sourceName}" (${parsed.layers.length} layers, ${parsed.media.length} media)`,
          );
        }
        return resolvedId;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [checkerboard, muted, showToast, syncMediaAssetsFromRenderer],
  );

  const handleImportUnpackedPackage = useCallback(
    async (pkg: UnpackedProjectPackage, sceneIndex = 0) => {
      const scene = pkg.scenes[sceneIndex] ?? pkg.scenes[0];
      if (!scene) {
        setErrorMessage('No valid scene found in package.');
        return;
      }

      const projId = loadXmlText(scene.xml, scene.fileName, undefined, { silent: true });
      if (!projId) return;

      const renderer = rendererRef.current;

      // Register bundled fonts (if any) into renderer & IndexedDB library
      let installedFonts = 0;
      if (pkg.fonts.length > 0) {
        for (const font of pkg.fonts) {
          try {
            const fontFile = new File([font.data], font.fileName, { type: 'application/octet-stream' });
            const saved = await saveCustomFont(fontFile);
            if (renderer) {
              await renderer.registerImportedFont(saved.fileName, saved.data);
            }
            installedFonts += 1;
          } catch {
            // Skip invalid/duplicate font entries gracefully
          }
        }
        if (installedFonts > 0) {
          try {
            setSavedFonts(await listCustomFonts());
          } catch {
            // ignore
          }
        }
      }

      // Auto-relink all media files extracted from the package
      let relinkedCount = 0;
      if (renderer && scene.linkedMedia.length > 0) {
        for (const media of scene.linkedMedia) {
          try {
            const entry = await renderer.linkMediaFile(media.uri, media.blob, media.fileName);
            if (activeLibraryIdRef.current !== projId) return;
            const root = projectRef.current;
            if (root && entry.kind === 'audio' && entry.durationMs) {
              const adjusted = relinkAudioDuration(root, entry.uri, entry.durationMs, media.fileName);
              if (adjusted !== root) {
                projectRef.current = adjusted;
                activeProjectRef.current = adjusted;
                setProject(adjusted);
                renderer.updateProject(adjusted);
              }
            }
            mediaFallbackMapRef.current.set(media.uri, {
              ...entry,
              status: 'linked',
              fileName: media.fileName,
            });
            void saveProjectMediaBlob(projId, media.uri, media.fileName, media.blob).catch(() => {});
            relinkedCount += 1;
          } catch {
            // Keep unlinked entry as missing so user can manually relink if needed
          }
        }
      }

      if (activeLibraryIdRef.current !== projId) return;

      if (projectRef.current) {
        syncMediaAssetsFromRenderer(projectRef.current);
        renderAtTime(0, false);
        void persistCurrentProjectToLibrary({ silent: true });
      }

      const parts = [`${scene.layerCount} layers`];
      if (scene.mediaCount > 0) {
        parts.push(
          relinkedCount > 0
            ? `${relinkedCount}/${scene.mediaCount} media auto-relinked`
            : `${scene.mediaCount} media`,
        );
      }
      if (installedFonts > 0) {
        parts.push(`${installedFonts} font${installedFonts > 1 ? 's' : ''}`);
      }
      showToast(`Loaded "${scene.title}" (${parts.join(' · ')})`);
    },
    [loadXmlText, persistCurrentProjectToLibrary, renderAtTime, showToast, syncMediaAssetsFromRenderer],
  );

  // Support shareable ?open=<project-url> launch query parameter
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const openParam = params.get('open') || params.get('url');
    if (!openParam) return;
    const parsed = parseProjectLink(openParam) ?? (extractProjectLinkFromText(openParam) ? parseProjectLink(extractProjectLinkFromText(openParam)!) : null);
    if (!parsed) return;
    setLinkModalMode('open');
    setInitialLinkUrl(parsed.toString());
    setShowLinkModal(true);
    try {
      params.delete('open');
      params.delete('url');
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // ignore history errors
    }
  }, []);

  const handleOpenXmlFile = useCallback(
    (file: File) => {
      void file
        .arrayBuffer()
        .then((buf) => {
          const pkg = unpackProjectPayload(new Uint8Array(buf), file.name);
          return handleImportUnpackedPackage(pkg, 0);
        })
        .catch((err) => setErrorMessage(err instanceof Error ? err.message : String(err)));
    },
    [handleImportUnpackedPackage],
  );

  const handleXmlInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      handleOpenXmlFile(file);
    }
  };

  const handleLoadLocalSample = useCallback(async () => {
    setLoadingSample(true);
    setErrorMessage('');
    try {
      const res = await fetch('/__local/sample.xml', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Failed to fetch local sample (${res.status})`);
      }
      const text = await res.text();
      loadXmlText(text, localStatus.sampleName ?? 'prstdap-1182.xml');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSample(false);
    }
  }, [loadXmlText, localStatus.sampleName]);

  // Playback requestAnimationFrame loop
  useEffect(() => {
    if (!isPlaying || isRecording || !activeProject) return;

    const totalTime = Math.max(0, activeProject.scene.totalTime);
    if (totalTime <= 0) {
      setIsPlaying(false);
      return;
    }

    let rafId = 0;
    let lastTimestamp = performance.now();
    let lastHoldAt = -Infinity;

    const tick = (now: number) => {
      if (!isPlayingRef.current || isRecordingRef.current) return;
      const dtMs = Math.min(100, Math.max(0, now - lastTimestamp));
      lastTimestamp = now;

      let nextTime = currentTimeRef.current + dtMs * playbackRateRef.current;

      if (nextTime >= totalTime) {
        if (loopRef.current) {
          nextTime = totalTime > 0 ? nextTime % totalTime : 0;
        } else {
          nextTime = totalTime;
          currentTimeRef.current = nextTime;
          setCurrentTimeMs(nextTime);
          renderAtTime(nextTime, false);
          setIsPlaying(false);
          return;
        }
      }

      // RAM Preview on: hold the playhead until the next frame is cached.
      const proj = activeProjectRef.current;
      if (proj && previewPlaybackFrame(proj, ramPreviewFrameAt(nextTime, sceneFphs(proj))) === 'wait') {
        rendererRef.current?.syncAudio(currentTimeRef.current, false);
        lastHoldAt = now;
        rafId = requestAnimationFrame(tick);
        return;
      }

      currentTimeRef.current = nextTime;
      setCurrentTimeMs(nextTime);
      // Muted while playback keeps waiting for frames (slower than real time), like After Effects.
      renderAtTime(nextTime, true, now - lastHoldAt > 300);

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      rendererRef.current?.syncAudio(currentTimeRef.current, false, playbackRateRef.current);
      // Show the paused frame at full quality instead of the (possibly lower-res) RAM preview frame.
      // Skipped while a RAM preview build owns the canvas: rendering here would cancel it.
      if (!previewIsBuilding() && activeProjectRef.current) {
        renderAtTime(currentTimeRef.current, false);
      }
    };
  }, [isPlaying, isRecording, activeProject, renderAtTime, previewPlaybackFrame]);

  const handleSeek = useCallback(
    (timeMs: number) => {
      const proj = activeProjectRef.current;
      if (!proj) return;
      const total = Math.max(0, proj.scene.totalTime);
      const clamped = Math.min(total, Math.max(0, timeMs));
      currentTimeRef.current = clamped;
      setCurrentTimeMs(clamped);
      renderAtTime(clamped, isPlayingRef.current);
    },
    [renderAtTime],
  );

  // Stable: ProjectLibraryModal re-runs its open/close effect (3 state resets) whenever onClose changes,
  // which was every playback frame with an inline arrow.
  const closeLibraryModal = useCallback(() => setShowLibraryModal(false), []);

  const handleTogglePlay = useCallback(() => {
    const proj = activeProjectRef.current;
    if (!proj || isRecordingRef.current) return;
    // Pressing Play while frames are being cached for playback cancels it, like After Effects.
    if (previewIsCachingForPlayback()) {
      previewAbortBuild();
      return;
    }
    previewAbortBuild();
    if (!isPlayingRef.current && proj.scene.totalTime > 0 && currentTimeRef.current >= proj.scene.totalTime) {
      currentTimeRef.current = 0;
      setCurrentTimeMs(0);
    }
    setIsPlaying((prev) => !prev);
  }, [previewAbortBuild, previewIsCachingForPlayback]);

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      const proj = activeProjectRef.current;
      if (!proj || isRecordingRef.current) return;
      setIsPlaying(false);
      const fps = proj.scene.fps > 0 ? proj.scene.fps : 60;
      const fphs = proj.scene.fphs > 0 ? proj.scene.fphs : Math.round(fps * 100);
      const currentFrame = frameNumberFromTime(currentTimeRef.current, fphs);
      const targetFrame = Math.max(0, currentFrame + deltaFrames);
      const nextTime = timeFromFrameNumber(targetFrame, fphs);
      handleSeek(nextTime);
    },
    [handleSeek],
  );

  const handleJumpStart = useCallback(() => {
    if (isRecordingRef.current) return;
    handleSeek(0);
  }, [handleSeek]);

  const handleJumpEnd = useCallback(() => {
    const proj = activeProjectRef.current;
    if (!proj || isRecordingRef.current) return;
    setIsPlaying(false);
    handleSeek(proj.scene.totalTime);
  }, [handleSeek]);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      rendererRef.current?.setAudioMuted(next);
      return next;
    });
  }, []);

  const handleToggleCheckerboard = useCallback(() => {
    const next = !checkerboardRef.current;
    checkerboardRef.current = next;
    setCheckerboard(next);
    rendererRef.current?.setCheckerboard(next);
    if (projectRef.current) {
      renderAtTime(currentTimeRef.current, isPlayingRef.current);
    }
  }, [renderAtTime]);

  const handleToggleLayerVisibility = useCallback(
    (layer: AmLayer) => {
      const prevMap = hiddenOverridesRef.current;
      const currentHidden = prevMap[layer.id] !== undefined ? prevMap[layer.id] : Boolean(layer.hidden);
      const nextHidden = !currentHidden;
      const nextMap = { ...prevMap, [layer.id]: nextHidden };
      hiddenOverridesRef.current = nextMap;
      setHiddenOverrides(nextMap);
      rendererRef.current?.setLayerVisibilityOverride(layer.id, nextHidden);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
    },
    [renderAtTime],
  );

  const handleGenerateSyntheticOne = useCallback(
    (uri: string, label?: string) => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const entry = renderer.generateSyntheticMedia(uri, label);
      mediaFallbackMapRef.current.set(uri, entry);
      syncMediaAssetsFromRenderer(projectRef.current);
      if (projectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
    },
    [renderAtTime, syncMediaAssetsFromRenderer],
  );

  const handleGenerateSyntheticMissing = useCallback(() => {
    const renderer = rendererRef.current;
    const proj = projectRef.current;
    if (!renderer || !proj) return;

    for (const asset of mediaAssets) {
      if (asset.status === 'missing') {
        const label =
          asset.meta?.filename || asset.meta?.title || getUriBasename(asset.uri);
        const entry = renderer.generateSyntheticMedia(asset.uri, label);
        mediaFallbackMapRef.current.set(asset.uri, entry);
      }
    }

    syncMediaAssetsFromRenderer(proj);
    renderAtTime(currentTimeRef.current, isPlayingRef.current);
  }, [mediaAssets, renderAtTime, syncMediaAssetsFromRenderer]);

  const handleRecordingChange = useCallback((recording: boolean) => {
    setIsRecording(recording);
    if (recording) {
      setIsPlaying(false);
    }
  }, []);

  const syncHistoryMeta = useCallback(() => {
    const h = historyRef.current;
    setHistoryMeta({
      canUndo: Boolean(h?.canUndo),
      canRedo: Boolean(h?.canRedo),
    });
  }, []);

  const applyEditedProject = useCallback(
    (nextRoot: AmProject, recordHistory: boolean, txKey?: string) => {
      if (recordHistory) {
        if (!historyRef.current) {
          historyRef.current = new EditorHistory<AmProject>(nextRoot, 120);
        } else {
          historyRef.current.push(nextRoot, txKey);
        }
        syncHistoryMeta();
      }
      setHasEdits(true);
      setProject(nextRoot);
      projectRef.current = nextRoot;

      // Resolve active scene at current drill-down path (pop back to root if group was removed by Undo)
      let resolvedPath = scenePathRef.current;
      let nextSceneInfo = getSceneAtPath(nextRoot, resolvedPath);
      if (!nextSceneInfo && resolvedPath.length > 0) {
        resolvedPath = [];
        scenePathRef.current = [];
        setScenePath([]);
        nextSceneInfo = getSceneAtPath(nextRoot, []);
      }
      const nextActive = nextSceneInfo?.project ?? nextRoot;
      activeProjectRef.current = nextActive;

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.updateProject(nextActive);
        const clamped =
          nextActive.scene.totalTime > 0
            ? Math.min(nextActive.scene.totalTime, Math.max(0, currentTimeRef.current))
            : 0;
        if (clamped !== currentTimeRef.current) {
          currentTimeRef.current = clamped;
          setCurrentTimeMs(clamped);
        }
        const frameStats = renderer.renderFrame(clamped);
        const states = renderer.getLayerStates(clamped);
        renderer.syncAudio(clamped, isPlayingRef.current, playbackRateRef.current);
        setStats(frameStats);
        setLayerStates(states);
      }
      syncMediaAssetsFromRenderer(nextRoot);
    },
    [syncHistoryMeta, syncMediaAssetsFromRenderer],
  );

  const commitProjectEdit = useCallback(
    (nextRoot: AmProject, txKey?: string) => {
      applyEditedProject(nextRoot, true, txKey);
    },
    [applyEditedProject],
  );

  const commitActiveSceneEdit = useCallback(
    (updater: (sub: AmProject) => AmProject, txKey?: string) => {
      const root = projectRef.current;
      if (!root) return;
      const path = scenePathRef.current;
      const nextRoot = path.length === 0 ? updater(root) : updateSceneAtPath(root, path, updater);
      commitProjectEdit(nextRoot, txKey);
    },
    [commitProjectEdit],
  );

  const handleSetCropMode = useCallback(
    (mode: AmTextureCropMode, uri?: string) => {
      const root = projectRef.current;
      if (!root) return;
      const next = setMediaFillMode(root, mode, uri);
      if (next !== root) commitProjectEdit(next);
    },
    [commitProjectEdit],
  );

  const updateLinkedAudio = useCallback((entry: MediaAssetEntry, fileName: string) => {
    const root = projectRef.current;
    if (!root || entry.kind !== 'audio' || !entry.durationMs) return;
    const next = relinkAudioDuration(root, entry.uri, entry.durationMs, fileName);
    if (next !== root) commitProjectEdit(next);
  }, [commitProjectEdit]);

  const handleLinkFile = useCallback(
    async (uri: string, file: File) => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      const projId = ensureActiveLibraryId();
      const entry = await renderer.linkMediaFile(uri, file, file.name);
      if (activeLibraryIdRef.current !== projId) return;
      updateLinkedAudio(entry, file.name);
      // Persist user-linked media blob to IndexedDB for auto-relink on reload
      if (projectRef.current) {
        void saveProjectMediaBlob(projId, uri, file.name, file).catch(() => {});
        setHasEdits(true);
      }
      // Ensure UI updates cleanly both with real renderer and stub
      const normalizedEntry: MediaAssetEntry = {
        ...entry,
        status: entry.status === 'missing' ? 'linked' : entry.status,
        fileName: entry.fileName || file.name,
        kind: entry.kind !== 'unknown' ? entry.kind : inferMediaKind(file.type || file.name),
      };
      mediaFallbackMapRef.current.set(uri, normalizedEntry);
      syncMediaAssetsFromRenderer(projectRef.current);
      if (activeProjectRef.current) {
        renderAtTime(currentTimeRef.current, isPlayingRef.current);
      }
    },
    [ensureActiveLibraryId, renderAtTime, syncMediaAssetsFromRenderer, updateLinkedAudio],
  );

  const handleAutoMatchFiles = useCallback(
    async (files: File[]): Promise<{ matched: number; unmatched: string[] }> => {
      const proj = projectRef.current;
      const renderer = rendererRef.current;
      if (!proj || !renderer || files.length === 0) {
        return { matched: 0, unmatched: files.map((f) => f.name) };
      }

      // Build case-insensitive lookup table: normalized key -> matching URIs
      const keyToUris = new Map<string, string[]>();
      const registerKey = (rawKey: string | undefined, uri: string) => {
        if (!rawKey) return;
        const key = rawKey.trim().toLowerCase();
        if (!key) return;
        const list = keyToUris.get(key) ?? [];
        if (!list.includes(uri)) {
          list.push(uri);
          keyToUris.set(key, list);
        }
      };

      for (const item of proj.media) {
        registerKey(item.filename, item.uri);
        registerKey(item.title, item.uri);
        registerKey(getUriBasename(item.uri), item.uri);
      }

      let matched = 0;
      const unmatched: string[] = [];

      for (const file of files) {
        const lowerName = file.name.trim().toLowerCase();
        const targetUris = keyToUris.get(lowerName);
        if (!targetUris || targetUris.length === 0) {
          unmatched.push(file.name);
          continue;
        }
        for (const uri of targetUris) {
          await handleLinkFile(uri, file);
        }
        matched += 1;
      }

      return { matched, unmatched };
    },
    [handleLinkFile],
  );

  const navigateScenePath = useCallback(
    (nextPath: string[]) => {
      const root = projectRef.current;
      if (!root) return;
      const info = getSceneAtPath(root, nextPath);
      if (!info) return;

      setIsPlaying(false);
      setScenePath(nextPath);
      scenePathRef.current = nextPath;
      activeProjectRef.current = info.project;
      setHiddenOverrides({});
      hiddenOverridesRef.current = {};
      setCurrentTimeMs(0);
      currentTimeRef.current = 0;
      setSelectedLayerId(info.project.layers[info.project.layers.length - 1]?.id ?? null);

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.updateProject(info.project);
        // Clear stale layer visibility overrides from the previous scene scope
        for (const l of info.project.layers) {
          renderer.setLayerVisibilityOverride(l.id, null);
        }
        const frameStats = renderer.renderFrame(0);
        const states = renderer.getLayerStates(0);
        renderer.syncAudio(0, false, playbackRateRef.current);
        setStats(frameStats);
        setLayerStates(states);
      }
    },
    [],
  );

  const handleUndo = useCallback(() => {
    const h = historyRef.current;
    if (!h || !h.canUndo) return;
    const prev = h.undo();
    if (prev) {
      syncHistoryMeta();
      applyEditedProject(prev, false);
      showToast('Undo');
    }
  }, [applyEditedProject, showToast, syncHistoryMeta]);

  const handleRedo = useCallback(() => {
    const h = historyRef.current;
    if (!h || !h.canRedo) return;
    const next = h.redo();
    if (next) {
      syncHistoryMeta();
      applyEditedProject(next, false);
      showToast('Redo');
    }
  }, [applyEditedProject, showToast, syncHistoryMeta]);

  const handleCreateBlankProject = useCallback(
    (opts?: Partial<NewCompPresetOptions>) => {
      const title = opts?.title?.trim() || 'Comp 1';
      const width = opts?.width ?? 1080;
      const height = opts?.height ?? 1920;
      const fps = opts?.fps ?? 60;
      const totalTime = opts?.totalTime ?? 5000;
      const bgcolor = opts?.bgcolor ?? '#ff0d0d0d';
      const safeFile = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'untitled'}.xml`;

      const blank = createBlankProject({
        title,
        width,
        height,
        fps,
        totalTime,
        bgcolor,
      });
      const withStarter = addLayer(blank, 'text', 0);
      const proj = updateLayerText(withStarter.project, withStarter.layerId, {
        content: 'Overshoot',
        fontSize: 36,
      });
      const renderer = rendererRef.current;

      mediaFallbackMapRef.current.clear();
      setIsPlaying(false);
      setCurrentTimeMs(0);
      currentTimeRef.current = 0;
      setScenePath([]);
      scenePathRef.current = [];
      setHiddenOverrides({});
      hiddenOverridesRef.current = {};
      setSelectedLayerId(withStarter.layerId);
      historyRef.current = new EditorHistory<AmProject>(proj, 120);
      setHistoryMeta({ canUndo: false, canRedo: false });
      setHasEdits(true);
      setProject(proj);
      projectRef.current = proj;
      activeProjectRef.current = proj;
      setRawXml(null);
      setFileName(safeFile);
      fileNameRef.current = safeFile;
      const newId = generateLibraryId('proj');
      setActiveLibraryId(newId);
      activeLibraryIdRef.current = newId;
      setAutoSaveStatus('idle');
      setErrorMessage('');
      setShowLibraryModal(false);
      setViewMode('editor');
      setFocusedPanel('comp');

      if (renderer) {
        renderer.setProject(proj);
        renderer.setCheckerboard(checkerboard);
        renderer.setAudioMuted(muted);
        const initialStats = renderer.renderFrame(0);
        const initialStates = renderer.getLayerStates(0);
        setStats(initialStats);
        setLayerStates(initialStates);
      }

      syncMediaAssetsFromRenderer(proj);
      showToast(`Created ${title} (${width}×${height} · ${fps}fps)`);
    },
    [checkerboard, muted, showToast, syncMediaAssetsFromRenderer],
  );

  const handleAddMediaFilesAsLayers = useCallback(
    async (files: File[], startTimeMs?: number) => {
      const renderer = rendererRef.current;
      const root = projectRef.current;
      if (!renderer || !root || files.length === 0) return;

      const projId = ensureActiveLibraryId();
      let lastAddedLayerId: string | null = null;
      let addedCount = 0;

      for (const file of files) {
        try {
          const uri = `local://${generateLibraryId('media')}/${encodeURIComponent(file.name)}`;
          const entry = await renderer.linkMediaFile(uri, file, file.name);
          if (activeLibraryIdRef.current !== projId) return;
          void saveProjectMediaBlob(projId, uri, file.name, file).catch(() => {});

          const kind =
            entry.kind === 'audio' || entry.kind === 'video' || entry.kind === 'image'
              ? entry.kind
              : inferMediaKind(file.type || file.name) === 'audio'
                ? 'audio'
                : inferMediaKind(file.type || file.name) === 'video'
                  ? 'video'
                  : 'image';

          mediaFallbackMapRef.current.set(uri, {
            ...entry,
            status: 'linked',
            fileName: file.name,
            kind,
          });

          let createdId = '';
          commitActiveSceneEdit((sub) => {
            const res = addMediaLayer(sub, {
              kind,
              uri,
              fileName: file.name,
              width: entry.width || undefined,
              height: entry.height || undefined,
              durationMs: entry.durationMs,
              startTimeMs: Math.round(startTimeMs ?? currentTimeRef.current),
              mimeType: file.type || undefined,
            });
            createdId = res.layerId;
            return res.project;
          });
          if (createdId) {
            lastAddedLayerId = createdId;
            addedCount += 1;
          }
        } catch (err) {
          setErrorMessage(
            `Failed to import "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      if (lastAddedLayerId) {
        setSelectedLayerId(lastAddedLayerId);
      }
      if (addedCount > 0) {
        showToast(`Imported ${addedCount} media layer${addedCount > 1 ? 's' : ''}`);
      }
    },
    [commitActiveSceneEdit, ensureActiveLibraryId, showToast],
  );

  const handleOpenSavedProject = useCallback(
    async (record: SavedProjectRecord) => {
      loadXmlText(record.xml, record.fileName, record.id);
      setShowLibraryModal(false);

      const renderer = rendererRef.current;
      if (!renderer) return;
      try {
        const blobs = await listProjectMediaBlobs(record.id);
        let relinked = 0;
        for (const item of blobs) {
          const entry = await renderer.linkMediaFile(item.uri, item.blob, item.fileName);
          if (activeLibraryIdRef.current !== record.id) return;
          updateLinkedAudio(entry, item.fileName);
          mediaFallbackMapRef.current.set(item.uri, {
            ...entry,
            status: 'linked',
            fileName: item.fileName,
          });
          relinked += 1;
        }
        if (relinked > 0 && projectRef.current) {
          syncMediaAssetsFromRenderer(projectRef.current);
          renderAtTime(currentTimeRef.current, false);
          showToast(`Opened "${record.title}" (auto-relinked ${relinked} media file${relinked > 1 ? 's' : ''})`);
        }
      } catch {
        // Ignore media restore errors; user can still relink manually
      }
    },
    [loadXmlText, renderAtTime, showToast, syncMediaAssetsFromRenderer, updateLinkedAudio],
  );

  const handleImportProjectIntoWorkspaceFromXmlAndBlobs = useCallback(
    async (
      xmlText: string,
      titleHint: string,
      mediaEntries: Array<{ uri: string; fileName: string; blob: Blob }>,
      bundledFonts?: Array<{ fileName: string; data: ArrayBuffer }>,
    ) => {
      const root = projectRef.current;
      const renderer = rendererRef.current;
      if (!root) {
        setErrorMessage('Open or create a composition first before importing another project into the workspace.');
        return;
      }

      const importedParsed = normalizeParsedProject(parseProject(xmlText));
      const projId = ensureActiveLibraryId();
      const currentPath = scenePathRef.current;

      let uriRemap: Record<string, string> = {};
      let createdLayerId = '';
      let addedMediaCount = 0;

      const label = (titleHint || importedParsed.scene.title || 'Imported Comp').trim();
      const startTimeMs = Math.round(currentTimeRef.current);

      if (currentPath.length === 0) {
        const res = importProjectAsEmbedScene(root, importedParsed, { label, startTimeMs });
        uriRemap = res.uriRemap;
        createdLayerId = res.layerId;
        addedMediaCount = res.addedMediaCount;
        commitProjectEdit(res.project);
      } else {
        // Compute collision-free import against full root, then insert pre-comp into active nested scene
        const rootCheck = importProjectAsEmbedScene(root, importedParsed, { label, startTimeMs });
        uriRemap = rootCheck.uriRemap;
        createdLayerId = rootCheck.layerId;
        addedMediaCount = rootCheck.addedMediaCount;
        const importedLayer = rootCheck.project.layers[rootCheck.project.layers.length - 1]!;
        const nextWithSub = updateSceneAtPath(root, currentPath, (sub) => ({
          ...sub,
          scene: {
            ...sub.scene,
            totalTime: Math.max(sub.scene.totalTime, importedLayer.endTime),
          },
          layers: [...sub.layers, importedLayer],
        }));
        const nextRoot: AmProject = {
          ...nextWithSub,
          media: rootCheck.project.media,
        };
        commitProjectEdit(nextRoot);
      }

      if (createdLayerId) {
        setSelectedLayerId(createdLayerId);
      }

      // Register any bundled fonts
      let installedFonts = 0;
      if (bundledFonts && bundledFonts.length > 0) {
        for (const font of bundledFonts) {
          try {
            const fontFile = new File([font.data], font.fileName, { type: 'application/octet-stream' });
            const saved = await saveCustomFont(fontFile);
            if (renderer) {
              await renderer.registerImportedFont(saved.fileName, saved.data);
            }
            installedFonts += 1;
          } catch {
            // Skip invalid/duplicate fonts gracefully
          }
        }
        if (installedFonts > 0) {
          try {
            setSavedFonts(await listCustomFonts());
          } catch {
            // ignore
          }
        }
      }

      // Link all imported media blobs using their collision-free remapped URIs
      let linkedCount = 0;
      if (renderer && mediaEntries.length > 0) {
        for (const media of mediaEntries) {
          const targetUri = uriRemap[media.uri] ?? media.uri;
          try {
            const entry = await renderer.linkMediaFile(targetUri, media.blob, media.fileName);
            if (activeLibraryIdRef.current !== projId) return;
            mediaFallbackMapRef.current.set(targetUri, {
              ...entry,
              status: 'linked',
              fileName: media.fileName,
            });
            void saveProjectMediaBlob(projId, targetUri, media.fileName, media.blob).catch(() => {});
            linkedCount += 1;
          } catch {
            // Leave unlinked entry available for manual relink
          }
        }
      }

      if (activeLibraryIdRef.current !== projId) return;

      if (projectRef.current) {
        syncMediaAssetsFromRenderer(projectRef.current);
        renderAtTime(currentTimeRef.current, false);
        void persistCurrentProjectToLibrary({ silent: true });
      }

      const detailParts = [`${importedParsed.layers.length} layers`];
      if (linkedCount > 0 || addedMediaCount > 0) {
        detailParts.push(`${linkedCount}/${Math.max(linkedCount, addedMediaCount)} shared media linked`);
      }
      if (installedFonts > 0) {
        detailParts.push(`${installedFonts} font${installedFonts > 1 ? 's' : ''}`);
      }
      showToast(`Imported "${label}" into workspace (${detailParts.join(' · ')})`);
    },
    [
      commitProjectEdit,
      ensureActiveLibraryId,
      persistCurrentProjectToLibrary,
      renderAtTime,
      showToast,
      syncMediaAssetsFromRenderer,
    ],
  );

  const handleImportPackageIntoWorkspace = useCallback(
    async (pkg: UnpackedProjectPackage, sceneIndex = 0) => {
      const scene = pkg.scenes[sceneIndex] ?? pkg.scenes[0];
      if (!scene) {
        setErrorMessage('No valid scene found in package.');
        return;
      }
      await handleImportProjectIntoWorkspaceFromXmlAndBlobs(
        scene.xml,
        scene.title,
        scene.linkedMedia.map((m) => ({ uri: m.uri, fileName: m.fileName, blob: m.blob })),
        pkg.fonts,
      );
    },
    [handleImportProjectIntoWorkspaceFromXmlAndBlobs],
  );

  const handleImportProjectFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void file
      .arrayBuffer()
      .then((buf) => {
        const pkg = unpackProjectPayload(new Uint8Array(buf), file.name);
        return handleImportPackageIntoWorkspace(pkg, 0);
      })
      .catch((err) => setErrorMessage(err instanceof Error ? err.message : String(err)));
  };

  const handleImportSavedProjectIntoWorkspace = useCallback(
    async (record: SavedProjectRecord) => {
      setShowLibraryModal(false);
      try {
        const blobs = await listProjectMediaBlobs(record.id);
        await handleImportProjectIntoWorkspaceFromXmlAndBlobs(
          record.xml,
          record.title,
          blobs.map((b) => ({ uri: b.uri, fileName: b.fileName, blob: b.blob })),
        );
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [handleImportProjectIntoWorkspaceFromXmlAndBlobs],
  );

  const handleAddSharedAssetToTimeline = useCallback(
    (asset: MediaAssetEntry, startTimeMs?: number) => {
      const root = projectRef.current;
      if (!root) return;
      const displayName =
        asset.fileName || asset.meta?.filename || asset.meta?.title || getUriBasename(asset.uri);
      const kind: 'image' | 'video' | 'audio' =
        asset.kind === 'audio' || asset.kind === 'video' || asset.kind === 'image'
          ? asset.kind
          : inferMediaKind(asset.meta?.type || displayName) === 'audio'
            ? 'audio'
            : inferMediaKind(asset.meta?.type || displayName) === 'video'
              ? 'video'
              : 'image';

      let createdId = '';
      commitActiveSceneEdit((sub) => {
        const res = addMediaLayer(sub, {
          kind,
          uri: asset.uri,
          fileName: displayName,
          width: asset.width || asset.meta?.width || undefined,
          height: asset.height || asset.meta?.height || undefined,
          durationMs: asset.durationMs ?? asset.meta?.duration,
          startTimeMs: Math.round(startTimeMs ?? currentTimeRef.current),
          mimeType: asset.meta?.type,
        });
        createdId = res.layerId;
        return res.project;
      });
      if (createdId) {
        setSelectedLayerId(createdId);
        showToast(`Added "${displayName}" to active composition`);
      }
    },
    [commitActiveSceneEdit, showToast],
  );

  /** Files dropped anywhere on the editor: open projects, relink missing media, import the rest as layers. */
  const handleDropFiles = useCallback(
    (files: File[], startTimeMs?: number) => {
      const sorted = sortDroppedFiles(files, unlinkedMediaNames(mediaAssets));
      if (sorted.project) {
        handleOpenXmlFile(sorted.project);
        return;
      }
      if (!projectRef.current) {
        showToast('Create or open a composition first, then drop media onto it.');
        return;
      }
      if (sorted.ignored.length && !sorted.relink.length && !sorted.importAsLayers.length) {
        showToast(`Not a supported image, video or audio file: ${sorted.ignored.map((f) => f.name).join(', ')}`);
        return;
      }
      void (async () => {
        if (sorted.relink.length) {
          const { matched } = await handleAutoMatchFiles(sorted.relink);
          if (matched) showToast(`Relinked ${matched} missing media file${matched > 1 ? 's' : ''}.`);
        }
        if (sorted.importAsLayers.length) await handleAddMediaFilesAsLayers(sorted.importAsLayers, startTimeMs);
      })().catch((err) => setErrorMessage(err instanceof Error ? err.message : 'Could not import the dropped files.'));
    },
    [handleAddMediaFilesAsLayers, handleAutoMatchFiles, handleOpenXmlFile, mediaAssets, showToast],
  );

  /** A Project panel asset dragged onto the timeline or composition. */
  const handleDropAsset = useCallback(
    (uri: string, startTimeMs?: number) => {
      const asset = mediaAssets.find((a) => a.uri === uri);
      if (asset) handleAddSharedAssetToTimeline(asset, startTimeMs);
    },
    [handleAddSharedAssetToTimeline, mediaAssets],
  );

  const handleDuplicateSavedProject = useCallback(
    async (record: SavedProjectRecord) => {
      const now = Date.now();
      const dup: SavedProjectRecord = {
        ...record,
        id: generateLibraryId('proj'),
        title: `${record.title} Copy`,
        createdAt: now,
        updatedAt: now,
      };
      await saveProjectRecord(dup);
      const blobs = await listProjectMediaBlobs(record.id);
      for (const b of blobs) {
        await saveProjectMediaBlob(dup.id, b.uri, b.fileName, b.blob);
      }
      setSavedProjects(await listSavedProjects());
      showToast(`Duplicated "${record.title}"`);
    },
    [showToast],
  );

  const handleDeleteSavedProject = useCallback(
    async (id: string) => {
      await deleteSavedProject(id);
      setSavedProjects(await listSavedProjects());
      if (activeLibraryIdRef.current === id) {
        const nextId = generateLibraryId('proj');
        setActiveLibraryId(nextId);
        activeLibraryIdRef.current = nextId;
        setAutoSaveStatus('idle');
      }
      showToast('Deleted project from Library');
    },
    [showToast],
  );

  const handleUploadFonts = useCallback(
    async (files: File[]) => {
      const renderer = rendererRef.current;
      let loadedCount = 0;
      for (const file of files) {
        try {
          const saved = await saveCustomFont(file);
          if (renderer) {
            await renderer.registerImportedFont(saved.fileName, saved.data);
          }
          loadedCount += 1;
        } catch (err) {
          setErrorMessage(
            `Failed to load font "${file.name}": ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      setSavedFonts(await listCustomFonts());
      if (loadedCount > 0) {
        showToast(`Loaded ${loadedCount} custom font${loadedCount > 1 ? 's' : ''}`);
      }
    },
    [showToast],
  );

  const handleDeleteFont = useCallback(
    async (id: string) => {
      await deleteCustomFont(id);
      setSavedFonts(await listCustomFonts());
      showToast('Removed custom font');
    },
    [showToast],
  );

  const handleApplyFontToSelectedText = useCallback(
    (font: SavedFontRecord) => {
      const proj = activeProjectRef.current;
      if (!proj || !selectedLayerId) return;
      const layer = proj.layers.find((l) => l.id === selectedLayerId);
      if (!layer || layer.tag !== 'text') return;
      commitActiveSceneEdit((sub) => updateLayerText(sub, layer.id, { font: font.amFontUri }));
      setShowLibraryModal(false);
      showToast(`Applied font "${font.name}"`);
    },
    [commitActiveSceneEdit, selectedLayerId, showToast],
  );

  const customFontOptions = useMemo<CustomFontOption[]>(
    () =>
      savedFonts.map((f) => ({
        id: f.id,
        name: f.name,
        fileName: f.fileName,
        amFontUri: f.amFontUri,
      })),
    [savedFonts],
  );

  const editorActions = useMemo<ProjectEditorActions>(
    () => ({
      addLayer(preset: NewLayerPreset) {
        if (!activeProjectRef.current) return;
        let createdId = '';
        commitActiveSceneEdit((sub) => {
          const res = addLayer(sub, preset, Math.round(currentTimeRef.current));
          createdId = res.layerId;
          return res.project;
        });
        if (createdId) setSelectedLayerId(createdId);
        showToast(`Added ${preset} layer`);
      },
      duplicateLayer(layerId: string) {
        if (!activeProjectRef.current) return;
        let createdId = '';
        commitActiveSceneEdit((sub) => {
          const res = duplicateLayer(sub, layerId);
          if (!res) return sub;
          createdId = res.layerId;
          return res.project;
        });
        if (createdId) {
          setSelectedLayerId(createdId);
          showToast('Duplicated layer');
        }
      },
      deleteLayer(layerId: string) {
        if (!activeProjectRef.current) return;
        let fallbackSelection: string | null = null;
        commitActiveSceneEdit((sub) => {
          const next = deleteLayer(sub, layerId);
          fallbackSelection = next.layers[next.layers.length - 1]?.id ?? null;
          return next;
        });
        setSelectedLayerId((cur) => (cur === layerId ? fallbackSelection : cur));
        showToast('Deleted layer');
      },
      reorderLayer(layerId: string, direction) {
        commitActiveSceneEdit((sub) => reorderLayer(sub, layerId, direction));
      },
      updateLayerMeta(layerId, patch, txKey) {
        commitActiveSceneEdit((sub) => updateLayerMeta(sub, layerId, patch), txKey);
      },
      updateLayerText(layerId, patch, txKey) {
        commitActiveSceneEdit((sub) => updateLayerText(sub, layerId, patch), txKey);
      },
      updateLayerTiming(layerId, startTime, endTime, preserveKeyframesInSceneTime, txKey) {
        commitActiveSceneEdit(
          (sub) =>
            updateLayerTiming(sub, layerId, startTime, endTime, preserveKeyframesInSceneTime),
          txKey,
        );
      },
      splitLayerAtTime(layerId, splitTimeMs) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const preview = splitLayerAtTime(subProj, layerId, splitTimeMs);
        if (!preview) {
          showToast('Move playhead strictly inside layer bounds to split');
          return;
        }
        commitActiveSceneEdit(() => preview.project);
        setSelectedLayerId(preview.secondLayerId);
        showToast(`Split layer at ${Math.round(splitTimeMs)} ms`);
      },
      updateTransformProp(layerId, prop, value, txKey) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit(
          (sub) => updateTransformPropertyAtTime(sub, layerId, prop, t, value),
          txKey,
        );
      },
      toggleTransformKeyframe(layerId, prop, evaluatedValue) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) =>
          toggleTransformKeyframeAtTime(sub, layerId, prop, t, evaluatedValue),
        );
      },
      updateFillColor(layerId, color, txKey) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) => updateFillColorAtTime(sub, layerId, t, color), txKey);
      },
      toggleFillColorKeyframe(layerId, evaluatedColor) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) =>
          toggleFillColorKeyframeAtTime(sub, layerId, t, evaluatedColor),
        );
      },
      openAddEffectModal(layerId) {
        setAddEffectLayerId(layerId);
      },
      removeEffect(layerId, effectIndex) {
        commitActiveSceneEdit((sub) => removeEffectFromLayer(sub, layerId, effectIndex));
      },
      toggleEffectHidden(layerId, effectIndex) {
        commitActiveSceneEdit((sub) => toggleEffectHidden(sub, layerId, effectIndex));
      },
      reorderEffect(layerId, fromIndex, toIndex) {
        commitActiveSceneEdit((sub) => reorderEffectOnLayer(sub, layerId, fromIndex, toIndex));
      },
      updateEffectParam(layerId, effectIndex, propName, rawType, value, txKey) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit(
          (sub) =>
            updateEffectPropertyAtTime(sub, layerId, effectIndex, propName, rawType, t, value),
          txKey,
        );
      },
      toggleEffectParamKeyframe(layerId, effectIndex, propName, rawType, evaluatedValue) {
        const subProj = activeProjectRef.current;
        if (!subProj) return;
        const layer = subProj.layers.find((l) => l.id === layerId);
        if (!layer) return;
        const t = layerFractionalTime(layer, currentTimeRef.current);
        commitActiveSceneEdit((sub) =>
          toggleEffectPropertyKeyframeAtTime(
            sub,
            layerId,
            effectIndex,
            propName,
            rawType,
            t,
            evaluatedValue,
          ),
        );
      },
      editTimelineKey(layer, channel, edit) {
        const scene = activeProjectRef.current;
        if (!scene || isRecordingRef.current) return false;
        const next = editTimelineKeyframe(scene, layer, channel, edit);
        if (next === scene) return false;
        setIsPlaying(false);
        commitActiveSceneEdit(() => next);
        return true;
      },
      editTimelineKeys(refs, edit) {
        const scene = activeProjectRef.current;
        if (!scene || isRecordingRef.current) return null;
        const result = editKeyframes(scene, refs, edit);
        if (!result) return null;
        setIsPlaying(false);
        commitActiveSceneEdit(() => result.project);
        return result.refs;
      },
      openCurveEditor(target) {
        setCurveTarget(target);
      },
      deleteKeyframe(layerId, targetKind, propName, kfIndex, effectIndex) {
        if (targetKind === 'transform') {
          if (
            propName === 'location' ||
            propName === 'pivot' ||
            propName === 'rotation' ||
            propName === 'scale' ||
            propName === 'skew' ||
            propName === 'opacity'
          ) {
            commitActiveSceneEdit((sub) =>
              deleteTransformKeyframe(sub, layerId, propName, kfIndex),
            );
          }
        } else if (effectIndex !== undefined) {
          commitActiveSceneEdit((sub) =>
            deleteEffectPropertyKeyframe(sub, layerId, effectIndex, propName, kfIndex),
          );
        }
      },
      toggleBookmarkAtTime(timeMs) {
        commitActiveSceneEdit((sub) => toggleBookmark(sub, timeMs));
      },
      openSceneSettings() {
        setShowSceneSettings(true);
      },
      addMediaFilesAsLayers: handleAddMediaFilesAsLayers,
      copiedEffect,
      copyEffect(effect) {
        const clone = structuredClone(effect);
        setCopiedEffect(clone);
        copiedEffectRef.current = clone;
        showToast(`Copied effect "${effect.id.split('.').pop() || effect.id}"`);
      },
      pasteEffect(layerId) {
        const fx = copiedEffectRef.current;
        if (!fx) return;
        commitActiveSceneEdit((sub) => pasteEffectToLayer(sub, layerId, fx));
        showToast(`Pasted effect "${fx.id.split('.').pop() || fx.id}"`);
      },
      copiedCurve,
      copyCurve(easing) {
        setCopiedCurve(easing);
        showToast('Copied easing curve');
      },
      groupLayers(layerIds, label) {
        if (!activeProjectRef.current || layerIds.length === 0) return;
        let createdGroupId = '';
        commitActiveSceneEdit((sub) => {
          const res = createEmbedSceneGroup(sub, layerIds, label);
          createdGroupId = res.groupId;
          return res.project;
        });
        if (createdGroupId) {
          setSelectedLayerId(createdGroupId);
          showToast('Created EmbedScene Group');
        }
      },
      ungroupEmbedScene(layerId) {
        commitActiveSceneEdit((sub) => ungroupEmbedScene(sub, layerId));
        showToast('Ungrouped EmbedScene');
      },
      enterEmbedScene(layerId) {
        const nextPath = [...scenePathRef.current, layerId];
        navigateScenePath(nextPath);
      },
      exitEmbedSceneToDepth(depth) {
        const clampedDepth = Math.max(0, Math.min(scenePathRef.current.length, depth));
        navigateScenePath(scenePathRef.current.slice(0, clampedDepth));
      },
      sceneBreadcrumbs,
      customFonts: customFontOptions,
      openFontManager() {
        setShowLibraryModal(true);
      },
    }),
    [
      commitActiveSceneEdit,
      copiedCurve,
      copiedEffect,
      customFontOptions,
      handleAddMediaFilesAsLayers,
      navigateScenePath,
      sceneBreadcrumbs,
      showToast,
    ],
  );

  const handleApplyCurveEasing = useCallback(
    (easing: string) => {
      const target = curveTarget;
      if (!activeProjectRef.current || !target) return;
      if (target.targetKind === 'transform') {
        const p = target.propName;
        if (
          p === 'location' ||
          p === 'pivot' ||
          p === 'rotation' ||
          p === 'scale' ||
          p === 'skew' ||
          p === 'opacity'
        ) {
          commitActiveSceneEdit((sub) =>
            updateTransformEasing(sub, target.layerId, p, target.kfIndex, easing),
          );
        }
      } else if (target.effectIndex !== undefined) {
        commitActiveSceneEdit((sub) =>
          updateEffectPropertyEasing(
            sub,
            target.layerId,
            target.effectIndex!,
            target.propName,
            target.kfIndex,
            easing,
          ),
        );
      }
      setCurveTarget(null);
      showToast(`Updated easing curve`);
    },
    [commitActiveSceneEdit, curveTarget, showToast],
  );

  const handleSelectAddEffect = useCallback(
    (entry: EffectCatalogEntry) => {
      const layerId = addEffectLayerId;
      if (!activeProjectRef.current || !layerId) return;
      const defaultProps = entry.params
        .map(catalogParamToProperty)
        .filter((p): p is AmProperty => p !== null);
      commitActiveSceneEdit((sub) => addEffectToLayer(sub, layerId, entry.id, defaultProps));
      setAddEffectLayerId(null);
      if (showLeftDock) setLeftDockTab('effects');
      showToast(`Added "${entry.name || entry.id}"`);
    },
    [addEffectLayerId, commitActiveSceneEdit, showLeftDock, showToast],
  );

  const handleApplyCatalogEffectToSelected = useCallback(
    (entry: EffectCatalogEntry) => {
      const subProj = activeProjectRef.current;
      if (!subProj || !selectedLayerId) {
        showToast('Select an unlocked layer first to apply an effect');
        return;
      }
      const layer = subProj.layers.find((l) => l.id === selectedLayerId);
      if (!layer || layer.locked) {
        showToast('Selected layer is locked');
        return;
      }
      const defaultProps = entry.params
        .map(catalogParamToProperty)
        .filter((p): p is AmProperty => p !== null);
      commitActiveSceneEdit((sub) => addEffectToLayer(sub, selectedLayerId, entry.id, defaultProps));
      if (showLeftDock) {
        setLeftDockTab('effects');
        setFocusedPanel('left');
      }
      showToast(`Applied "${entry.name || entry.id}" to ${layer.label || `#${layer.id}`}`);
    },
    [commitActiveSceneEdit, selectedLayerId, showLeftDock, showToast],
  );

  const handleApplyQuickEffectById = useCallback(
    (effectId: string) => {
      const entry = builtInCatalog.effects.find((e) => e.id === effectId);
      if (entry) {
        handleApplyCatalogEffectToSelected(entry);
      }
    },
    [handleApplyCatalogEffectToSelected],
  );

  const handleSelectWorkspacePreset = useCallback((preset: AeWorkspacePreset) => {
    setWorkspacePreset(preset);
    if (preset === 'standard') {
      setShowLeftDock(true);
      setShowRightDock(true);
      setLeftDockTab('project');
      setRightBottomTab('properties');
    } else if (preset === 'effects') {
      setShowLeftDock(true);
      setShowRightDock(true);
      setLeftDockTab('effects');
      setRightBottomTab('presets');
      setPanelLayout((prev) => ({
        ...prev,
        leftDockWidth: Math.max(prev.leftDockWidth, 316),
        rightDockWidth: Math.max(prev.rightDockWidth, 320),
      }));
    } else {
      setShowLeftDock(false);
      setShowRightDock(true);
      setRightBottomTab('properties');
    }
  }, []);

  const handleResetWorkspaceLayout = useCallback(() => {
    setWorkspacePreset('standard');
    setShowLeftDock(true);
    setShowRightDock(true);
    setLeftDockTab('project');
    setRightBottomTab('properties');
    setPanelLayout(DEFAULT_PANEL_LAYOUT);
    showToast('Reset workspace panel sizes to default');
  }, [showToast]);

  const handleOpenHome = useCallback(() => {
    setIsPlaying(false);
    setViewMode('home');
  }, []);

  const handleReturnToEditor = useCallback(() => {
    setViewMode('editor');
    requestAnimationFrame(() => {
      if (activeProjectRef.current) {
        renderAtTime(currentTimeRef.current, false);
      }
    });
  }, [renderAtTime]);

  const handleTopMediaInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (files.length > 0) {
      void handleAddMediaFilesAsLayers(files);
    }
  };

  const handleApplySceneSettings = useCallback(
    (patch: SceneSettingsPatch) => {
      if (!activeProjectRef.current) return;
      commitActiveSceneEdit((sub) => updateSceneSettings(sub, patch));
      setShowSceneSettings(false);
      showToast('Updated scene settings');
    },
    [commitActiveSceneEdit, showToast],
  );

  const selectedLayerState = useMemo(
    () => (selectedLayerId ? layerStates.find((s) => s.id === selectedLayerId) ?? null : null),
    [layerStates, selectedLayerId],
  );

  const setLayerTwirl = useCallback((layerId: string, view: TwirlView | undefined) => {
    setTwirl((prev) => {
      const next = { ...prev };
      if (view) next[layerId] = view;
      else delete next[layerId];
      return next;
    });
  }, []);
  const openLayerMenu = useCallback((layerId: string, x: number, y: number) => setLayerMenu({ layerId, x, y }), []);
  const closeLayerMenu = useCallback(() => setLayerMenu(null), []);

  const openLayerEffects = useCallback(
    (layerId: string) => {
      setSelectedLayerId(layerId);
      if (showLeftDock) {
        setLeftDockTab('effects');
        setFocusedPanel('left');
      } else {
        setShowRightDock(true);
        setRightBottomTab('properties');
        setFocusedPanel('right-bottom');
      }
    },
    [showLeftDock],
  );

  /** Layer commands shared by the right-click menu and the After Effects shortcuts. */
  const runLayerCommand = useCallback(
    (command: LayerCommand, layerId: string) => {
      const layer = activeProjectRef.current?.layers.find((l) => l.id === layerId);
      if (!layer) return;
      const now = Math.round(currentTimeRef.current);
      const duration = layer.endTime - layer.startTime;
      const editable = !layer.locked;
      switch (command) {
        case 'twirl-keyed':
          return setTwirl((prev) => {
            const next = { ...prev };
            const view = nextTwirlView(prev[layerId], 'keyed', false);
            if (view) next[layerId] = view;
            else delete next[layerId];
            return next;
          });
        case 'duplicate':
          return editorActions.duplicateLayer(layerId);
        case 'split':
          if (editable && layer.startTime + 32 < now && now < layer.endTime - 32) editorActions.splitLayerAtTime(layerId, now);
          return;
        case 'delete':
          if (editable) editorActions.deleteLayer(layerId);
          return;
        case 'precompose':
          if (editable && layer.tag !== 'embedScene') editorActions.groupLayers?.([layerId]);
          return;
        case 'ungroup':
          if (editable && layer.tag === 'embedScene') editorActions.ungroupEmbedScene?.(layerId);
          return;
        case 'enter':
          if (layer.tag === 'embedScene') editorActions.enterEmbedScene?.(layerId);
          return;
        case 'forward':
        case 'backward':
        case 'front':
        case 'back':
          if (editable) {
            editorActions.reorderLayer(layerId, ({ forward: 'up', backward: 'down', front: 'top', back: 'bottom' } as const)[command]);
          }
          return;
        case 'visibility':
          return handleToggleLayerVisibility(layer);
        case 'lock':
          return editorActions.updateLayerMeta(layerId, { locked: !layer.locked });
        case 'add-effect':
          if (editable) setAddEffectLayerId(layerId);
          return;
        case 'paste-effect':
          if (editable) editorActions.pasteEffect?.(layerId);
          return;
        case 'effect-controls':
          return openLayerEffects(layerId);
        // [ / ]: move the layer so its in / out point sits at the playhead. Alt+[ / Alt+]: trim it there.
        case 'in-to-playhead':
          if (editable) editorActions.updateLayerTiming(layerId, now, now + duration, false);
          return;
        case 'out-to-playhead':
          if (editable) editorActions.updateLayerTiming(layerId, Math.max(0, now - duration), Math.max(0, now - duration) + duration, false);
          return;
        case 'trim-in':
          if (editable && now < layer.endTime - 32) editorActions.updateLayerTiming(layerId, now, layer.endTime, true);
          return;
        case 'trim-out':
          if (editable && now > layer.startTime + 32) editorActions.updateLayerTiming(layerId, layer.startTime, now, true);
          return;
      }
    },
    [editorActions, handleToggleLayerVisibility, openLayerEffects],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (curveTarget) {
          setCurveTarget(null);
          return;
        }
        if (addEffectLayerId) {
          setAddEffectLayerId(null);
          return;
        }
        if (showSceneSettings) {
          setShowSceneSettings(false);
          return;
        }
        if (showMediaModal) {
          setShowMediaModal(false);
          return;
        }
        if (showLibraryModal) {
          setShowLibraryModal(false);
          return;
        }
        if (showHelpModal) {
          setShowHelpModal(false);
          return;
        }
        if (showExportPanel && !isRecordingRef.current) {
          setShowExportPanel(false);
          return;
        }
        if (previewIsBuilding()) {
          previewAbortBuild();
          return;
        }
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (
        viewMode === 'home' ||
        curveTarget ||
        addEffectLayerId ||
        showSceneSettings ||
        showMediaModal ||
        showLibraryModal ||
        showHelpModal ||
        showExportPanel ||
        isRecordingRef.current
      ) {
        return;
      }
      if (!projectRef.current) return;

      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (mod && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        handleRedo();
        return;
      }

      // After Effects layer / keyframe shortcuts
      const scene = activeProjectRef.current;
      const selected = selectedLayerId ? scene?.layers.find((l) => l.id === selectedLayerId) : undefined;
      const key = event.key.toLowerCase();
      const layerShortcut = ((): LayerCommand | null => {
        if (mod && event.shiftKey && key === 'd') return 'split';
        if (mod && !event.shiftKey && key === 'd') return 'duplicate';
        if (mod && event.shiftKey && key === 'c') return 'precompose';
        if (mod && !event.shiftKey && key === 'l') return 'lock';
        if (mod && (event.code === 'BracketRight' || event.code === 'BracketLeft')) {
          const forward = event.code === 'BracketRight';
          return event.shiftKey ? (forward ? 'front' : 'back') : forward ? 'forward' : 'backward';
        }
        if (!mod && event.code === 'BracketLeft') return event.altKey ? 'trim-in' : 'in-to-playhead';
        if (!mod && event.code === 'BracketRight') return event.altKey ? 'trim-out' : 'out-to-playhead';
        if (!mod && !event.altKey && (event.key === 'Delete' || event.key === 'Backspace')) return 'delete';
        if (!mod && !event.altKey && !event.shiftKey && event.key === 'F3') return 'effect-controls';
        return null;
      })();
      if (!mod && !event.altKey && event.shiftKey && event.key === 'F3') {
        // Shift+F3: Graph Editor, as in After Effects (a panel beside Effect Controls).
        event.preventDefault();
        setShowLeftDock(true);
        setLeftDockTab((tab) => (tab === 'graph' ? 'effects' : 'graph'));
        setFocusedPanel('left');
        return;
      }
      if (layerShortcut) {
        event.preventDefault();
        if (selected) runLayerCommand(layerShortcut, selected.id);
        return;
      }

      if (!mod && !event.altKey && scene) {
        // U / P / S / R / T / A reveal properties (Shift adds); with nothing selected U applies to every layer.
        const reveal = ({ u: 'keyed', p: 'location', s: 'scale', r: 'rotation', t: 'opacity', a: 'pivot' } as const)[key as 'u'];
        if (reveal) {
          event.preventDefault();
          const targets = selected ? [selected] : reveal === 'keyed' ? scene.layers : [];
          setTwirl((prev) => {
            const next = { ...prev };
            // Like AE, U on many layers hides them all if any are open, else shows them all.
            const anyOpen = !selected && targets.some((l) => prev[l.id] === 'keyed');
            for (const l of targets) {
              const view = anyOpen ? undefined : nextTwirlView(prev[l.id], reveal, event.shiftKey);
              if (view) next[l.id] = view;
              else delete next[l.id];
            }
            return next;
          });
          return;
        }
        if (key === 'j' || key === 'k') {
          event.preventDefault();
          const target = adjacentKeyTime(selected ? [selected] : scene.layers, scene.scene.totalTime, currentTimeRef.current, key === 'j' ? -1 : 1);
          if (target !== undefined) {
            setIsPlaying(false);
            handleSeek(target);
          }
          return;
        }
        if ((key === 'i' || key === 'o') && selected) {
          event.preventDefault();
          setIsPlaying(false);
          handleSeek(key === 'i' ? selected.startTime : selected.endTime);
          return;
        }
      }
      if (mod && !event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && scene?.layers.length) {
        // Ctrl+Up/Down: select the layer above/below in the timeline (layers are drawn top = last).
        event.preventDefault();
        const idx = selected ? scene.layers.indexOf(selected) : -1;
        const step = event.key === 'ArrowUp' ? 1 : -1;
        const nextIdx = idx < 0 ? (step > 0 ? 0 : scene.layers.length - 1) : Math.max(0, Math.min(scene.layers.length - 1, idx + step));
        setSelectedLayerId(scene.layers[nextIdx]!.id);
        return;
      }
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        handleStepFrame((event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 10 : 1));
        return;
      }

      if (event.code === 'Space') {
        event.preventDefault();
        handleTogglePlay();
      } else if (event.code === 'Numpad0' || (event.key === '0' && !mod)) {
        event.preventDefault();
        void startRamPreview();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleStepFrame(event.shiftKey ? -10 : -1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleStepFrame(event.shiftKey ? 10 : 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        handleJumpStart();
      } else if (event.key === 'End') {
        event.preventDefault();
        handleJumpEnd();
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault();
        handleToggleMute();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    viewMode,
    curveTarget,
    addEffectLayerId,
    showSceneSettings,
    showMediaModal,
    showLibraryModal,
    showHelpModal,
    showExportPanel,
    handleUndo,
    handleRedo,
    handleTogglePlay,
    startRamPreview,
    previewAbortBuild,
    handleStepFrame,
    handleJumpStart,
    handleJumpEnd,
    handleToggleMute,
    handleSeek,
    selectedLayerId,
    runLayerCommand,
  ]);

  const mediaSummary = useMemo(() => {
    let linked = 0;
    let synthetic = 0;
    let missing = 0;
    for (const item of mediaAssets) {
      if (item.status === 'linked') linked += 1;
      else if (item.status === 'synthetic') synthetic += 1;
      else missing += 1;
    }
    return {
      linked,
      synthetic,
      missing,
      resolved: linked + synthetic,
      total: mediaAssets.length,
    };
  }, [mediaAssets]);

  const selectedLayer = useMemo(
    () => (activeProject && selectedLayerId ? activeProject.layers.find((l) => l.id === selectedLayerId) ?? null : null),
    [activeProject, selectedLayerId],
  );

  const workspaceClasses = [
    'ae-workspace',
    !showLeftDock ? 'no-left' : '',
    !showRightDock ? 'no-right' : '',
  ]
    .filter(Boolean)
    .join(' ');

  // Clamp panel sizes dynamically to current window dimensions so Composition always stays usable
  const maxTimelineHeight = Math.max(180, viewportSize.h - 230);
  const effectiveTimelineHeight = Math.max(
    132,
    Math.min(maxTimelineHeight, panelLayout.timelineHeight),
  );
  const rightBudget = showRightDock ? panelLayout.rightDockWidth : 0;
  const maxLeftWidth = Math.max(180, viewportSize.w - rightBudget - 260);
  const effectiveLeftWidth = Math.max(180, Math.min(maxLeftWidth, panelLayout.leftDockWidth));
  const leftBudget = showLeftDock ? effectiveLeftWidth : 0;
  const maxRightWidth = Math.max(220, viewportSize.w - leftBudget - 260);
  const effectiveRightWidth = Math.max(220, Math.min(maxRightWidth, panelLayout.rightDockWidth));

  const shellStyle = {
    '--ae-timeline-height': `${effectiveTimelineHeight}px`,
  } as CSSProperties;

  const workspaceStyle = {
    '--ae-left-width': `${effectiveLeftWidth}px`,
    '--ae-right-width': `${effectiveRightWidth}px`,
  } as CSSProperties;

  return (
    <div className="ae-app-root">
      {/* Shared Hidden Inputs */}
      <input
        ref={xmlInputRef}
        type="file"
        accept=".xml,.amproj,.absproj,.zip,text/xml,application/xml,application/zip,application/octet-stream"
        className="wm-hidden-input"
        onChange={handleXmlInputChange}
      />
      <input
        ref={importProjectInputRef}
        type="file"
        accept=".xml,.amproj,.absproj,.zip,text/xml,application/xml,application/zip,application/octet-stream"
        className="wm-hidden-input"
        onChange={handleImportProjectFileChange}
      />
      <input
        ref={topMediaInputRef}
        type="file"
        multiple
        accept="image/*,video/*,audio/*"
        className="wm-hidden-input"
        onChange={handleTopMediaInputChange}
      />

      {/* Dedicated Overshoot Home Screen (After Effects Home Workbench) */}
      {viewMode === 'home' && (
        <HomeScreen
          activeProject={project}
          activeProjectName={project?.scene.title || fileName || 'Untitled Project'}
          activeLibraryId={activeLibraryId}
          savedProjects={savedProjects}
          savedFonts={savedFonts}
          hasLocalSample={localStatus.hasSample}
          sampleName={localStatus.sampleName}
          loadingSample={loadingSample}
          autoSaveStatus={autoSaveStatus}
          effectCount={visibleEffectCount}
          onCreateProject={handleCreateBlankProject}
          onOpenXmlFile={handleOpenXmlFile}
          onOpenFromLink={() => {
            setLinkModalMode('open');
            setInitialLinkUrl('');
            setShowLinkModal(true);
          }}
          onLoadLocalSample={() => void handleLoadLocalSample()}
          onOpenSavedProject={handleOpenSavedProject}
          onDuplicateSavedProject={handleDuplicateSavedProject}
          onDeleteSavedProject={handleDeleteSavedProject}
          onUploadFonts={handleUploadFonts}
          onDeleteFont={handleDeleteFont}
          onReturnToEditor={handleReturnToEditor}
        />
      )}

      {/* After Effects 4-Band Desktop Compositing Shell (Always Mounted to Preserve WebGL2 Context) */}
      <div
        className={`ae-shell ${viewMode === 'home' ? 'is-behind-home' : ''}`}
        style={shellStyle}
        // Drops the composition and timeline don't handle (Project panel, docks): import at the
        // playhead instead of letting the browser navigate away to the file.
        onDragOver={(e) => {
          if (viewMode === 'home') return;
          if (e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          if (viewMode === 'home') return;
          e.preventDefault();
          const assetUri = e.dataTransfer.getData(ASSET_DRAG_TYPE);
          if (assetUri) handleDropAsset(assetUri);
          else if (e.dataTransfer.files.length) handleDropFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <AeTopChrome
          project={project}
          activeProject={activeProject}
          fileName={fileName}
          selectedLayer={selectedLayer}
          catalog={builtInCatalog}
          canUndo={historyMeta.canUndo}
          canRedo={historyMeta.canRedo}
          isPlaying={isPlaying}
          checkerboard={checkerboard}
          showGizmo={showGizmo}
          showHud={showHud}
          showLeftDock={showLeftDock}
          showRightDock={showRightDock}
          workspacePreset={workspacePreset}
          hasLocalSample={localStatus.hasSample}
          sampleName={localStatus.sampleName}
          loadingSample={loadingSample}
          autoSaveStatus={autoSaveStatus}
          mediaSummary={mediaSummary}
          hasCopiedEffect={Boolean(copiedEffect)}
          isInsideNestedScene={scenePath.length > 0}
          effectCount={visibleEffectCount}
          onOpenHome={handleOpenHome}
          onOpenHelp={() => setShowHelpModal(true)}
          onCreateBlankProject={() => handleCreateBlankProject()}
          onTriggerOpenXml={() => xmlInputRef.current?.click()}
          onOpenFromLink={() => {
            setLinkModalMode('open');
            setInitialLinkUrl('');
            setShowLinkModal(true);
          }}
          onTriggerImportProjectFile={() => importProjectInputRef.current?.click()}
          onImportProjectFromLink={() => {
            setLinkModalMode('import');
            setInitialLinkUrl('');
            setShowLinkModal(true);
          }}
          onTriggerImportMedia={() => topMediaInputRef.current?.click()}
          onLoadLocalSample={() => void handleLoadLocalSample()}
          onSaveProjectNow={() => void persistCurrentProjectToLibrary({ silent: false })}
          onOpenLibrary={() => setShowLibraryModal(true)}
          onOpenMediaRelink={() => setShowMediaModal(true)}
          onOpenExport={() => setShowExportPanel(true)}
          onOpenSceneSettings={() => setShowSceneSettings(true)}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onAddLayer={(preset) => editorActions.addLayer(preset)}
          onDuplicateSelected={() => selectedLayerId && editorActions.duplicateLayer(selectedLayerId)}
          onSplitSelected={() =>
            selectedLayerId && editorActions.splitLayerAtTime(selectedLayerId, Math.round(currentTimeMs))
          }
          onDeleteSelected={() => selectedLayerId && editorActions.deleteLayer(selectedLayerId)}
          onGroupSelected={() => selectedLayerId && editorActions.groupLayers?.([selectedLayerId])}
          onUngroupSelected={() =>
            selectedLayerId && editorActions.ungroupEmbedScene?.(selectedLayerId)
          }
          onEnterSelectedGroup={() =>
            selectedLayerId && editorActions.enterEmbedScene?.(selectedLayerId)
          }
          onExitToRootScene={() => editorActions.exitEmbedSceneToDepth?.(0)}
          onOpenAddEffect={() => selectedLayerId && setAddEffectLayerId(selectedLayerId)}
          onApplyQuickEffect={handleApplyQuickEffectById}
          onPasteEffect={() => selectedLayerId && editorActions.pasteEffect?.(selectedLayerId)}
          onTogglePlay={handleTogglePlay}
          ramPreviewBuilding={previewCache.status?.building === 'ram'}
          ramPreviewOnPlay={previewCache.settings.cacheOnPlay}
          onToggleRamPreviewOnPlay={() =>
            previewCache.changeSettings({ cacheOnPlay: !previewCache.settings.cacheOnPlay })
          }
          onRamPreview={() => void startRamPreview()}
          onClearRamCache={previewCache.purgeRam}
          onClearDiskCache={() => void previewCache.purgeDisk()}
          onStepFrame={handleStepFrame}
          onJumpStart={handleJumpStart}
          onJumpEnd={handleJumpEnd}
          onToggleBookmark={() => editorActions.toggleBookmarkAtTime(Math.round(currentTimeMs))}
          onToggleGizmo={() => setShowGizmo((prev) => !prev)}
          onToggleCheckerboard={handleToggleCheckerboard}
          onToggleHud={() => setShowHud((prev) => !prev)}
          onToggleLeftDock={() => setShowLeftDock((prev) => !prev)}
          onToggleRightDock={() => setShowRightDock((prev) => !prev)}
          onSelectWorkspacePreset={handleSelectWorkspacePreset}
          onResetWorkspaceLayout={handleResetWorkspaceLayout}
        />

        {/* Band 3: Left Project/Effect Controls | Center Composition | Right Preview/Properties/Effects & Presets */}
        <main className={workspaceClasses} style={workspaceStyle}>
          {showLeftDock && (
            <>
              <AeLeftDock
                rootProject={project}
                activeProject={activeProject}
                fileName={fileName}
                catalog={builtInCatalog}
                mediaAssets={mediaAssets}
                layerStates={layerStates}
                currentTimeMs={currentTimeMs}
                selectedLayerId={selectedLayerId}
                hiddenOverrides={hiddenOverrides}
                activeTab={leftDockTab}
                graphKeys={graphKeys}
                focused={focusedPanel === 'left'}
                editor={editorActions}
                onFocusPanel={() => setFocusedPanel('left')}
                onTabChange={setLeftDockTab}
                onSelectLayer={setSelectedLayerId}
                onToggleVisibility={handleToggleLayerVisibility}
                onSeek={handleSeek}
                onOpenMediaRelink={() => setShowMediaModal(true)}
                onOpenSceneSettings={() => setShowSceneSettings(true)}
                onTriggerImportMedia={() => topMediaInputRef.current?.click()}
                onTriggerImportProjectFile={() => importProjectInputRef.current?.click()}
                onImportProjectFromLink={() => {
                  setLinkModalMode('import');
                  setInitialLinkUrl('');
                  setShowLinkModal(true);
                }}
                onAddAssetToTimeline={handleAddSharedAssetToTimeline}
                onCreateBlankProject={() => handleCreateBlankProject()}
                onOpenLibrary={() => setShowLibraryModal(true)}
              />
              <PanelSplitter
                orientation="vertical"
                label="Resize Project and Effect Controls panel width"
                value={effectiveLeftWidth}
                min={180}
                max={maxLeftWidth}
                direction={1}
                className="ae-left-splitter-slot"
                onChange={(next) =>
                  setPanelLayout((prev) => ({ ...prev, leftDockWidth: next }))
                }
                onReset={() =>
                  setPanelLayout((prev) => ({
                    ...prev,
                    leftDockWidth: DEFAULT_PANEL_LAYOUT.leftDockWidth,
                  }))
                }
              />
            </>
          )}

          <ViewportStage
            canvasRef={canvasRef}
            project={activeProject}
            projectName={activeProject?.scene.title || fileName}
            stats={stats}
            currentTimeMs={currentTimeMs}
            checkerboard={checkerboard}
            hasLocalSample={localStatus.hasSample}
            sampleName={localStatus.sampleName}
            isRecording={isRecording}
            selectedLayerId={selectedLayerId}
            selectedLayerState={selectedLayerState}
            editor={editorActions}
            showGizmo={showGizmo}
            showHud={showHud}
            effectCount={visibleEffectCount}
            focused={focusedPanel === 'comp'}
            onFocusPanel={() => setFocusedPanel('comp')}
            onToggleGizmo={() => setShowGizmo((prev) => !prev)}
            onToggleHud={() => setShowHud((prev) => !prev)}
            onCreateBlankProject={() => handleCreateBlankProject()}
            onSelectLayer={setSelectedLayerId}
            onLayerContextMenu={openLayerMenu}
            onToggleCheckerboard={handleToggleCheckerboard}
            onOpenXmlFile={handleOpenXmlFile}
            onDropFiles={handleDropFiles}
            onDropAsset={handleDropAsset}
            onLoadLocalSample={() => void handleLoadLocalSample()}
          />

          {showRightDock && (
            <>
              <PanelSplitter
                orientation="vertical"
                label="Resize Preview and Properties panel width"
                value={effectiveRightWidth}
                min={220}
                max={maxRightWidth}
                direction={-1}
                onChange={(next) =>
                  setPanelLayout((prev) => ({ ...prev, rightDockWidth: next }))
                }
                onReset={() =>
                  setPanelLayout((prev) => ({
                    ...prev,
                    rightDockWidth: DEFAULT_PANEL_LAYOUT.rightDockWidth,
                  }))
                }
              />
              <AeRightDock
                project={activeProject}
                catalog={builtInCatalog}
                layerStates={layerStates}
                stats={stats}
                currentTimeMs={currentTimeMs}
                selectedLayerId={selectedLayerId}
                hiddenOverrides={hiddenOverrides}
                isPlaying={isPlaying}
                loop={loop}
                playbackRate={playbackRate}
                muted={muted}
                bottomTab={rightBottomTab}
                includeEffectsInProperties={!showLeftDock}
                topHeight={panelLayout.rightTopHeight}
                onTopHeightChange={(next) =>
                  setPanelLayout((prev) => ({ ...prev, rightTopHeight: next }))
                }
                onResetTopHeight={() =>
                  setPanelLayout((prev) => ({
                    ...prev,
                    rightTopHeight: DEFAULT_PANEL_LAYOUT.rightTopHeight,
                  }))
                }
                focusedPanel={
                  focusedPanel === 'right-top' || focusedPanel === 'right-bottom'
                    ? focusedPanel
                    : null
                }
                editor={editorActions}
                onFocusTop={() => setFocusedPanel('right-top')}
                onFocusBottom={() => setFocusedPanel('right-bottom')}
                onBottomTabChange={setRightBottomTab}
                onSelectLayer={setSelectedLayerId}
                onToggleVisibility={handleToggleLayerVisibility}
                onSeek={handleSeek}
                onTogglePlay={handleTogglePlay}
                onStepFrame={handleStepFrame}
                onJumpStart={handleJumpStart}
                onJumpEnd={handleJumpEnd}
                onToggleLoop={() => setLoop((prev) => !prev)}
                onChangePlaybackRate={setPlaybackRate}
                onToggleMute={handleToggleMute}
                onApplyEffectEntry={handleApplyCatalogEffectToSelected}
                ramPreview={{
                  status: previewCache.status,
                  settings: previewCache.settings,
                  diskSupported: previewCache.diskSupported,
                  onClear: previewCache.purgeRam,
                  onClearDisk: () => void previewCache.purgeDisk(),
                  onChangeSettings: previewCache.changeSettings,
                }}
              />
            </>
          )}
        </main>

        <PanelSplitter
          orientation="horizontal"
          label="Resize Timeline and Workspace height"
          value={effectiveTimelineHeight}
          min={132}
          max={maxTimelineHeight}
          direction={-1}
          onChange={(next) =>
            setPanelLayout((prev) => ({ ...prev, timelineHeight: next }))
          }
          onReset={() =>
            setPanelLayout((prev) => ({
              ...prev,
              timelineHeight: DEFAULT_PANEL_LAYOUT.timelineHeight,
            }))
          }
        />

        {/* Band 4: Full-Width After Effects Timeline */}
        <TimelineBar
          project={activeProject}
          currentTimeMs={currentTimeMs}
          isPlaying={isPlaying}
          loop={loop}
          playbackRate={playbackRate}
          muted={muted}
          selectedLayerId={selectedLayerId}
          hiddenOverrides={hiddenOverrides}
          focused={focusedPanel === 'timeline'}
          onFocusPanel={() => setFocusedPanel('timeline')}
          gutterWidth={panelLayout.timelineGutterWidth}
          onGutterWidthChange={(next) =>
            setPanelLayout((prev) => ({ ...prev, timelineGutterWidth: next }))
          }
          onResetGutterWidth={() =>
            setPanelLayout((prev) => ({
              ...prev,
              timelineGutterWidth: DEFAULT_PANEL_LAYOUT.timelineGutterWidth,
            }))
          }
          onToggleVisibility={handleToggleLayerVisibility}
          onOpenLayerEffects={openLayerEffects}
          twirl={twirl}
          onTwirlChange={setLayerTwirl}
          onLayerContextMenu={openLayerMenu}
          onKeySelectionChange={setGraphKeys}
          editor={editorActions}
          getAudioWaveform={(uri, buckets) =>
            rendererRef.current?.getAudioWaveform(uri, buckets) ?? null
          }
          waveformRevision={waveformRevision}
          ramCachedRanges={previewCache.status?.ranges}
          diskCachedRanges={previewCache.status?.diskRanges}
          onDropFiles={handleDropFiles}
          onDropAsset={handleDropAsset}
          onSeek={handleSeek}
          onSeekKeyframe={(timeMs) => {
            setIsPlaying(false);
            handleSeek(timeMs);
          }}
          onTogglePlay={handleTogglePlay}
          onStepFrame={handleStepFrame}
          onJumpStart={handleJumpStart}
          onJumpEnd={handleJumpEnd}
          onToggleLoop={() => setLoop((prev) => !prev)}
          onChangePlaybackRate={setPlaybackRate}
          onToggleMute={handleToggleMute}
          onSelectLayer={setSelectedLayerId}
        />

        {layerMenu && (() => {
          const menuLayer = activeProject?.layers.find((l) => l.id === layerMenu.layerId);
          if (!menuLayer) return null;
          return (
            <ContextMenu
              x={layerMenu.x}
              y={layerMenu.y}
              label={`${menuLayer.label || menuLayer.id} layer menu`}
              onClose={closeLayerMenu}
              entries={layerMenuEntries(menuLayer, {
                timeMs: Math.round(currentTimeMs),
                hidden: hiddenOverrides[menuLayer.id] ?? Boolean(menuLayer.hidden),
                revealed: twirl[menuLayer.id] === 'keyed',
                canPaste: Boolean(copiedEffect),
                run: (command) => runLayerCommand(command, menuLayer.id),
              })}
            />
          );
        })()}

        {/* Media Relinker Modal */}
        <MediaRelinkModal
          open={showMediaModal}
          project={project}
          mediaAssets={mediaAssets}
          onClose={() => setShowMediaModal(false)}
          onLinkFile={handleLinkFile}
          onAutoMatchFiles={handleAutoMatchFiles}
          onGenerateSyntheticMissing={handleGenerateSyntheticMissing}
          onGenerateSyntheticOne={handleGenerateSyntheticOne}
          onSetCropMode={handleSetCropMode}
        />

        {/* Export Modal Panel */}
        <ExportPanel
          open={showExportPanel}
          project={activeProject}
          rawXml={hasEdits || scenePath.length > 0 ? null : rawXml}
          fileName={fileName}
          canvasRef={canvasRef}
          rendererRef={rendererRef}
          currentTimeMs={currentTimeMs}
          onClose={() => setShowExportPanel(false)}
          onRecordingChange={handleRecordingChange}
          onSeek={handleSeek}
          onSerializeXml={(p) => serializeProject(projectRef.current ?? p)}
        />

        {/* Easing & Cubic Bezier Curve Graph Editor */}
        <CurveEditorModal
          open={curveTarget !== null}
          target={curveTarget}
          copiedCurve={copiedCurve}
          onCopyCurve={(easing) => {
            setCopiedCurve(easing);
            showToast('Copied easing curve');
          }}
          onApply={handleApplyCurveEasing}
          onClose={() => setCurveTarget(null)}
        />

        {/* Searchable 315-Effect Browser */}
        <AddEffectModal
          open={addEffectLayerId !== null}
          catalog={builtInCatalog}
          onSelectEffect={handleSelectAddEffect}
          onClose={() => setAddEffectLayerId(null)}
        />

        {/* Scene Settings Modal */}
        <SceneSettingsModal
          open={showSceneSettings}
          project={activeProject}
          onApply={handleApplySceneSettings}
          onClose={() => setShowSceneSettings(false)}
        />

        {/* IndexedDB Project Library & Custom Fonts Modal */}
        <ProjectLibraryModal
          open={showLibraryModal}
          activeProjectId={activeLibraryId}
          hasActiveProject={project !== null}
          projects={savedProjects}
          fonts={savedFonts}
          selectedLayerIsText={
            Boolean(
              selectedLayerId &&
                activeProject?.layers.find((l) => l.id === selectedLayerId)?.tag === 'text',
            )
          }
          autoSaveStatus={autoSaveStatus}
          lastSavedAt={lastSavedAt}
          onClose={closeLibraryModal}
          onOpenProject={handleOpenSavedProject}
          onImportProjectIntoWorkspace={handleImportSavedProjectIntoWorkspace}
          onSaveCurrentNow={() => persistCurrentProjectToLibrary({ silent: false })}
          onDuplicateProject={handleDuplicateSavedProject}
          onDeleteProject={handleDeleteSavedProject}
          onCreateNewProject={() => handleCreateBlankProject()}
          onUploadFonts={handleUploadFonts}
          onDeleteFont={handleDeleteFont}
          onApplyFontToSelectedText={handleApplyFontToSelectedText}
        />

        {/* Keyboard Shortcuts & About Overshoot Dialog */}
        {showHelpModal && (
          <div
            className="wm-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard Shortcuts and About Overshoot"
            onClick={() => setShowHelpModal(false)}
          >
            <div className="wm-modal wm-modal-sm" onClick={(e) => e.stopPropagation()}>
              <div className="wm-modal-header">
                <div className="wm-modal-title-group">
                  <h3>Overshoot — Shortcuts &amp; About</h3>
                  <span className="wm-modal-sub">
                    WebGL 2 Alight Motion XML Compositor · {visibleEffectCount} real-time effects
                  </span>
                </div>
                <button
                  type="button"
                  className="wm-icon-btn"
                  aria-label="Close help dialog"
                  onClick={() => setShowHelpModal(false)}
                >
                  <CloseIcon size={13} />
                </button>
              </div>
              <div className="wm-modal-body">
                <div className="wm-insp-section">
                  <div className="wm-insp-section-title">
                    <span>Keyboard Shortcuts</span>
                  </div>
                  <div className="wm-kv-grid">
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Play / Pause preview</span>
                      <span className="wm-kv-val wm-mono">Space</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">RAM Preview from the start (with RAM Preview on, Space also caches first) · Esc cancels</span>
                      <span className="wm-kv-val wm-mono">Numpad 0 / 0</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Step 1 frame / 10 frames</span>
                      <span className="wm-kv-val wm-mono">Left / Right (+Shift)</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Jump to Start / End</span>
                      <span className="wm-kv-val wm-mono">Home / End</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Undo / Redo</span>
                      <span className="wm-kv-val wm-mono">Ctrl+Z / Ctrl+Shift+Z</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Mute / Unmute audio</span>
                      <span className="wm-kv-val wm-mono">M</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Select keyframes: click, Shift/Ctrl+click, drag a box, click a property name</span>
                      <span className="wm-kv-val wm-mono">Property rows</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Nudge selected keyframes (Shift: 10 frames)</span>
                      <span className="wm-kv-val wm-mono">Alt+Left / Alt+Right</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Easy Ease / Ease In / Ease Out</span>
                      <span className="wm-kv-val wm-mono">F9 / Shift+F9 / Ctrl+Shift+F9</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Graph panel: easing curve + presets for the selected keys</span>
                      <span className="wm-kv-val wm-mono">Shift+F3</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Toggle Hold keyframe · Copy / Paste keys at playhead</span>
                      <span className="wm-kv-val wm-mono">Ctrl+Alt+H · Ctrl+C / Ctrl+V</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Step 1 / 10 frames (After Effects)</span>
                      <span className="wm-kv-val wm-mono">PgUp / PgDn (+Shift)</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Previous / next keyframe</span>
                      <span className="wm-kv-val wm-mono">J / K</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Go to layer In / Out point</span>
                      <span className="wm-kv-val wm-mono">I / O</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Reveal animated properties (no selection: all layers)</span>
                      <span className="wm-kv-val wm-mono">U</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Show Position / Scale / Rotation / Opacity / Anchor (Shift adds)</span>
                      <span className="wm-kv-val wm-mono">P / S / R / T / A</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Duplicate / Split layer</span>
                      <span className="wm-kv-val wm-mono">Ctrl+D / Ctrl+Shift+D</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Delete layer</span>
                      <span className="wm-kv-val wm-mono">Delete</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Pre-compose</span>
                      <span className="wm-kv-val wm-mono">Ctrl+Shift+C</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Lock / unlock layer</span>
                      <span className="wm-kv-val wm-mono">Ctrl+L</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Layer forward / backward (Shift: front / back)</span>
                      <span className="wm-kv-val wm-mono">Ctrl+] / Ctrl+[</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Move In / Out point to playhead</span>
                      <span className="wm-kv-val wm-mono">[ / ]</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Trim In / Out point to playhead</span>
                      <span className="wm-kv-val wm-mono">Alt+[ / Alt+]</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Select layer above / below</span>
                      <span className="wm-kv-val wm-mono">Ctrl+Up / Ctrl+Down</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Effect Controls</span>
                      <span className="wm-kv-val wm-mono">F3</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Layer menu</span>
                      <span className="wm-kv-val wm-mono">Right-click layer (timeline or comp)</span>
                    </div>
                  </div>
                </div>

                <div className="wm-insp-section">
                  <div className="wm-insp-section-title">
                    <span>Engine &amp; Export</span>
                  </div>
                  <div className="wm-kv-grid">
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Renderer</span>
                      <span className="wm-kv-val">WebGL 2 (local browser GPU)</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Project storage</span>
                      <span className="wm-kv-val">IndexedDB local library</span>
                    </div>
                    <div className="wm-kv-row">
                      <span className="wm-kv-key">Outputs</span>
                      <span className="wm-kv-val">MP4 (WebCodecs), WebM, PNG, XML</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Open / Import Project from Link / QR Modal (Rendered above both Home Screen & Editor Workspace) */}
      <ProjectLinkModal
        open={showLinkModal}
        mode={linkModalMode}
        initialUrl={initialLinkUrl}
        onClose={() => setShowLinkModal(false)}
        onImportPackage={
          linkModalMode === 'import'
            ? handleImportPackageIntoWorkspace
            : handleImportUnpackedPackage
        }
      />

      {/* Floating Toasts / Errors (Visible across Home & Editor) */}
      {(errorMessage || toastMessage) && (
        <div className="wm-toast-stack" role="status" aria-live="polite">
          {errorMessage && (
            <div className="wm-toast is-error">
              <span>{errorMessage}</span>
              <button
                type="button"
                className="wm-icon-btn"
                onClick={() => setErrorMessage('')}
                aria-label="Dismiss error"
              >
                <CloseIcon size={12} />
              </button>
            </div>
          )}
          {toastMessage && (
            <div className="wm-toast is-info">
              <span>{toastMessage}</span>
              <button
                type="button"
                className="wm-icon-btn"
                onClick={() => setToastMessage('')}
                aria-label="Dismiss message"
              >
                <CloseIcon size={12} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
