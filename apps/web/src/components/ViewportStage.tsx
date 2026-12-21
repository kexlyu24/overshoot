import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  applyLayerParenting,
  evaluatePathContours,
  evaluateProperty,
  evaluateTransform,
  invertMatrix3x3,
  isLayerActiveAtTime,
  layerFractionalTime,
  mapPoint,
  rot2D,
  transformToMatrix,
  type AmLayer,
  type AmProject,
  type Rect,
  type Vec2,
  type Vec3,
} from '@web-motion/am-core';
import type { LayerRenderState, RenderStats } from '@web-motion/am-render';
import type { ProjectEditorActions } from '../editorTypes.js';
import {
  ArrowLeftIcon,
  BulbIcon,
  CheckerboardIcon,
  ChevronRightIcon,
  CompFromFootageIcon,
  CompIcon,
  CursorSelectIcon,
  SlidersIcon,
} from './AeIcons.js';
import { ASSET_DRAG_TYPE } from '../import/dropFiles.js';
import '../editor-stage-timeline.css';

export type ViewportZoom = 'fit' | 0.5 | 1;

export interface ViewportStageProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  project: AmProject | null;
  projectName: string;
  stats: RenderStats | null;
  currentTimeMs: number;
  checkerboard: boolean;
  hasLocalSample: boolean;
  sampleName?: string;
  isRecording: boolean;
  onToggleCheckerboard: () => void;
  onOpenXmlFile: (file: File) => void;
  /** Files dropped on the composition (projects, media to import or relink). */
  onDropFiles: (files: File[]) => void;
  /** A Project panel asset dropped on the composition. */
  onDropAsset: (uri: string) => void;
  onLoadLocalSample: () => void;
  selectedLayerId?: string | null;
  selectedLayerState?: LayerRenderState | null;
  editor?: ProjectEditorActions;
  onSelectLayer?: (layerId: string | null) => void;
  /** Right-click on the comp: the layer under the pointer, else the selected one. */
  onLayerContextMenu?: (layerId: string, clientX: number, clientY: number) => void;
  showGizmo?: boolean;
  showHud?: boolean;
  effectCount?: number;
  onToggleGizmo?: () => void;
  onToggleHud?: () => void;
  onCreateBlankProject?: () => void;
  focused?: boolean;
  onFocusPanel?: () => void;
}

const GIZMO_SUPPORTED_TAGS = new Set<string>([
  'shape',
  'text',
  'embedScene',
  'image',
  'video',
  'drawing',
  'nullobj',
]);

type GizmoDragMode = 'move' | 'scale' | 'rotate';

interface GizmoDragSession {
  mode: GizmoDragMode;
  layerId: string;
  pointerId: number;
  cornerIndex?: number;
  startPointerScene: Vec2;
  centerScene: Vec2;
  startLoc: Vec3;
  startScale: Vec2;
  startRotation: number;
  parentRotation: number;
  parentScaleX: number;
  parentScaleY: number;
  worldRotRad: number;
  startDist: number;
  startLocalX: number;
  startLocalY: number;
  lastAngleDeg: number;
  accumDeltaDeg: number;
}

interface GizmoDragHud {
  mode: GizmoDragMode;
  cornerIndex?: number;
  tag: string;
  text: string;
  hint?: string;
  anchorScene: Vec2;
  constrainAxis?: 'x' | 'y' | null;
  originScene?: Vec2;
  pointerScene?: Vec2;
}

