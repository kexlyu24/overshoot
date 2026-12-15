import { useMemo, useState, type CSSProperties } from 'react';
import { frameNumberFromTime, type AmLayer, type AmProject } from '@web-motion/am-core';
import type {
  EffectCatalog,
  EffectCatalogEntry,
  LayerRenderState,
  RenderStats,
} from '@web-motion/am-render';
import type { ProjectEditorActions } from '../editorTypes.js';
import {
  ChevronRightIcon,
  LoopIcon,
  PauseIcon,
  PlayIcon,
  SearchIcon,
  SkipEndIcon,
  SkipStartIcon,
  StepBackIcon,
  StepFwdIcon,
  TrashIcon,
  VolumeIcon,
  VolumeMuteIcon,
} from './AeIcons.js';
import {
  DISK_CACHE_BUDGET_OPTIONS_GB,
  RAM_PREVIEW_BUDGET_OPTIONS_MB,
  type RamPreviewResolution,
  type RamPreviewSettings,
  type RamPreviewStatus,
} from '../preview/ramPreview.js';
import { LayerInspector } from './LayerInspector.js';
import { PanelSplitter } from './PanelSplitter.js';

export type RightTopTab = 'preview' | 'info';
export type RightBottomTab = 'properties' | 'presets' | 'layers';

export interface AeRightDockProps {
  project: AmProject | null;
  catalog: EffectCatalog | null;
  layerStates: LayerRenderState[];
  stats: RenderStats | null;
  currentTimeMs: number;
  selectedLayerId: string | null;
  hiddenOverrides: Record<string, boolean>;
  isPlaying: boolean;
  loop: boolean;
  playbackRate: number;
  muted: boolean;
  bottomTab: RightBottomTab;
  includeEffectsInProperties?: boolean;
  topHeight?: number;
  onTopHeightChange?: (height: number) => void;
  onResetTopHeight?: () => void;
  focusedPanel: 'right-top' | 'right-bottom' | null;
  editor: ProjectEditorActions;
  onFocusTop: () => void;
  onFocusBottom: () => void;
  onBottomTabChange: (tab: RightBottomTab) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layer: AmLayer) => void;
  onSeek: (timeMs: number) => void;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  onJumpStart: () => void;
  onJumpEnd: () => void;
  onToggleLoop: () => void;
  onChangePlaybackRate: (rate: number) => void;
  onToggleMute: () => void;
  onApplyEffectEntry: (entry: EffectCatalogEntry) => void;
  ramPreview?: RamPreviewPanelProps;
}

export interface RamPreviewPanelProps {
  status: RamPreviewStatus | null;
  settings: RamPreviewSettings;
  /** null while still checking, false when the browser has no usable OPFS. */
  diskSupported: boolean | null;
  onClear: () => void;
  onClearDisk: () => void;
  onChangeSettings: (patch: Partial<RamPreviewSettings>) => void;
}

function formatBudget(mb: number): string {
  return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
}

const SPEED_OPTIONS = [0.25, 0.5, 1, 1.5, 2] as const;

