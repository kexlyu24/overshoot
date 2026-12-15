import { useEffect, useRef, useState } from 'react';
import type { AmLayer, AmProject } from '@web-motion/am-core';
import type { EffectCatalog } from '@web-motion/am-render';
import type { NewLayerPreset } from '../editorTypes.js';
import {
  CameraIcon,
  CheckIcon,
  CursorSelectIcon,
  ExportIcon,
  FolderXmlIcon,
  HomeIcon,
  LinkIcon,
  MediaImportIcon,
  NullBoxIcon,
  RedoIcon,
  ShapeCircleIcon,
  ShapeRectIcon,
  TypeTextIcon,
  UndoIcon,
} from './AeIcons.js';

export type AeWorkspacePreset = 'standard' | 'effects' | 'compact';

export interface AeTopChromeProps {
  project: AmProject | null;
  activeProject: AmProject | null;
  fileName: string;
  selectedLayer: AmLayer | null;
  catalog: EffectCatalog | null;
  canUndo: boolean;
  canRedo: boolean;
  isPlaying: boolean;
  checkerboard: boolean;
  showGizmo: boolean;
  showHud: boolean;
  showLeftDock: boolean;
  showRightDock: boolean;
  workspacePreset: AeWorkspacePreset;
  hasLocalSample: boolean;
  sampleName?: string;
  loadingSample: boolean;
  autoSaveStatus: 'idle' | 'saving' | 'saved' | 'error';
  mediaSummary: {
    linked: number;
    synthetic: number;
    missing: number;
    resolved: number;
    total: number;
  };
  hasCopiedEffect: boolean;
  isInsideNestedScene: boolean;
  effectCount: number;
  onOpenHome: () => void;
  onOpenHelp: () => void;
  onCreateBlankProject: () => void;
  onTriggerOpenXml: () => void;
  onOpenFromLink: () => void;
  onTriggerImportProjectFile: () => void;
  onImportProjectFromLink: () => void;
  onTriggerImportMedia: () => void;
  onLoadLocalSample: () => void;
  onSaveProjectNow: () => void;
  onOpenLibrary: () => void;
  onOpenMediaRelink: () => void;
  onOpenExport: () => void;
  onOpenSceneSettings: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onAddLayer: (preset: NewLayerPreset) => void;
  onDuplicateSelected: () => void;
  onSplitSelected: () => void;
  onDeleteSelected: () => void;
  onGroupSelected: () => void;
  onUngroupSelected: () => void;
  onEnterSelectedGroup: () => void;
  onExitToRootScene: () => void;
  onOpenAddEffect: () => void;
  onApplyQuickEffect: (effectId: string) => void;
  onPasteEffect: () => void;
  onTogglePlay: () => void;
  ramPreviewBuilding?: boolean;
  ramPreviewOnPlay?: boolean;
  onToggleRamPreviewOnPlay?: () => void;
  onRamPreview?: () => void;
  onClearRamCache?: () => void;
  onClearDiskCache?: () => void;
  onStepFrame: (delta: number) => void;
  onJumpStart: () => void;
  onJumpEnd: () => void;
  onToggleBookmark: () => void;
  onToggleGizmo: () => void;
  onToggleCheckerboard: () => void;
  onToggleHud: () => void;
  onToggleLeftDock: () => void;
  onToggleRightDock: () => void;
  onSelectWorkspacePreset: (preset: AeWorkspacePreset) => void;
  onResetWorkspaceLayout: () => void;
}

type MenuId =
  | 'file'
  | 'edit'
  | 'composition'
  | 'layer'
  | 'effect'
  | 'animation'
  | 'view'
  | 'window'
  | 'help';

interface MenuEntry {
  kind: 'item' | 'sep' | 'label';
  label?: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  onClick?: () => void;
}