function formatHudTimecode(ms: number, fps: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const safeFps = fps > 0 ? fps : 60;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const frameInSec = Math.min(
    Math.max(0, Math.round(safeFps) - 1),
    Math.floor(((safeMs % 1000) / 1000) * safeFps),
  );
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(frameInSec).padStart(2, '0')}`;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clampSignedMagnitude(v: number, minMag: number, maxMag: number): number {
  if (!Number.isFinite(v)) return minMag;
  const sign = v < 0 ? -1 : 1;
  const mag = clamp(Math.abs(v), minMag, maxMag);
  return sign * mag;
}

function computeLayerLocalBounds(layer: AmLayer, project: AmProject, timeMs: number): Rect {
  if (layer.tag === 'nullobj') {
    return { left: -40, top: -40, right: 40, bottom: 40 };
  }

  if (layer.tag === 'embedScene') {
    const nestedW =
      layer.nestedScene?.scene.width && layer.nestedScene.scene.width > 0
        ? layer.nestedScene.scene.width
        : project.scene.width > 0
          ? project.scene.width
          : 540;
    const nestedH =
      layer.nestedScene?.scene.height && layer.nestedScene.scene.height > 0
        ? layer.nestedScene.scene.height
        : project.scene.height > 0
          ? project.scene.height
          : 960;
    return {
      left: -nestedW / 2,
      top: -nestedH / 2,
      right: nestedW / 2,
      bottom: nestedH / 2,
    };
  }

  if (layer.tag === 'text') {
    const wrapWidth = Math.max(24, layer.text?.wrapWidth || 512);
    const pixelFontSize = Math.max(12, (layer.text?.fontSize || 18) * 3.0);
    const content = layer.text?.content ?? '';
    const paragraphs = content.length > 0 ? content.split(/\r?\n/) : [''];
    let totalLines = 0;
    const avgCharWidth = Math.max(1, pixelFontSize * 0.56);
    for (const para of paragraphs) {
      totalLines += Math.max(1, Math.ceil((para.length * avgCharWidth) / wrapWidth));
    }
    const lineHeight = pixelFontSize * 1.22;
    const estHeight = Math.max(lineHeight, totalLines * lineHeight);
    return {
      left: -wrapWidth / 2,
      top: -estHeight / 2,
      right: wrapWidth / 2,
      bottom: estHeight / 2,
    };
  }

  if (layer.tag === 'drawing' && layer.drawingStrokes && layer.drawingStrokes.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxPad = 8;
    for (const stroke of layer.drawingStrokes) {
      if (Number.isFinite(stroke.size)) {
        maxPad = Math.max(maxPad, stroke.size * 0.5);
      }
      for (const pt of stroke.points) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(minY)) {
      return {
        left: minX - maxPad,
        top: minY - maxPad,
        right: maxX + maxPad,
        bottom: maxY + maxPad,
      };
    }
    return { left: -100, top: -100, right: 100, bottom: 100 };
  }

  const t = layerFractionalTime(layer, timeMs);
  const sizeProp = layer.shapeProperties?.size;
  if (sizeProp) {
    const val = evaluateProperty(sizeProp, t);
    if (typeof val === 'object' && val !== null && 'x' in val && 'y' in val) {
      const hx = Math.max(4, Math.abs(val.x));
      const hy = Math.max(4, Math.abs(val.y));
      return { left: -hx, top: -hy, right: hx, bottom: hy };
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      const h = Math.max(4, Math.abs(val));
      return { left: -h, top: -h, right: h, bottom: h };
    }
  }

  if (layer.path && layer.path.contours.length > 0) {
    const contours = evaluatePathContours(layer.path.contours, t);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const contour of contours) {
      for (const knot of contour.knots) {
        const pts: Vec2[] = [knot.p];
        if (knot.curveIn) pts.push(knot.curveIn);
        if (knot.curveOut) pts.push(knot.curveOut);
        for (const p of pts) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
    }
    if (Number.isFinite(minX) && Number.isFinite(minY) && maxX - minX > 1 && maxY - minY > 1) {
      return { left: minX, top: minY, right: maxX, bottom: maxY };
    }
  }

  return { left: -100, top: -100, right: 100, bottom: 100 };
}

function getCornerCursor(fromCenterDx: number, fromCenterDy: number): string {
  const angle = ((Math.atan2(fromCenterDy, fromCenterDx) * 180) / Math.PI + 360) % 180;
  if (angle < 22.5 || angle >= 157.5) return 'ew-resize';
  if (angle < 67.5) return 'nwse-resize';
  if (angle < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

export function ViewportStage({
  canvasRef,
  project,
  projectName,
  stats,
  currentTimeMs,
  checkerboard,
  hasLocalSample,
  sampleName,
  isRecording,
  onToggleCheckerboard,
  onOpenXmlFile,
  onDropFiles,
  onDropAsset,
  onLoadLocalSample,
  selectedLayerId,
  selectedLayerState,
  editor,
  onSelectLayer,
  onLayerContextMenu,
  showGizmo: controlledShowGizmo,
  showHud: controlledShowHud,
  effectCount = 282,
  onToggleGizmo,
  onToggleHud,
  onCreateBlankProject,
  focused,
  onFocusPanel,
}: ViewportStageProps) {
  const [zoom, setZoom] = useState<ViewportZoom>('fit');
  const [internalShowHud, setInternalShowHud] = useState(true);
  const [internalShowGizmo, setInternalShowGizmo] = useState(true);
  const showHud = controlledShowHud ?? internalShowHud;
  const showGizmo = controlledShowGizmo ?? internalShowGizmo;
  const handleToggleHud = onToggleHud ?? (() => setInternalShowHud((prev) => !prev));
  const handleToggleGizmo = onToggleGizmo ?? (() => setInternalShowGizmo((prev) => !prev));
  const [showWarnings, setShowWarnings] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [hoveredCrumbIdx, setHoveredCrumbIdx] = useState<number | null>(null);
  const [dragHud, setDragHud] = useState<GizmoDragHud | null>(null);
  const [areaSize, setAreaSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 480,
  });

  const areaRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragDepthRef = useRef(0);
  const emptyFileInputRef = useRef<HTMLInputElement | null>(null);
  const gizmoDragRef = useRef<GizmoDragSession | null>(null);

  const sceneWidth = project?.scene.width && project.scene.width > 0 ? project.scene.width : 540;
  const sceneHeight = project?.scene.height && project.scene.height > 0 ? project.scene.height : 960;
  const sceneFps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setAreaSize({
        width: Math.max(120, rect.width - 40),
        height: Math.max(120, rect.height - 40),
      });
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Cancel active gizmo drag cleanly if recording starts or layer changes
  useEffect(() => {
    if (isRecording || !showGizmo) {
      gizmoDragRef.current = null;
      setDragHud(null);
    }
  }, [isRecording, showGizmo]);

  const displayDimensions = useMemo(() => {
    if (zoom === 'fit') {
      const scale = Math.min(areaSize.width / sceneWidth, areaSize.height / sceneHeight);
      const clampedScale = Math.max(0.05, scale);
      return {
        width: Math.max(1, Math.round(sceneWidth * clampedScale)),
        height: Math.max(1, Math.round(sceneHeight * clampedScale)),
        scalePct: Math.round(clampedScale * 100),
      };
    }
    return {
      width: Math.max(1, Math.round(sceneWidth * zoom)),
      height: Math.max(1, Math.round(sceneHeight * zoom)),
      scalePct: Math.round(zoom * 100),
    };
  }, [zoom, areaSize.width, areaSize.height, sceneWidth, sceneHeight]);

  const selectedLayer = useMemo(() => {
    if (!project || !selectedLayerId) return null;
    return project.layers.find((l) => l.id === selectedLayerId) ?? null;
  }, [project, selectedLayerId]);

  const canRenderGizmo = Boolean(
    showGizmo &&
      project &&
      selectedLayer &&
      selectedLayerState?.active &&
      !isRecording &&
      !selectedLayer.locked &&
      GIZMO_SUPPORTED_TAGS.has(selectedLayer.tag),
  );

  const scenePerCssPx = sceneWidth / Math.max(1, displayDimensions.width - 2);

  const gizmoGeometry = useMemo(() => {
    if (!canRenderGizmo || !project || !selectedLayer || !selectedLayerState) {
      return null;
    }

    const bounds = computeLayerLocalBounds(selectedLayer, project, currentTimeMs);
    const tr = selectedLayerState.transform;
    const mat = transformToMatrix(tr);

    const pTL = mapPoint(mat, { x: bounds.left, y: bounds.top });
    const pTR = mapPoint(mat, { x: bounds.right, y: bounds.top });
    const pBR = mapPoint(mat, { x: bounds.right, y: bounds.bottom });
    const pBL = mapPoint(mat, { x: bounds.left, y: bounds.bottom });

    const pBoxCenter = mapPoint(mat, {
      x: (bounds.left + bounds.right) / 2,
      y: (bounds.top + bounds.bottom) / 2,
    });
    const pTopMid: Vec2 = {
      x: (pTL.x + pTR.x) / 2,
      y: (pTL.y + pTR.y) / 2,
    };

    const pivotScene: Vec2 = {
      x: tr.location.x + tr.pivot.x,
      y: tr.location.y + tr.pivot.y,
    };

    // Outward unit normal from box center through top-edge midpoint
    let outX = pTopMid.x - pBoxCenter.x;
    let outY = pTopMid.y - pBoxCenter.y;
    const outLen = Math.hypot(outX, outY);
    if (outLen > 1e-3) {
      outX /= outLen;
      outY /= outLen;
    } else {
      const fallbackDir = rot2D({ x: 0, y: -1 }, tr.rotation);
      outX = fallbackDir.x;
      outY = fallbackDir.y;
    }

    const stemLen = 28 * scenePerCssPx;
    const pRotKnob: Vec2 = {
      x: pTopMid.x + outX * stemLen,
      y: pTopMid.y + outY * stemLen,
    };

    const corners: Array<{ id: string; pt: Vec2; cursor: string }> = [
      { id: 'tl', pt: pTL, cursor: getCornerCursor(pTL.x - pBoxCenter.x, pTL.y - pBoxCenter.y) },
      { id: 'tr', pt: pTR, cursor: getCornerCursor(pTR.x - pBoxCenter.x, pTR.y - pBoxCenter.y) },
      { id: 'br', pt: pBR, cursor: getCornerCursor(pBR.x - pBoxCenter.x, pBR.y - pBoxCenter.y) },
      { id: 'bl', pt: pBL, cursor: getCornerCursor(pBL.x - pBoxCenter.x, pBL.y - pBoxCenter.y) },
    ];

    const polyPoints = `${pTL.x},${pTL.y} ${pTR.x},${pTR.y} ${pBR.x},${pBR.y} ${pBL.x},${pBL.y}`;

    return {
      corners,
      pTL,
      pTR,
      pBR,
      pBL,
      pTopMid,
      pRotKnob,
      pBoxCenter,
      pivotScene,
      polyPoints,
      isNull: selectedLayer.tag === 'nullobj',
    };
  }, [canRenderGizmo, project, selectedLayer, selectedLayerState, currentTimeMs, scenePerCssPx]);

  const clientToScene = (clientX: number, clientY: number): Vec2 | null => {
    const el = canvasRef.current ?? svgRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * sceneWidth,
      y: ((clientY - rect.top) / rect.height) * sceneHeight,
    };
  };

  const startGizmoDrag = (
    event: ReactPointerEvent<SVGElement>,
    mode: GizmoDragMode,
    cornerIndex?: number,
  ) => {
    if (!editor || !project || !selectedLayer || !selectedLayerState) return;
    if (event.button !== 0) return;

    event.stopPropagation();
    event.preventDefault();

    const startPointerScene = clientToScene(event.clientX, event.clientY);
    if (!startPointerScene) return;

    const t = layerFractionalTime(selectedLayer, currentTimeMs);
    const localTransform = evaluateTransform(selectedLayer.transform, t, project.scene);
    const worldTransform = selectedLayerState.transform;

    let parentRotation = 0;
    let parentScaleX = 1;
    let parentScaleY = 1;
    if (selectedLayer.parent && selectedLayer.parent !== '0') {
      const parentLayer = project.layers.find((l) => l.id === selectedLayer.parent);
      if (parentLayer) {
        const parentWorld = applyLayerParenting(parentLayer, project, currentTimeMs);
        parentRotation = parentWorld.rotation;
        parentScaleX = parentWorld.scale.x;
        parentScaleY = parentWorld.scale.y;
      }
    }

    const centerScene: Vec2 = {
      x: worldTransform.location.x + worldTransform.pivot.x,
      y: worldTransform.location.y + worldTransform.pivot.y,
    };

    const dx0 = startPointerScene.x - centerScene.x;
    const dy0 = startPointerScene.y - centerScene.y;
    const startDist = Math.max(4, Math.hypot(dx0, dy0));
    const worldRotRad = (worldTransform.rotation * Math.PI) / 180;
    const cos = Math.cos(worldRotRad);
    const sin = Math.sin(worldRotRad);
    const rawLocalX = dx0 * cos + dy0 * sin;
    const rawLocalY = -dx0 * sin + dy0 * cos;
    const startLocalX = Math.abs(rawLocalX) < 4 ? (rawLocalX < 0 ? -4 : 4) : rawLocalX;
    const startLocalY = Math.abs(rawLocalY) < 4 ? (rawLocalY < 0 ? -4 : 4) : rawLocalY;
    const startAngleDeg = (Math.atan2(dy0, dx0) * 180) / Math.PI;

    gizmoDragRef.current = {
      mode,
      layerId: selectedLayer.id,
      pointerId: event.pointerId,
      cornerIndex,
      startPointerScene,
      centerScene,
      startLoc: { ...localTransform.location },
      startScale: { ...localTransform.scale },
      startRotation: localTransform.rotation,
      parentRotation,
      parentScaleX,
      parentScaleY,
      worldRotRad,
      startDist,
      startLocalX,
      startLocalY,
      lastAngleDeg: startAngleDeg,
      accumDeltaDeg: 0,
    };

    event.currentTarget.setPointerCapture(event.pointerId);

    if (mode === 'move') {
      setDragHud({
        mode: 'move',
        tag: 'POS',
        text: `X: ${Math.round(localTransform.location.x)}  Y: ${Math.round(localTransform.location.y)}`,
        hint: 'Shift: Axis',
        anchorScene: startPointerScene,
        constrainAxis: null,
        originScene: centerScene,
      });
    } else if (mode === 'scale') {
      const uniform = Math.abs(localTransform.scale.x - localTransform.scale.y) < 0.005;
      setDragHud({
        mode: 'scale',
        cornerIndex,
        tag: 'SCALE',
        text: uniform
          ? `Scale: ${localTransform.scale.x.toFixed(2)}×`
          : `Scale: ${localTransform.scale.x.toFixed(2)}× / ${localTransform.scale.y.toFixed(2)}×`,
        hint: 'Alt: Free X/Y',
        anchorScene: startPointerScene,
      });
    } else {
      setDragHud({
        mode: 'rotate',
        tag: 'ROT',
        text: `Rot: ${localTransform.rotation.toFixed(1)}°`,
        hint: 'Shift: 15°',
        anchorScene: startPointerScene,
        originScene: centerScene,
        pointerScene: startPointerScene,
      });
    }
  };

  const handleGizmoPointerMove = (event: ReactPointerEvent<SVGElement>) => {
    const drag = gizmoDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !editor) return;

    event.stopPropagation();
    const curScene = clientToScene(event.clientX, event.clientY);
    if (!curScene) return;

    if (drag.mode === 'move') {
      let dxScene = curScene.x - drag.startPointerScene.x;
      let dyScene = curScene.y - drag.startPointerScene.y;
      let constrainAxis: 'x' | 'y' | null = null;

      if (event.shiftKey) {
        if (Math.abs(dxScene) >= Math.abs(dyScene)) {
          dyScene = 0;
          constrainAxis = 'x';
        } else {
          dxScene = 0;
          constrainAxis = 'y';
        }
      }

      let dxLocal = dxScene;
      let dyLocal = dyScene;
      if (
        drag.parentRotation !== 0 ||
        drag.parentScaleX !== 1 ||
        drag.parentScaleY !== 1
      ) {
        const unrot = rot2D({ x: dxScene, y: dyScene }, -drag.parentRotation);
        dxLocal = Math.abs(drag.parentScaleX) > 1e-4 ? unrot.x / drag.parentScaleX : unrot.x;
        dyLocal = Math.abs(drag.parentScaleY) > 1e-4 ? unrot.y / drag.parentScaleY : unrot.y;
      }

      const nextLoc: Vec3 = {
        x: round2(drag.startLoc.x + dxLocal),
        y: round2(drag.startLoc.y + dyLocal),
        z: drag.startLoc.z,
      };

      editor.updateTransformProp(drag.layerId, 'location', nextLoc, `gizmo:move:${drag.layerId}`);
      setDragHud({
        mode: 'move',
        tag: 'POS',
        text: `X: ${Math.round(nextLoc.x)}  Y: ${Math.round(nextLoc.y)}`,
        hint: constrainAxis ? (constrainAxis === 'x' ? 'X Lock' : 'Y Lock') : 'Shift: Axis',
        anchorScene: { x: curScene.x, y: curScene.y },
        constrainAxis,
        originScene: drag.centerScene,
      });
      return;
    }

    if (drag.mode === 'scale') {
      const dx = curScene.x - drag.centerScene.x;
      const dy = curScene.y - drag.centerScene.y;
      const baseSx = Math.abs(drag.startScale.x) < 1e-4 ? 0.01 : drag.startScale.x;
      const baseSy = Math.abs(drag.startScale.y) < 1e-4 ? 0.01 : drag.startScale.y;

      let nextSx: number;
      let nextSy: number;
      let hint: string;

      if (event.altKey) {
        const cos = Math.cos(drag.worldRotRad);
        const sin = Math.sin(drag.worldRotRad);
        const curLocalX = dx * cos + dy * sin;
        const curLocalY = -dx * sin + dy * cos;
        const rx = clampSignedMagnitude(curLocalX / drag.startLocalX, 0.02, 50);
        const ry = clampSignedMagnitude(curLocalY / drag.startLocalY, 0.02, 50);
        nextSx = round3(baseSx * rx);
        nextSy = round3(baseSy * ry);
        hint = 'Free X/Y';
      } else {
        const curDist = Math.hypot(dx, dy);
        const ratio = clamp(curDist / drag.startDist, 0.02, 50);
        nextSx = round3(baseSx * ratio);
        nextSy = round3(baseSy * ratio);
        hint = 'Alt: Free X/Y';
      }

      editor.updateTransformProp(
        drag.layerId,
        'scale',
        { x: nextSx, y: nextSy },
        `gizmo:scale:${drag.layerId}`,
      );

      const uniform = Math.abs(nextSx - nextSy) < 0.005;
      setDragHud({
        mode: 'scale',
        cornerIndex: drag.cornerIndex,
        tag: 'SCALE',
        text: uniform
          ? `Scale: ${nextSx.toFixed(2)}×`
          : `Scale: ${nextSx.toFixed(2)}× / ${nextSy.toFixed(2)}×`,
        hint,
        anchorScene: { x: curScene.x, y: curScene.y },
      });
      return;
    }

    if (drag.mode === 'rotate') {
      const curAngleDeg =
        (Math.atan2(curScene.y - drag.centerScene.y, curScene.x - drag.centerScene.x) * 180) /
        Math.PI;
      let step = curAngleDeg - drag.lastAngleDeg;
      while (step > 180) step -= 360;
      while (step < -180) step += 360;
      drag.accumDeltaDeg += step;
      drag.lastAngleDeg = curAngleDeg;

      const rawDeg = drag.startRotation + drag.accumDeltaDeg;
      const deg = event.shiftKey ? Math.round(rawDeg / 15) * 15 : Math.round(rawDeg * 10) / 10;

      editor.updateTransformProp(drag.layerId, 'rotation', deg, `gizmo:rot:${drag.layerId}`);
      setDragHud({
        mode: 'rotate',
        tag: 'ROT',
        text: `Rot: ${deg.toFixed(1)}°`,
        hint: event.shiftKey ? '15° Snap' : 'Shift: 15°',
        anchorScene: { x: curScene.x, y: curScene.y },
        originScene: drag.centerScene,
        pointerScene: curScene,
      });
    }
  };

  const endGizmoDrag = (event: ReactPointerEvent<SVGElement>) => {
    const drag = gizmoDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    gizmoDragRef.current = null;
    setDragHud(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  /** Top-most active, unlocked, renderable layer under the pointer. */
  const pickLayerAt = (clientX: number, clientY: number): string | null => {
    if (!project) return null;
    const pt = clientToScene(clientX, clientY);
    if (!pt) return null;

    for (let i = project.layers.length - 1; i >= 0; i--) {
      const layer = project.layers[i];
      if (!layer) continue;
      if (layer.hidden || layer.locked || !GIZMO_SUPPORTED_TAGS.has(layer.tag)) continue;
      if (!isLayerActiveAtTime(layer.startTime, layer.endTime, currentTimeMs)) continue;

      const worldTransform = applyLayerParenting(layer, project, currentTimeMs);
      const mat = transformToMatrix(worldTransform);
      const inv = invertMatrix3x3(mat);
      if (!inv) continue;

      const localPt = mapPoint(inv, pt);
      const bounds = computeLayerLocalBounds(layer, project, currentTimeMs);
      if (
        localPt.x >= bounds.left &&
        localPt.x <= bounds.right &&
        localPt.y >= bounds.top &&
        localPt.y <= bounds.bottom
      ) {
        return layer.id;
      }
    }
    return null;
  };

  const handleStageBackgroundPointerDown = (event: ReactPointerEvent<SVGRectElement>) => {
    if (!onSelectLayer || !project || isRecording || event.button !== 0) return;
    onSelectLayer(pickLayerAt(event.clientX, event.clientY));
  };

  const handleStageContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onLayerContextMenu || !project || isRecording) return;
    event.preventDefault();
    const layerId = pickLayerAt(event.clientX, event.clientY) ?? selectedLayerId;
    if (!layerId) return;
    onSelectLayer?.(layerId);
    onLayerContextMenu(layerId, event.clientX, event.clientY);
  };

  const missingCount = stats?.missingEffects.length ?? 0;
  const warningCount = stats?.warnings.length ?? 0;
  const totalIssues = missingCount + warningCount;

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);

    const assetUri = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    if (assetUri) {
      onDropAsset(assetUri);
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) onDropFiles(files);
  };

  const handleEmptyXmlChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onOpenXmlFile(file);
    }
    event.target.value = '';
  };

  const frameNumber = stats?.frame ?? Math.max(0, Math.floor((currentTimeMs / 1000) * sceneFps));

  // Readout pill CSS coordinates inside .wm-canvas-stage-wrap
  const readoutStyle = useMemo(() => {
    if (!dragHud) return null;
    const rawX = (dragHud.anchorScene.x / sceneWidth) * displayDimensions.width;
    const rawY = (dragHud.anchorScene.y / sceneHeight) * displayDimensions.height - 16;
    const left = clamp(rawX, 74, Math.max(74, displayDimensions.width - 74));
    const top = clamp(rawY, 32, Math.max(32, displayDimensions.height - 8));
    return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };
  }, [dragHud, sceneWidth, sceneHeight, displayDimensions.width, displayDimensions.height]);

  const strokePx = 1.5 * scenePerCssPx;
  const shadowStrokePx = 3.2 * scenePerCssPx;
  const cornerSize = 8.5 * scenePerCssPx;
  const cornerHitSize = 20 * scenePerCssPx;
  const rotRadius = 6 * scenePerCssPx;
  const rotHitRadius = 15 * scenePerCssPx;
  const pivotRadius = 5.5 * scenePerCssPx;
  const pivotArm = 10 * scenePerCssPx;

  const showSvgOverlay = Boolean(showGizmo && project && !isRecording && (canRenderGizmo || onSelectLayer));
  const sceneBreadcrumbs = editor?.sceneBreadcrumbs;
  const showSceneBreadcrumbs = Boolean(sceneBreadcrumbs && sceneBreadcrumbs.length > 1);

  return (
    <section
      className={`ae-panel wm-viewport ${focused ? 'is-focused' : ''}`}
      onPointerDown={onFocusPanel}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* AE Top Composition Panel Tab Bar */}
      <div className="ae-panel-header">
        <div className="ae-panel-tabs" role="tablist" aria-label="Composition tabs">
          <div className="ae-panel-tab is-active" role="tab" aria-selected="true">
            <CompIcon size={12} />
            <span>
              Composition {project ? `· ${projectName || 'Comp 1'}` : '(none)'}
            </span>
          </div>
          {showSceneBreadcrumbs && sceneBreadcrumbs && (
            <div
              className="ae-panel-tab"
              style={{ gap: 4, cursor: 'default', background: '#1e2838', color: '#a9d1ff' }}
            >
              <span>Group Depth {sceneBreadcrumbs.length - 1}</span>
            </div>
          )}
        </div>
        {project && (
          <span
            className="wm-mono"
            style={{ fontSize: 10.5, color: 'var(--text-secondary)', paddingRight: 6 }}
          >
            {sceneWidth}×{sceneHeight} · {sceneFps} fps
          </span>
        )}
      </div>

      <div className="wm-viewport-bar">
        <div className="wm-viewport-bar-group">
          <div className="wm-segmented" role="group" aria-label="Viewport zoom">
            <button
              type="button"
              disabled={!project}
              className={project && zoom === 'fit' ? 'is-active' : ''}
              onClick={() => setZoom('fit')}
              title="Fit viewport"
            >
              Fit
            </button>
            <button
              type="button"
              disabled={!project}
              className={project && zoom === 0.5 ? 'is-active' : ''}
              onClick={() => setZoom(0.5)}
              title="50% actual size"
            >
              50%
            </button>
            <button
              type="button"
              disabled={!project}
              className={project && zoom === 1 ? 'is-active' : ''}
              onClick={() => setZoom(1)}
              title="100% actual size"
            >
              100%
            </button>
          </div>
          <span className="wm-viewport-info wm-mono" title="Auto resolution: the preview renders at the size it is shown (exports always use the full composition size)">
            {project ? `${displayDimensions.scalePct}% · Auto` : '—'}
          </span>
          {isRecording && (
            <span className="wm-rec-badge wm-mono">
              <span className="wm-rec-dot" />
              REC
            </span>
          )}
        </div>

        <div className="wm-viewport-bar-group">
          <button
            type="button"
            disabled={!project}
            className={`wm-gizmo-toggle-btn ${project && showGizmo ? 'is-active' : ''}`}
            onClick={handleToggleGizmo}
            title={
              showGizmo
                ? 'Hide on-canvas transform gizmo (move, scale, rotate)'
                : 'Show on-canvas transform gizmo'
            }
            aria-pressed={Boolean(project && showGizmo)}
          >
            <CursorSelectIcon size={12} />
            <span>Gizmo</span>
          </button>

          <button
            type="button"
            disabled={!project}
            className={`wm-icon-btn ${project && checkerboard ? 'is-active' : ''}`}
            onClick={onToggleCheckerboard}
            title="Toggle transparency grid"
            aria-label="Toggle transparency grid"
            aria-pressed={Boolean(project && checkerboard)}
          >
            <CheckerboardIcon size={13} />
          </button>

          <button
            type="button"
            disabled={!project}
            className={`wm-icon-btn ${project && showHud ? 'is-active' : ''}`}
            onClick={handleToggleHud}
            title="Toggle render telemetry HUD"
            aria-label="Toggle render telemetry HUD"
            aria-pressed={Boolean(project && showHud)}
          >
            <SlidersIcon size={13} />
          </button>

          <span
            className="wm-mono"
            style={{
              fontSize: 11,
              color: project ? 'var(--accent-bright)' : 'var(--text-muted)',
              paddingLeft: 6,
              borderLeft: '1px solid #2e2e2e',
            }}
          >
            {project ? formatHudTimecode(currentTimeMs, sceneFps) : '00:00.00'}
          </span>
        </div>
      </div>

      {showSceneBreadcrumbs && sceneBreadcrumbs && (
        <div
          role="region"
          aria-label="EmbedScene group navigation"
          className="ae-comp-breadcrumb-bar"
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              minWidth: 0,
              flex: 1,
              overflow: 'hidden',
            }}
          >
            <button
              type="button"
              className="wm-tl-tool-btn"
              style={{ height: 20, padding: '0 7px', flexShrink: 0 }}
              onClick={() => editor?.exitEmbedSceneToDepth?.(sceneBreadcrumbs.length - 2)}
              title={`Back to ${sceneBreadcrumbs[sceneBreadcrumbs.length - 2]?.label ?? 'parent scene'}`}
            >
              <ArrowLeftIcon size={11} />
              <span>Back</span>
            </button>

            <nav aria-label="Scene breadcrumb trail" className="ae-comp-breadcrumb-trail">
              {sceneBreadcrumbs.map((crumb, idx) => {
                const isCurrent = idx === sceneBreadcrumbs.length - 1;
                return (
                  <span
                    key={`${crumb.layerId ?? 'root'}-${idx}`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3, flexShrink: 0 }}
                  >
                    {idx > 0 && (
                      <span
                        aria-hidden="true"
                        style={{ color: 'var(--text-muted)', display: 'inline-flex' }}
                      >
                        <ChevronRightIcon size={10} />
                      </span>
                    )}
                    {isCurrent ? (
                      <span
                        aria-current="location"
                        title={crumb.label}
                        className="ae-comp-crumb-current"
                      >
                        {crumb.label}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => editor?.exitEmbedSceneToDepth?.(idx)}
                        title={`Return to ${crumb.label}`}
                        className="ae-comp-crumb-btn"
                      >
                        {crumb.label}
                      </button>
                    )}
                  </span>
                );
              })}
            </nav>
          </div>

          <span className="ae-comp-group-badge wm-mono">Editing Group</span>
        </div>
      )}

      {showHud && project && (
        <div className="wm-hud">
          <div className="wm-hud-strip wm-mono">
            <span className="wm-hud-metric is-accent">
              F <strong>{frameNumber}</strong>
            </span>
            <span className="wm-hud-metric">
              <strong>{formatHudTimecode(currentTimeMs, sceneFps)}</strong>
            </span>
            <span className="wm-hud-metric">
              Layers <strong>{stats?.activeLayers ?? 0}</strong>/{project.layers.length}
            </span>
            <span className="wm-hud-metric">
              Draws <strong>{stats?.drawCalls ?? 0}</strong>
            </span>
            <span className="wm-hud-metric">
              FX <strong>{stats?.effectsExecuted ?? 0}</strong>
            </span>
            <span className="wm-hud-metric">
              <strong>{(stats?.renderMs ?? 0).toFixed(2)} ms</strong>
            </span>
          </div>

          {totalIssues > 0 && (
            <div className="wm-hud-warn-wrap">
              <button
                type="button"
                className="wm-hud-warn-btn wm-mono"
                onClick={() => setShowWarnings((prev) => !prev)}
                title="Inspect missing effects and renderer warnings"
              >
                <svg
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  <line x1="12" y1="9" x2="12" y2="13" />
                  <line x1="12" y1="17" x2="12.01" y2="17" />
                </svg>
                {missingCount > 0 ? `${missingCount} Missing FX` : `${warningCount} Warn`}
              </button>

              {showWarnings && (
                <div className="wm-hud-warn-popover">
                  {missingCount > 0 && (
                    <>
                      <h4>Missing Effects ({missingCount})</h4>
                      <ul className="wm-mono">
                        {stats?.missingEffects.map((id) => (
                          <li key={id}>{id}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {warningCount > 0 && (
                    <>
                      <h4 style={{ marginTop: missingCount > 0 ? 10 : 0 }}>
                        Renderer Warnings ({warningCount})
                      </h4>
                      <ul>
                        {stats?.warnings.map((w, idx) => (
                          <li key={`${idx}-${w}`}>{w}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      <div
        ref={areaRef}
        className={`wm-viewport-canvas-area ${zoom !== 'fit' ? 'is-zoomed' : ''}`}
      >
        <div className="wm-canvas-center-pad">
          <div
            className="wm-canvas-stage-wrap"
            onContextMenu={handleStageContextMenu}
            style={{
              width: `${displayDimensions.width}px`,
              height: `${displayDimensions.height}px`,
            }}
          >
            <div className={`wm-canvas-shell ${checkerboard ? 'is-checkerboard' : ''}`}>
              <canvas
                ref={canvasRef}
                aria-label={project ? `Overshoot canvas for ${projectName}` : 'Overshoot WebGL 2 canvas'}
              />
            </div>

            {showSvgOverlay && (
              <svg
                ref={svgRef}
                className={`wm-gizmo-svg ${onSelectLayer ? 'is-pickable' : ''}`}
                viewBox={`0 0 ${sceneWidth} ${sceneHeight}`}
                preserveAspectRatio="none"
                aria-label="Layer transform gizmo overlay"
              >
                {onSelectLayer && (
                  <rect
                    className="wm-gizmo-bg-hit"
                    x={0}
                    y={0}
                    width={sceneWidth}
                    height={sceneHeight}
                    onPointerDown={handleStageBackgroundPointerDown}
                  />
                )}

                {gizmoGeometry && (
                  <g>
                    {/* Axis-constraint or rotation ray guide while dragging */}
                    {dragHud?.mode === 'move' && dragHud.constrainAxis && dragHud.originScene && (
                      <line
                        className={`wm-gizmo-guide-line ${
                          dragHud.constrainAxis === 'x' ? 'is-axis-x' : 'is-axis-y'
                        }`}
                        x1={dragHud.constrainAxis === 'x' ? 0 : dragHud.originScene.x}
                        y1={dragHud.constrainAxis === 'y' ? 0 : dragHud.originScene.y}
                        x2={dragHud.constrainAxis === 'x' ? sceneWidth : dragHud.originScene.x}
                        y2={dragHud.constrainAxis === 'y' ? sceneHeight : dragHud.originScene.y}
                        strokeWidth={1.25 * scenePerCssPx}
                        strokeDasharray={`${5 * scenePerCssPx} ${4 * scenePerCssPx}`}
                      />
                    )}
                    {dragHud?.mode === 'rotate' && dragHud.originScene && dragHud.pointerScene && (
                      <line
                        className="wm-gizmo-guide-line is-rot-ray"
                        x1={dragHud.originScene.x}
                        y1={dragHud.originScene.y}
                        x2={dragHud.pointerScene.x}
                        y2={dragHud.pointerScene.y}
                        strokeWidth={1.2 * scenePerCssPx}
                        strokeDasharray={`${4 * scenePerCssPx} ${4 * scenePerCssPx}`}
                      />
                    )}

                    {/* Draggable Layer Bounding Box Body */}
                    <polygon
                      className={`wm-gizmo-body-hit ${editor ? 'is-editable' : ''} ${
                        dragHud?.mode === 'move' ? 'is-dragging' : ''
                      }`}
                      points={gizmoGeometry.polyPoints}
                      onPointerDown={(e) => startGizmoDrag(e, 'move')}
                      onPointerMove={handleGizmoPointerMove}
                      onPointerUp={endGizmoDrag}
                      onPointerCancel={endGizmoDrag}
                    >
                      <title>
                        {editor
                          ? 'Drag to move layer (hold Shift to lock X/Y axis)'
                          : selectedLayer?.label || `#${selectedLayer?.id ?? ''}`}
                      </title>
                    </polygon>

                    {/* Dual-stroke crisp selection border */}
                    <polygon
                      className="wm-gizmo-outline-shadow"
                      points={gizmoGeometry.polyPoints}
                      strokeWidth={shadowStrokePx}
                    />
                    <polygon
                      className={`wm-gizmo-outline ${dragHud ? 'is-active-drag' : ''}`}
                      points={gizmoGeometry.polyPoints}
                      strokeWidth={strokePx}
                      strokeDasharray={
                        gizmoGeometry.isNull
                          ? `${5 * scenePerCssPx} ${3.5 * scenePerCssPx}`
                          : undefined
                      }
                    />

                    {/* Subtle diagonal cross for Null Object layers */}
                    {gizmoGeometry.isNull && (
                      <>
                        <line
                          className="wm-gizmo-null-diag"
                          x1={gizmoGeometry.pTL.x}
                          y1={gizmoGeometry.pTL.y}
                          x2={gizmoGeometry.pBR.x}
                          y2={gizmoGeometry.pBR.y}
                          strokeWidth={1 * scenePerCssPx}
                        />
                        <line
                          className="wm-gizmo-null-diag"
                          x1={gizmoGeometry.pTR.x}
                          y1={gizmoGeometry.pTR.y}
                          x2={gizmoGeometry.pBL.x}
                          y2={gizmoGeometry.pBL.y}
                          strokeWidth={1 * scenePerCssPx}
                        />
                      </>
                    )}

                    {/* Top-center Rotation Stem + Circular Knob */}
                    <line
                      className="wm-gizmo-stem-shadow"
                      x1={gizmoGeometry.pTopMid.x}
                      y1={gizmoGeometry.pTopMid.y}
                      x2={gizmoGeometry.pRotKnob.x}
                      y2={gizmoGeometry.pRotKnob.y}
                      strokeWidth={shadowStrokePx}
                    />
                    <line
                      className="wm-gizmo-stem"
                      x1={gizmoGeometry.pTopMid.x}
                      y1={gizmoGeometry.pTopMid.y}
                      x2={gizmoGeometry.pRotKnob.x}
                      y2={gizmoGeometry.pRotKnob.y}
                      strokeWidth={strokePx}
                    />

                    {/* Pivot Crosshair */}
                    <g>
                      <circle
                        className="wm-gizmo-pivot-shadow"
                        cx={gizmoGeometry.pivotScene.x}
                        cy={gizmoGeometry.pivotScene.y}
                        r={pivotRadius}
                        strokeWidth={shadowStrokePx}
                      />
                      <line
                        className="wm-gizmo-pivot-shadow"
                        x1={gizmoGeometry.pivotScene.x - pivotArm}
                        y1={gizmoGeometry.pivotScene.y}
                        x2={gizmoGeometry.pivotScene.x + pivotArm}
                        y2={gizmoGeometry.pivotScene.y}
                        strokeWidth={shadowStrokePx}
                      />
                      <line
                        className="wm-gizmo-pivot-shadow"
                        x1={gizmoGeometry.pivotScene.x}
                        y1={gizmoGeometry.pivotScene.y - pivotArm}
                        x2={gizmoGeometry.pivotScene.x}
                        y2={gizmoGeometry.pivotScene.y + pivotArm}
                        strokeWidth={shadowStrokePx}
                      />
                      <circle
                        className="wm-gizmo-pivot-ring"
                        cx={gizmoGeometry.pivotScene.x}
                        cy={gizmoGeometry.pivotScene.y}
                        r={pivotRadius}
                        strokeWidth={1.3 * scenePerCssPx}
                      />
                      <line
                        className="wm-gizmo-pivot-cross"
                        x1={gizmoGeometry.pivotScene.x - pivotArm}
                        y1={gizmoGeometry.pivotScene.y}
                        x2={gizmoGeometry.pivotScene.x + pivotArm}
                        y2={gizmoGeometry.pivotScene.y}
                        strokeWidth={1.3 * scenePerCssPx}
                      />
                      <line
                        className="wm-gizmo-pivot-cross"
                        x1={gizmoGeometry.pivotScene.x}
                        y1={gizmoGeometry.pivotScene.y - pivotArm}
                        x2={gizmoGeometry.pivotScene.x}
                        y2={gizmoGeometry.pivotScene.y + pivotArm}
                        strokeWidth={1.3 * scenePerCssPx}
                      />
                    </g>

                    {/* 4 Corner Scale Handles */}
                    {gizmoGeometry.corners.map((corner, idx) => (
                      <g
                        key={corner.id}
                        className={`wm-gizmo-handle-group ${
                          dragHud?.mode === 'scale' && dragHud.cornerIndex === idx
                            ? 'is-active'
                            : ''
                        }`}
                        style={{ cursor: editor ? corner.cursor : 'default' }}
                        onPointerDown={(e) => startGizmoDrag(e, 'scale', idx)}
                        onPointerMove={handleGizmoPointerMove}
                        onPointerUp={endGizmoDrag}
                        onPointerCancel={endGizmoDrag}
                      >
                        <title>
                          {editor
                            ? 'Drag corner to scale proportionally (hold Alt for independent X/Y)'
                            : 'Corner handle'}
                        </title>
                        <rect
                          className="wm-gizmo-handle-hit"
                          x={corner.pt.x - cornerHitSize / 2}
                          y={corner.pt.y - cornerHitSize / 2}
                          width={cornerHitSize}
                          height={cornerHitSize}
                        />
                        <rect
                          className="wm-gizmo-corner-visual"
                          x={corner.pt.x - cornerSize / 2}
                          y={corner.pt.y - cornerSize / 2}
                          width={cornerSize}
                          height={cornerSize}
                          rx={1.5 * scenePerCssPx}
                          strokeWidth={1.6 * scenePerCssPx}
                        />
                      </g>
                    ))}

                    {/* Rotation Knob Handle */}
                    <g
                      className={`wm-gizmo-rot-group ${
                        dragHud?.mode === 'rotate' ? 'is-active' : ''
                      }`}
                      style={{ cursor: editor ? undefined : 'default' }}
                      onPointerDown={(e) => startGizmoDrag(e, 'rotate')}
                      onPointerMove={handleGizmoPointerMove}
                      onPointerUp={endGizmoDrag}
                      onPointerCancel={endGizmoDrag}
                    >
                      <title>
                        {editor
                          ? 'Drag to rotate layer (hold Shift to snap to 15° increments)'
                          : 'Rotation handle'}
                      </title>
                      <circle
                        className="wm-gizmo-handle-hit"
                        cx={gizmoGeometry.pRotKnob.x}
                        cy={gizmoGeometry.pRotKnob.y}
                        r={rotHitRadius}
                      />
                      <circle
                        className="wm-gizmo-rot-visual"
                        cx={gizmoGeometry.pRotKnob.x}
                        cy={gizmoGeometry.pRotKnob.y}
                        r={rotRadius}
                        strokeWidth={1.6 * scenePerCssPx}
                      />
                      <circle
                        className="wm-gizmo-rot-dot"
                        cx={gizmoGeometry.pRotKnob.x}
                        cy={gizmoGeometry.pRotKnob.y}
                        r={2 * scenePerCssPx}
                      />
                    </g>
                  </g>
                )}
              </svg>
            )}

            {/* Floating Live Transform Readout Pill During Drag */}
            {dragHud && readoutStyle && (
              <div className="wm-gizmo-readout wm-mono" style={readoutStyle}>
                <span className="wm-gizmo-readout-tag">{dragHud.tag}</span>
                <span>{dragHud.text}</span>
                {dragHud.hint && <span className="wm-gizmo-readout-hint">{dragHud.hint}</span>}
              </div>
            )}
          </div>
        </div>
      </div>

      {!project && (
        <div className="wm-empty-stage" style={{ top: 26 }}>
          <div className="ae-comp-empty">
            <div className="ae-comp-empty-tiles">
              <button
                type="button"
                className="ae-comp-tile"
                onClick={() => onCreateBlankProject?.()}
              >
                <CompIcon size={44} strokeWidth={1.1} />
                <span className="ae-comp-tile-label">New Composition</span>
              </button>

              <button
                type="button"
                className="ae-comp-tile"
                onClick={() => emptyFileInputRef.current?.click()}
              >
                <CompFromFootageIcon size={44} strokeWidth={1.1} />
                <span className="ae-comp-tile-label">Open AM XML Project</span>
              </button>
            </div>

            {hasLocalSample && (
              <button
                type="button"
                className="wm-btn wm-btn-accent-outline"
                onClick={onLoadLocalSample}
              >
                Load {sampleName ?? 'Local Sample'}
              </button>
            )}

            <div className="ae-comp-tip">
              <span className="ae-comp-tip-icon">
                <BulbIcon size={16} />
              </span>
              <div>
                <span className="ae-comp-tip-title">Tip of the Day</span>
                Drop an Alight Motion <span className="wm-mono">.xml</span> file anywhere on this
                panel, then browse {effectCount} real-time WebGL 2 effects inside the{' '}
                <strong>Effects &amp; Presets</strong> panel on the right.
              </div>
            </div>

            <input
              ref={emptyFileInputRef}
              type="file"
              accept=".xml,text/xml,application/xml"
              className="wm-hidden-input"
              onChange={handleEmptyXmlChange}
            />
          </div>
        </div>
      )}

      {isDragging && (
        <div className="wm-drop-overlay" style={showSceneBreadcrumbs ? { top: 76 } : undefined}>
          <strong>Drop to add to the composition</strong>
          <span>Images, video &amp; audio become layers at the playhead (missing media is relinked) · .xml / .amproj opens a project</span>
        </div>
      )}
    </section>
  );
}