function formatSmpte(ms: number, fps: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const safeFps = fps > 0 ? fps : 60;
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const frames = Math.min(
    Math.max(0, Math.round(safeFps) - 1),
    Math.floor(((safeMs % 1000) / 1000) * safeFps),
  );
  return `0:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

function formatCategoryLabel(raw: string | undefined): string {
  const cleaned = (raw || 'Other').trim();
  if (!cleaned) return 'Other';
  return cleaned
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getEffectShortId(id: string): string {
  return id.split('.').pop() || id;
}

function formatEffectDisplayName(entry: EffectCatalogEntry): string {
  const raw = (entry.name || '').trim();
  if (raw && raw.toLowerCase() !== 'name') {
    return raw;
  }
  const shortId = getEffectShortId(entry.id);
  return shortId
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d+)$/, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function AeRightDock({
  project,
  catalog,
  layerStates,
  stats,
  currentTimeMs,
  selectedLayerId,
  hiddenOverrides,
  isPlaying,
  loop,
  playbackRate,
  muted,
  bottomTab,
  includeEffectsInProperties = false,
  topHeight = 114,
  onTopHeightChange,
  onResetTopHeight,
  focusedPanel,
  editor,
  onFocusTop,
  onFocusBottom,
  onBottomTabChange,
  onSelectLayer,
  onToggleVisibility,
  onSeek,
  onTogglePlay,
  onStepFrame,
  onJumpStart,
  onJumpEnd,
  onToggleLoop,
  onChangePlaybackRate,
  onToggleMute,
  onApplyEffectEntry,
  ramPreview,
}: AeRightDockProps) {
  const [topTab, setTopTab] = useState<RightTopTab>('preview');
  const [fxQuery, setFxQuery] = useState('');
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});

  const fps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;
  const fphs = project?.scene.fphs && project.scene.fphs > 0 ? project.scene.fphs : fps * 100;
  const frameNum = frameNumberFromTime(currentTimeMs, fphs);

  const selectedLayer = useMemo(
    () => project?.layers.find((l) => l.id === selectedLayerId) ?? null,
    [project, selectedLayerId],
  );
  const canApplyEffect = Boolean(project && selectedLayer && !selectedLayer.locked);

  // Build categorized effect tree matching AE's Effects & Presets panel
  const { categorizedEffects, totalAvailableEffects, duplicateNameSet } = useMemo(() => {
    const entries = (catalog?.effects ?? []).filter((e) => !e.internal);
    const nameCounts = new Map<string, number>();
    for (const entry of entries) {
      const label = formatEffectDisplayName(entry).toLowerCase();
      nameCounts.set(label, (nameCounts.get(label) ?? 0) + 1);
    }
    const duplicates = new Set<string>();
    for (const [label, count] of nameCounts) {
      if (count > 1) duplicates.add(label);
    }

    const q = fxQuery.trim().toLowerCase();
    const groups = new Map<string, EffectCatalogEntry[]>();

    for (const entry of entries) {
      const displayName = formatEffectDisplayName(entry);
      if (q) {
        const hay = `${displayName} ${entry.id} ${entry.category || ''} ${(entry.tags || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const cat = formatCategoryLabel(entry.category);
      const list = groups.get(cat) ?? [];
      list.push(entry);
      groups.set(cat, list);
    }

    const sorted = Array.from(groups.entries())
      .map(([category, items]) => ({
        category,
        items: items.sort((a, b) => {
          const cmp = formatEffectDisplayName(a).localeCompare(formatEffectDisplayName(b));
          return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
        }),
      }))
      .sort((a, b) => a.category.localeCompare(b.category));

    return {
      categorizedEffects: sorted,
      totalAvailableEffects: entries.length,
      duplicateNameSet: duplicates,
    };
  }, [catalog, fxQuery]);

  const totalMatchingEffects = useMemo(
    () => categorizedEffects.reduce((sum, g) => sum + g.items.length, 0),
    [categorizedEffects],
  );

  const isSearchingFx = fxQuery.trim().length > 0;

  return (
    <div
      className="ae-right-column"
      style={{ '--ae-right-top-height': `${topHeight}px` } as CSSProperties}
    >
      {/* Top-Right Panel: Preview & Info (Matches AE Screenshot) */}
      <section
        className={`ae-panel ${focusedPanel === 'right-top' ? 'is-focused' : ''}`}
        aria-label="Preview and Info"
        onPointerDown={onFocusTop}
      >
        <div className="ae-panel-header">
          <div className="ae-panel-tabs" role="tablist" aria-label="Top right dock tabs">
            <button
              type="button"
              role="tab"
              aria-selected={topTab === 'preview'}
              className={`ae-panel-tab ${topTab === 'preview' ? 'is-active' : ''}`}
              onClick={() => setTopTab('preview')}
            >
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={topTab === 'info'}
              className={`ae-panel-tab ${topTab === 'info' ? 'is-active' : ''}`}
              onClick={() => setTopTab('info')}
            >
              Info
            </button>
          </div>
          {project && (
            <span className="wm-mono" style={{ fontSize: 10.5, color: 'var(--accent-bright)', paddingRight: 6 }}>
              {formatSmpte(currentTimeMs, fps)}
            </span>
          )}
        </div>

        {topTab === 'preview' ? (
          <div className="ae-preview-body">
            <div className="ae-preview-transport" role="group" aria-label="Playback transport">
              <button
                type="button"
                className="wm-icon-btn"
                disabled={!project}
                onClick={onJumpStart}
                title="First Frame (Home)"
                aria-label="First Frame"
              >
                <SkipStartIcon size={13} />
              </button>
              <button
                type="button"
                className="wm-icon-btn"
                disabled={!project}
                onClick={() => onStepFrame(-1)}
                title="Previous Frame (Left Arrow)"
                aria-label="Previous Frame"
              >
                <StepBackIcon size={13} />
              </button>
              <button
                type="button"
                className="wm-play-btn"
                disabled={!project}
                onClick={onTogglePlay}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <PauseIcon size={13} /> : <PlayIcon size={13} />}
              </button>
              <button
                type="button"
                className="wm-icon-btn"
                disabled={!project}
                onClick={() => onStepFrame(1)}
                title="Next Frame (Right Arrow)"
                aria-label="Next Frame"
              >
                <StepFwdIcon size={13} />
              </button>
              <button
                type="button"
                className="wm-icon-btn"
                disabled={!project}
                onClick={onJumpEnd}
                title="Last Frame (End)"
                aria-label="Last Frame"
              >
                <SkipEndIcon size={13} />
              </button>
              <button
                type="button"
                className={`wm-icon-btn ${loop ? 'is-active' : ''}`}
                disabled={!project}
                onClick={onToggleLoop}
                title={loop ? 'Loop Playback Enabled' : 'Loop Playback Disabled'}
                aria-label="Toggle Loop"
                aria-pressed={loop}
              >
                <LoopIcon size={13} />
              </button>
              <button
                type="button"
                className={`wm-icon-btn ${muted ? 'is-active' : ''}`}
                disabled={!project}
                onClick={onToggleMute}
                title={muted ? 'Unmute Audio (M)' : 'Mute Audio (M)'}
                aria-label="Toggle Audio Mute"
                aria-pressed={muted}
              >
                {muted ? <VolumeMuteIcon size={13} /> : <VolumeIcon size={13} />}
              </button>
            </div>

            <div className="ae-preview-row">
              <span>Speed</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <select
                  className="wm-speed-select"
                  style={{ height: 22 }}
                  value={playbackRate}
                  disabled={!project}
                  aria-label="Preview playback speed"
                  onChange={(e) => onChangePlaybackRate(Number(e.target.value))}
                >
                  {SPEED_OPTIONS.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}x
                    </option>
                  ))}
                </select>
                <span className="wm-mono" style={{ fontSize: 10.5 }}>
                  F {frameNum} · {fps}fps
                </span>
              </div>
            </div>

            {ramPreview && (() => {
              const { status, settings } = ramPreview;
              const building = status?.building === 'ram';
              const idleBuilding = status?.building === 'idle';
              const cached = status?.cachedFrames ?? 0;
              const onDisk = status?.diskFrames ?? 0;
              const total = status?.totalFrames ?? 0;
              const pct = total > 0 ? Math.min(100, (cached / total) * 100) : 0;
              const diskPct = total > 0 ? Math.min(100, (onDisk / total) * 100) : 0;
              const mb = (bytes: number | undefined) => Math.round((bytes ?? 0) / (1024 * 1024));
              const diskUnsupported = ramPreview.diskSupported === false;
              return (
                <>
                  <div className="ae-preview-row" style={{ flexWrap: 'wrap', rowGap: 4 }}>
                    <button
                      type="button"
                      className={`ae-ram-btn ${settings.cacheBeforePlayback ? '' : 'is-off'}`}
                      aria-pressed={settings.cacheBeforePlayback}
                      onClick={() =>
                        ramPreview.onChangeSettings({ cacheBeforePlayback: !settings.cacheBeforePlayback })
                      }
                      title={
                        settings.cacheBeforePlayback
                          ? 'RAM Preview on: Play caches frames into memory first, then plays them in real time'
                          : 'RAM Preview off: Play renders frames live'
                      }
                    >
                      RAM Preview: {settings.cacheBeforePlayback ? 'On' : 'Off'}
                    </button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <select
                        className="wm-speed-select"
                        style={{ height: 22 }}
                        value={settings.resolution}
                        disabled={!project}
                        aria-label="RAM preview resolution"
                        title="Resolution of cached frames: lower fits more frames in memory"
                        onChange={(e) =>
                          ramPreview.onChangeSettings({ resolution: e.target.value as RamPreviewResolution })
                        }
                      >
                        <option value="full">Full</option>
                        <option value="half">Half</option>
                        <option value="quarter">Quarter</option>
                      </select>
                      <select
                        className="wm-speed-select"
                        style={{ height: 22 }}
                        value={settings.budgetMb}
                        disabled={!project}
                        aria-label="RAM cache memory limit"
                        title="Maximum memory the RAM preview cache may use"
                        onChange={(e) => ramPreview.onChangeSettings({ budgetMb: Number(e.target.value) })}
                      >
                        {RAM_PREVIEW_BUDGET_OPTIONS_MB.map((option) => (
                          <option key={option} value={option}>
                            {formatBudget(option)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="ae-preview-row">
                    <span className="ae-ram-label">RAM</span>
                    <span
                      className={`ae-ram-meter ${building || idleBuilding ? 'is-building' : ''}`}
                      role="progressbar"
                      aria-label="Cached frames"
                      aria-valuemin={0}
                      aria-valuemax={total}
                      aria-valuenow={cached}
                    >
                      <span style={{ width: `${pct}%` }} />
                    </span>
                    <span className="wm-mono" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>
                      {cached}/{total} · {mb(status?.usedBytes)} MB
                    </span>
                    <button
                      type="button"
                      className="wm-icon-btn"
                      disabled={!project || (cached === 0 && !building)}
                      onClick={ramPreview.onClear}
                      title="Purge RAM cache"
                      aria-label="Purge RAM cache"
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                  <div className="ae-preview-row" style={{ flexWrap: 'wrap', rowGap: 4 }}>
                    <label
                      className="ae-ram-check"
                      title={
                        diskUnsupported
                          ? 'This browser cannot store files for the disk cache'
                          : 'Keep compressed frames on disk so they survive reloads'
                      }
                    >
                      <input
                        type="checkbox"
                        checked={settings.diskEnabled && !diskUnsupported}
                        disabled={diskUnsupported}
                        onChange={(e) => ramPreview.onChangeSettings({ diskEnabled: e.target.checked })}
                      />
                      Disk
                    </label>
                    <span className="ae-ram-meter is-disk" aria-label="Frames on disk" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={onDisk}>
                      <span style={{ width: `${diskPct}%` }} />
                    </span>
                    <span className="wm-mono" style={{ fontSize: 10.5, whiteSpace: 'nowrap' }}>
                      {diskUnsupported ? 'n/a' : `${onDisk} · ${mb(status?.diskUsedBytes)} MB`}
                    </span>
                    <select
                      className="wm-speed-select"
                      style={{ height: 22 }}
                      value={settings.diskBudgetGb}
                      disabled={!settings.diskEnabled || diskUnsupported}
                      aria-label="Disk cache limit"
                      title="Maximum disk space the preview cache may use"
                      onChange={(e) => ramPreview.onChangeSettings({ diskBudgetGb: Number(e.target.value) })}
                    >
                      {DISK_CACHE_BUDGET_OPTIONS_GB.map((gb) => (
                        <option key={gb} value={gb}>
                          {gb} GB
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="wm-icon-btn"
                      disabled={diskUnsupported || (status?.diskUsedBytes ?? 0) === 0}
                      onClick={ramPreview.onClearDisk}
                      title="Purge disk cache (all compositions)"
                      aria-label="Purge disk cache"
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                  <div className="ae-preview-row">
                    <label className="ae-ram-check" title="Cache frames in the background when the editor is idle">
                      <input
                        type="checkbox"
                        checked={settings.idleCache}
                        onChange={(e) => ramPreview.onChangeSettings({ idleCache: e.target.checked })}
                      />
                      Cache when idle
                    </label>
                    {building && <span className="ae-ram-idle">Caching for playback… (Esc cancels)</span>}
                    {idleBuilding && <span className="ae-ram-idle">Caching…</span>}
                  </div>
                </>
              );
            })()}
          </div>
        ) : (
          <div className="ae-info-grid wm-mono">
            <div className="ae-info-cell">
              <span className="ae-info-label">Frame</span>
              <span className="ae-info-value is-blue">{project ? frameNum : '—'}</span>
            </div>
            <div className="ae-info-cell">
              <span className="ae-info-label">Render</span>
              <span className="ae-info-value">
                {stats ? `${stats.renderMs.toFixed(1)} ms` : '—'}
              </span>
            </div>
            <div className="ae-info-cell">
              <span className="ae-info-label">Layers</span>
              <span className="ae-info-value">
                {project ? `${stats?.activeLayers ?? 0}/${project.layers.length}` : '—'}
              </span>
            </div>
            <div className="ae-info-cell">
              <span className="ae-info-label">Draws</span>
              <span className="ae-info-value">{stats ? stats.drawCalls : '—'}</span>
            </div>
            <div className="ae-info-cell">
              <span className="ae-info-label">FX</span>
              <span className="ae-info-value">{stats ? stats.effectsExecuted : '—'}</span>
            </div>
            <div className="ae-info-cell">
              <span className="ae-info-label">Comp</span>
              <span className="ae-info-value">
                {project ? `${project.scene.width}×${project.scene.height}` : '—'}
              </span>
            </div>
          </div>
        )}
      </section>

      <PanelSplitter
        orientation="horizontal"
        label="Resize Preview and Properties split"
        value={topHeight}
        min={76}
        max={340}
        direction={1}
        onChange={(next) => onTopHeightChange?.(next)}
        onReset={() => onResetTopHeight?.()}
      />

      {/* Bottom-Right Panel: Properties | Effects & Presets | Layers */}
      <section
        className={`ae-panel ${focusedPanel === 'right-bottom' ? 'is-focused' : ''}`}
        aria-label="Properties, Effects and Presets, and Layers"
        onPointerDown={onFocusBottom}
      >
        <div className="ae-panel-header">
          <div className="ae-panel-tabs" role="tablist" aria-label="Bottom right dock tabs">
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === 'properties'}
              className={`ae-panel-tab ${bottomTab === 'properties' ? 'is-active' : ''}`}
              onClick={() => onBottomTabChange('properties')}
            >
              Properties
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === 'presets'}
              className={`ae-panel-tab ${bottomTab === 'presets' ? 'is-active' : ''}`}
              onClick={() => onBottomTabChange('presets')}
            >
              Effects &amp; Presets
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === 'layers'}
              className={`ae-panel-tab ${bottomTab === 'layers' ? 'is-active' : ''}`}
              onClick={() => onBottomTabChange('layers')}
            >
              <span>Layers</span>
              {project && (
                <span className="ae-panel-tab-count wm-mono">{project.layers.length}</span>
              )}
            </button>
          </div>
        </div>

        <div className="ae-panel-body">
          {bottomTab === 'presets' ? (
            <>
              <div className="ae-bin-search">
                <div className="ae-search-box">
                  <span className="ae-search-box-icon">
                    <SearchIcon size={12} />
                  </span>
                  <input
                    type="search"
                    placeholder={`Search ${totalAvailableEffects} effects…`}
                    aria-label="Search effects and presets"
                    value={fxQuery}
                    onChange={(e) => setFxQuery(e.target.value)}
                  />
                </div>
              </div>

              <div className="ae-fx-hint-bar">
                <span>
                  {canApplyEffect
                    ? `Target: ${selectedLayer?.label || `#${selectedLayer?.id}`}`
                    : project
                      ? 'Select an unlocked layer to apply'
                      : 'Open a composition to apply effects'}
                </span>
                <span className="wm-mono">{totalMatchingEffects} FX</span>
              </div>

              <div className="ae-fx-tree-wrap">
                {categorizedEffects.length === 0 ? (
                  <div className="wm-panel-empty">No effects match “{fxQuery}”.</div>
                ) : (
                  categorizedEffects.map((group) => {
                    const isOpen = isSearchingFx || Boolean(openCategories[group.category]);
                    return (
                      <div key={group.category}>
                        <button
                          type="button"
                          className="ae-fx-cat-row"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setOpenCategories((prev) => ({
                              ...prev,
                              [group.category]: !prev[group.category],
                            }))
                          }
                        >
                          <span className="ae-fx-cat-left">
                            <span className={`ae-fx-cat-chev ${isOpen ? 'is-open' : ''}`}>
                              <ChevronRightIcon size={11} />
                            </span>
                            <span>{group.category}</span>
                          </span>
                          <span className="ae-fx-cat-count wm-mono">{group.items.length}</span>
                        </button>

                        {isOpen &&
                          group.items.map((fx) => {
                            const displayName = formatEffectDisplayName(fx);
                            const shortId = getEffectShortId(fx.id);
                            const showVariantId = duplicateNameSet.has(displayName.toLowerCase());
                            return (
                              <button
                                key={fx.id}
                                type="button"
                                className="ae-fx-item-row"
                                disabled={!canApplyEffect}
                                title={
                                  canApplyEffect
                                    ? `Click to apply ${displayName} (${shortId}) to ${selectedLayer?.label || `#${selectedLayer?.id}`}`
                                    : 'Select an unlocked layer first'
                                }
                                onClick={() => onApplyEffectEntry(fx)}
                              >
                                <span
                                  className="ae-bin-name"
                                  style={{ display: 'inline-flex', alignItems: 'baseline', gap: 6, minWidth: 0 }}
                                >
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {displayName}
                                  </span>
                                  {showVariantId && (
                                    <span
                                      className="wm-mono"
                                      style={{ fontSize: 9.5, color: 'var(--text-muted)', flexShrink: 0 }}
                                    >
                                      {shortId}
                                    </span>
                                  )}
                                </span>
                                <span className="ae-fx-item-apply">+ Apply</span>
                              </button>
                            );
                          })}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <LayerInspector
              project={project}
              catalog={catalog}
              layerStates={layerStates}
              currentTimeMs={currentTimeMs}
              selectedLayerId={selectedLayerId}
              hiddenOverrides={hiddenOverrides}
              editor={editor}
              panelMode={bottomTab === 'layers' ? 'layers' : 'properties'}
              includeEffectsInProperties={includeEffectsInProperties}
              onSelectLayer={onSelectLayer}
              onToggleVisibility={onToggleVisibility}
              onSeek={onSeek}
            />
          )}
        </div>
      </section>
    </div>
  );
}