const QUICK_EFFECT_IDS: ReadonlyArray<{ id: string; fallbackLabel: string }> = [
  { id: 'com.alightcreative.effects.exposure', fallbackLabel: 'Exposure / Gamma' },
  { id: 'com.alightcreative.effects.motionblur4', fallbackLabel: 'Motion Blur' },
  { id: 'com.alightcreative.effects.tile', fallbackLabel: 'Tiles' },
  { id: 'com.alightcreative.effects.oscillate3', fallbackLabel: 'Oscillate' },
  { id: 'com.alightcreative.effects.gaussianblur', fallbackLabel: 'Gaussian Blur' },
  { id: 'com.alightcreative.effects.glow2', fallbackLabel: 'Glow' },
  { id: 'com.alightcreative.effects.lumakey3', fallbackLabel: 'Luma Key' },
  { id: 'com.alightcreative.effects.swing2', fallbackLabel: 'Swing' },
];

export function AeTopChrome({
  project,
  activeProject,
  fileName,
  selectedLayer,
  catalog,
  canUndo,
  canRedo,
  isPlaying,
  checkerboard,
  showGizmo,
  showHud,
  showLeftDock,
  showRightDock,
  workspacePreset,
  hasLocalSample,
  sampleName,
  loadingSample,
  autoSaveStatus,
  mediaSummary,
  hasCopiedEffect,
  isInsideNestedScene,
  effectCount,
  onOpenHome,
  onOpenHelp,
  onCreateBlankProject,
  onTriggerOpenXml,
  onOpenFromLink,
  onTriggerImportProjectFile,
  onImportProjectFromLink,
  onTriggerImportMedia,
  onLoadLocalSample,
  onSaveProjectNow,
  onOpenLibrary,
  onOpenMediaRelink,
  onOpenExport,
  onOpenSceneSettings,
  onUndo,
  onRedo,
  onAddLayer,
  onDuplicateSelected,
  onSplitSelected,
  onDeleteSelected,
  onGroupSelected,
  onUngroupSelected,
  onEnterSelectedGroup,
  onExitToRootScene,
  onOpenAddEffect,
  onApplyQuickEffect,
  onPasteEffect,
  onTogglePlay,
  ramPreviewBuilding = false,
  ramPreviewOnPlay = false,
  onToggleRamPreviewOnPlay,
  onRamPreview,
  onClearRamCache,
  onClearDiskCache,
  onStepFrame,
  onJumpStart,
  onJumpEnd,
  onToggleBookmark,
  onToggleGizmo,
  onToggleCheckerboard,
  onToggleHud,
  onToggleLeftDock,
  onToggleRightDock,
  onSelectWorkspacePreset,
  onResetWorkspaceLayout,
}: AeTopChromeProps) {
  const [openMenu, setOpenMenu] = useState<{ id: MenuId; left: number; top: number } | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (menuBarRef.current?.contains(target)) return;
      setOpenMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const openMenuFromButton = (id: MenuId, el: HTMLButtonElement) => {
    const rect = el.getBoundingClientRect();
    setOpenMenu({
      id,
      left: Math.min(rect.left, Math.max(8, window.innerWidth - 240)),
      top: rect.bottom + 1,
    });
  };

  const runAndClose = (fn: () => void) => {
    setOpenMenu(null);
    fn();
  };

  const hasProject = Boolean(project && activeProject);
  const hasSelected = Boolean(hasProject && selectedLayer);
  const canEditSelected = Boolean(hasSelected && !selectedLayer?.locked);

  const effectNameLookup = (id: string, fallback: string) =>
    catalog?.effects.find((e) => e.id === id)?.name || fallback;

  const menus: Record<MenuId, MenuEntry[]> = {
    file: [
      { kind: 'item', label: 'Home Screen', onClick: onOpenHome },
      { kind: 'sep' },
      { kind: 'item', label: 'New Composition', onClick: onCreateBlankProject },
      { kind: 'item', label: 'Open Project (.xml / .amproj)…', onClick: onTriggerOpenXml },
      { kind: 'item', label: 'Open from Link / QR…', onClick: onOpenFromLink },
      ...(hasLocalSample
        ? [
            {
              kind: 'item' as const,
              label: loadingSample ? 'Loading Local Sample…' : `Open ${sampleName ?? 'Local Sample'}`,
              disabled: loadingSample,
              onClick: onLoadLocalSample,
            },
          ]
        : []),
      { kind: 'sep' },
      { kind: 'item', label: 'Save Project to Library', disabled: !hasProject, onClick: onSaveProjectNow },
      { kind: 'item', label: 'Project Library & Fonts…', onClick: onOpenLibrary },
      { kind: 'sep' },
      { kind: 'item', label: 'Import Media Layer(s)…', disabled: !hasProject, onClick: onTriggerImportMedia },
      { kind: 'item', label: 'Import Project File into Workspace…', disabled: !hasProject, onClick: onTriggerImportProjectFile },
      { kind: 'item', label: 'Import Project from Link / QR…', disabled: !hasProject, onClick: onImportProjectFromLink },
      { kind: 'item', label: 'Media Relinker…', disabled: !hasProject, onClick: onOpenMediaRelink },
      { kind: 'sep' },
      { kind: 'item', label: 'Export MP4 / WebM / PNG / XML…', disabled: !hasProject, onClick: onOpenExport },
    ],
    edit: [
      { kind: 'item', label: 'Undo', shortcut: 'Ctrl+Z', disabled: !canUndo, onClick: onUndo },
      { kind: 'item', label: 'Redo', shortcut: 'Ctrl+Shift+Z', disabled: !canRedo, onClick: onRedo },
      { kind: 'sep' },
      { kind: 'item', label: 'Duplicate Layer', disabled: !hasSelected, onClick: onDuplicateSelected },
      { kind: 'item', label: 'Split Layer at Playhead', disabled: !canEditSelected, onClick: onSplitSelected },
      { kind: 'item', label: 'Delete Selected Layer', disabled: !canEditSelected, onClick: onDeleteSelected },
      { kind: 'sep' },
      {
        kind: 'item',
        label: 'Paste Copied Effect',
        disabled: !canEditSelected || !hasCopiedEffect,
        onClick: onPasteEffect,
      },
    ],
    composition: [
      { kind: 'item', label: 'Composition Settings…', disabled: !hasProject, onClick: onOpenSceneSettings },
      { kind: 'sep' },
      {
        kind: 'item',
        label: isPlaying ? 'Pause Preview' : 'Play Preview',
        shortcut: 'Space',
        disabled: !hasProject,
        onClick: onTogglePlay,
      },
      {
        kind: 'item',
        label: `RAM Preview on Play: ${ramPreviewOnPlay ? 'On' : 'Off'}`,
        disabled: !onToggleRamPreviewOnPlay,
        onClick: () => onToggleRamPreviewOnPlay?.(),
      },
      {
        kind: 'item',
        label: ramPreviewBuilding ? 'Cancel RAM Preview' : 'RAM Preview from Start',
        shortcut: ramPreviewBuilding ? 'Esc' : 'Numpad 0',
        disabled: !hasProject || !onRamPreview,
        onClick: () => onRamPreview?.(),
      },
      {
        kind: 'item',
        label: 'Purge RAM Cache',
        disabled: !hasProject || !onClearRamCache,
        onClick: () => onClearRamCache?.(),
      },
      {
        kind: 'item',
        label: 'Purge Disk Cache',
        disabled: !onClearDiskCache,
        onClick: () => onClearDiskCache?.(),
      },
      {
        kind: 'item',
        label: 'Enter Selected Group (Precomp)',
        disabled: selectedLayer?.tag !== 'embedScene',
        onClick: onEnterSelectedGroup,
      },
      {
        kind: 'item',
        label: 'Return to Root Composition',
        disabled: !isInsideNestedScene,
        onClick: onExitToRootScene,
      },
      { kind: 'sep' },
      { kind: 'item', label: 'Export Composition…', disabled: !hasProject, onClick: onOpenExport },
    ],
    layer: [
      { kind: 'label', label: 'New Layer' },
      { kind: 'item', label: 'Rectangle Shape', disabled: !hasProject, onClick: () => onAddLayer('rect') },
      { kind: 'item', label: 'Circle Shape', disabled: !hasProject, onClick: () => onAddLayer('circle') },
      { kind: 'item', label: 'Text Layer', disabled: !hasProject, onClick: () => onAddLayer('text') },
      { kind: 'item', label: 'Null Object', disabled: !hasProject, onClick: () => onAddLayer('nullobj') },
      { kind: 'item', label: 'Camera', disabled: !hasProject, onClick: () => onAddLayer('camera') },
      { kind: 'item', label: 'Import Media Layer…', disabled: !hasProject, onClick: onTriggerImportMedia },
      { kind: 'sep' },
      {
        kind: 'item',
        label: 'Pre-compose (Group Layer)',
        disabled: !canEditSelected || selectedLayer?.tag === 'embedScene',
        onClick: onGroupSelected,
      },
      {
        kind: 'item',
        label: 'Ungroup EmbedScene',
        disabled: !canEditSelected || selectedLayer?.tag !== 'embedScene',
        onClick: onUngroupSelected,
      },
    ],
    effect: [
      {
        kind: 'item',
        label: `Browse All ${effectCount} Effects…`,
        disabled: !canEditSelected,
        onClick: onOpenAddEffect,
      },
      { kind: 'sep' },
      { kind: 'label', label: 'Quick Apply to Selected Layer' },
      ...QUICK_EFFECT_IDS.map((fx) => ({
        kind: 'item' as const,
        label: effectNameLookup(fx.id, fx.fallbackLabel),
        disabled: !canEditSelected,
        onClick: () => onApplyQuickEffect(fx.id),
      })),
    ],
    animation: [
      { kind: 'item', label: 'Jump to Start', shortcut: 'Home', disabled: !hasProject, onClick: onJumpStart },
      { kind: 'item', label: 'Jump to End', shortcut: 'End', disabled: !hasProject, onClick: onJumpEnd },
      { kind: 'item', label: 'Previous Frame', shortcut: 'Left', disabled: !hasProject, onClick: () => onStepFrame(-1) },
      { kind: 'item', label: 'Next Frame', shortcut: 'Right', disabled: !hasProject, onClick: () => onStepFrame(1) },
      { kind: 'sep' },
      { kind: 'item', label: 'Toggle Beat Bookmark', disabled: !hasProject, onClick: onToggleBookmark },
    ],
    view: [
      {
        kind: 'item',
        label: 'Transform Gizmo Overlay',
        checked: showGizmo,
        disabled: !hasProject,
        onClick: onToggleGizmo,
      },
      {
        kind: 'item',
        label: 'Transparency Grid',
        checked: checkerboard,
        disabled: !hasProject,
        onClick: onToggleCheckerboard,
      },
      {
        kind: 'item',
        label: 'Render Telemetry HUD',
        checked: showHud,
        disabled: !hasProject,
        onClick: onToggleHud,
      },
      { kind: 'sep' },
      {
        kind: 'item',
        label: 'Project & Effect Controls Panel',
        checked: showLeftDock,
        onClick: onToggleLeftDock,
      },
      {
        kind: 'item',
        label: 'Properties & Effects Panel',
        checked: showRightDock,
        onClick: onToggleRightDock,
      },
    ],
    window: [
      { kind: 'label', label: 'Workspace' },
      {
        kind: 'item',
        label: 'Standard',
        checked: workspacePreset === 'standard',
        onClick: () => onSelectWorkspacePreset('standard'),
      },
      {
        kind: 'item',
        label: 'Effects',
        checked: workspacePreset === 'effects',
        onClick: () => onSelectWorkspacePreset('effects'),
      },
      {
        kind: 'item',
        label: 'Compact',
        checked: workspacePreset === 'compact',
        onClick: () => onSelectWorkspacePreset('compact'),
      },
      { kind: 'item', label: 'Reset Panel Sizes', onClick: onResetWorkspaceLayout },
      { kind: 'sep' },
      { kind: 'item', label: 'Home Screen', onClick: onOpenHome },
      { kind: 'item', label: 'Project Library & Fonts', onClick: onOpenLibrary },
      { kind: 'item', label: 'Media Relinker', disabled: !hasProject, onClick: onOpenMediaRelink },
    ],
    help: [
      { kind: 'item', label: 'Keyboard Shortcuts & About…', onClick: onOpenHelp },
      {
        kind: 'item',
        label: 'Reset Workspace to Standard',
        onClick: onResetWorkspaceLayout,
      },
      { kind: 'sep' },
      { kind: 'item', label: 'Open Home Screen', onClick: onOpenHome },
    ],
  };

  const menuOrder: ReadonlyArray<{ id: MenuId; label: string }> = [
    { id: 'file', label: 'File' },
    { id: 'edit', label: 'Edit' },
    { id: 'composition', label: 'Composition' },
    { id: 'layer', label: 'Layer' },
    { id: 'effect', label: 'Effect' },
    { id: 'animation', label: 'Animation' },
    { id: 'view', label: 'View' },
    { id: 'window', label: 'Window' },
    { id: 'help', label: 'Help' },
  ];

  const mediaPillClass =
    mediaSummary.total === 0
      ? ''
      : mediaSummary.missing > 0
        ? 'is-warn'
        : mediaSummary.synthetic > 0 && mediaSummary.linked < mediaSummary.total
          ? 'is-cyan'
          : 'is-ok';

  return (
    <>
      {/* Band 1: After Effects Top Menu Bar */}
      <div className="ae-menubar" ref={menuBarRef} role="menubar" aria-label="Application menu">
        <div className="ae-menubar-left">
          <span className="ae-app-badge" title="Overshoot">
            Os
          </span>

          {menuOrder.map((m) => (
            <div key={m.id} className="ae-menu-wrap">
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={openMenu?.id === m.id}
                className={`ae-menu-trigger ${openMenu?.id === m.id ? 'is-open' : ''}`}
                onClick={(e) => {
                  if (openMenu?.id === m.id) {
                    setOpenMenu(null);
                  } else {
                    openMenuFromButton(m.id, e.currentTarget);
                  }
                }}
                onMouseEnter={(e) => {
                  if (openMenu && openMenu.id !== m.id) {
                    openMenuFromButton(m.id, e.currentTarget);
                  }
                }}
              >
                {m.label}
              </button>
            </div>
          ))}
        </div>

        <div className="ae-menubar-right">
          <span className="ae-doc-title" title={project?.scene.title || fileName || 'Overshoot'}>
            {project
              ? `Overshoot — ${project.scene.title || fileName} (${project.scene.width}×${project.scene.height} · ${project.scene.fps}fps)`
              : 'Overshoot — Untitled Project'}
          </span>
          {project && (
            <span className={`ae-autosave-tag ${autoSaveStatus === 'saved' ? 'is-saved' : ''}`}>
              {autoSaveStatus === 'saving'
                ? 'Saving…'
                : autoSaveStatus === 'saved'
                  ? 'Saved'
                  : autoSaveStatus === 'error'
                    ? 'Save error'
                    : ''}
            </span>
          )}
        </div>

        {openMenu && (
          <div
            className="ae-menu-dropdown"
            role="menu"
            style={{ left: openMenu.left, top: openMenu.top }}
          >
            {menus[openMenu.id].map((entry, idx) => {
              if (entry.kind === 'sep') {
                return <div key={`sep-${idx}`} className="ae-menu-sep" role="separator" />;
              }
              if (entry.kind === 'label') {
                return (
                  <div key={`lbl-${idx}`} className="ae-menu-section-label">
                    {entry.label}
                  </div>
                );
              }
              return (
                <button
                  key={`${entry.label}-${idx}`}
                  type="button"
                  role="menuitem"
                  className="ae-menu-item"
                  disabled={entry.disabled}
                  onClick={() => entry.onClick && runAndClose(entry.onClick)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {entry.checked !== undefined && (
                      <span
                        style={{
                          width: 12,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: entry.checked ? 1 : 0,
                        }}
                      >
                        <CheckIcon size={11} />
                      </span>
                    )}
                    <span>{entry.label}</span>
                  </span>
                  {entry.shortcut && (
                    <span className="ae-menu-shortcut wm-mono">{entry.shortcut}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Band 2: After Effects Tools & Workspace Strip */}
      <header className="ae-toolbar" aria-label="Tools and workspaces">
        <div className="ae-toolbar-group">
          <button
            type="button"
            className="ae-tool-btn"
            onClick={onOpenHome}
            title="Home Screen — Recent Projects, Presets & Fonts"
            aria-label="Home Screen"
          >
            <HomeIcon size={15} />
          </button>

          <div className="ae-tool-sep" />

          <button
            type="button"
            className={`ae-tool-btn ${hasProject && showGizmo ? 'is-active' : ''}`}
            disabled={!hasProject}
            onClick={onToggleGizmo}
            title="Selection & Transform Gizmo Tool"
            aria-label="Selection tool"
            aria-pressed={Boolean(hasProject && showGizmo)}
          >
            <CursorSelectIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!hasProject}
            onClick={() => onAddLayer('rect')}
            title="Create Rectangle Shape Layer"
            aria-label="Rectangle tool"
          >
            <ShapeRectIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!hasProject}
            onClick={() => onAddLayer('circle')}
            title="Create Circle Shape Layer"
            aria-label="Ellipse tool"
          >
            <ShapeCircleIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!hasProject}
            onClick={() => onAddLayer('text')}
            title="Create Text Layer"
            aria-label="Type tool"
          >
            <TypeTextIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!hasProject}
            onClick={() => onAddLayer('nullobj')}
            title="Create Null Object Layer"
            aria-label="Null object tool"
          >
            <NullBoxIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!hasProject}
            onClick={() => onAddLayer('camera')}
            title="Create Camera Layer"
            aria-label="Camera tool"
          >
            <CameraIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!hasProject}
            onClick={onTriggerImportMedia}
            title="Import Image, Video, or Audio as Layer"
            aria-label="Import media"
          >
            <MediaImportIcon size={14} />
          </button>

          <div className="ae-tool-sep" />

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <UndoIcon size={14} />
          </button>

          <button
            type="button"
            className="ae-tool-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <RedoIcon size={14} />
          </button>

          <div className="ae-tool-sep" />

          <button
            type="button"
            className="ae-tool-label-btn"
            onClick={onTriggerOpenXml}
            title="Open an Alight Motion XML or .amproj project file"
          >
            <FolderXmlIcon size={13} />
            <span>Open File</span>
          </button>

          <button
            type="button"
            className="ae-tool-label-btn"
            onClick={onOpenFromLink}
            title="Open project from Alight Motion share link, direct URL, or QR code"
          >
            <LinkIcon size={13} />
            <span>Open Link</span>
          </button>

          {hasProject && (
            <button
              type="button"
              className={`wm-pill wm-mono ${mediaPillClass}`}
              onClick={onOpenMediaRelink}
              title="Inspect and relink project media files"
            >
              <LinkIcon size={11} />
              <span>
                {mediaSummary.total === 0
                  ? '0 Media'
                  : `${mediaSummary.resolved}/${mediaSummary.total} Linked`}
              </span>
            </button>
          )}
        </div>

        {/* Right Side: AE Workspace Switcher + Export */}
        <div className="ae-toolbar-group">
          <div className="ae-ws-tabs" role="tablist" aria-label="Workspace layouts">
            {(['standard', 'effects', 'compact'] as const).map((ws) => (
              <button
                key={ws}
                type="button"
                role="tab"
                aria-selected={workspacePreset === ws}
                className={`ae-ws-tab ${workspacePreset === ws ? 'is-active' : ''}`}
                onClick={() => onSelectWorkspacePreset(ws)}
              >
                {ws === 'standard' ? 'Standard' : ws === 'effects' ? 'Effects' : 'Compact'}
              </button>
            ))}
          </div>

          <div className="ae-tool-sep" />

          <button
            type="button"
            className="wm-btn wm-btn-primary"
            disabled={!hasProject}
            onClick={onOpenExport}
            title="Export MP4, WebM, PNG snapshot, or XML"
          >
            <ExportIcon size={13} />
            <span>Export</span>
          </button>
        </div>
      </header>
    </>
  );
}
