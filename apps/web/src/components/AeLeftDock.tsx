import { useMemo, useState } from 'react';
import type { AmLayer, AmProject } from '@web-motion/am-core';
import type { EffectCatalog, LayerRenderState, MediaAssetEntry } from '@web-motion/am-render';
import type { ProjectEditorActions } from '../editorTypes.js';
import {
  AudioWaveIcon,
  CompIcon,
  FilmIcon,
  FolderXmlIcon,
  LinkIcon,
  MediaImportIcon,
  PlusIcon,
  SearchIcon,
} from './AeIcons.js';
import { LayerInspector } from './LayerInspector.js';
import { GraphEditorPanel } from './GraphEditorPanel.js';
import type { KeyRef } from '../timelineKeyframes.js';
import { ASSET_DRAG_TYPE } from '../import/dropFiles.js';

export type LeftDockTab = 'project' | 'effects' | 'graph';

export interface AeLeftDockProps {
  rootProject: AmProject | null;
  activeProject: AmProject | null;
  fileName: string;
  catalog: EffectCatalog | null;
  mediaAssets: MediaAssetEntry[];
  layerStates: LayerRenderState[];
  currentTimeMs: number;
  selectedLayerId: string | null;
  hiddenOverrides: Record<string, boolean>;
  activeTab: LeftDockTab;
  /** Keyframes selected in the timeline; the Graph tab edits their curve. */
  graphKeys: KeyRef[];
  focused: boolean;
  editor: ProjectEditorActions;
  onFocusPanel: () => void;
  onTabChange: (tab: LeftDockTab) => void;
  onSelectLayer: (layerId: string) => void;
  onToggleVisibility: (layer: AmLayer) => void;
  onSeek: (timeMs: number) => void;
  onOpenMediaRelink: () => void;
  onOpenSceneSettings: () => void;
  onTriggerImportMedia: () => void;
  onTriggerImportProjectFile: () => void;
  onImportProjectFromLink: () => void;
  onAddAssetToTimeline: (asset: MediaAssetEntry) => void;
  onCreateBlankProject: () => void;
  onOpenLibrary: () => void;
}

function getAssetBasename(uri: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  const clean = uri.split('?')[0] ?? uri;
  const parts = clean.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || uri;
}

export function AeLeftDock({
  rootProject,
  activeProject,
  fileName,
  catalog,
  mediaAssets,
  layerStates,
  currentTimeMs,
  selectedLayerId,
  hiddenOverrides,
  activeTab,
  graphKeys,
  focused,
  editor,
  onFocusPanel,
  onTabChange,
  onSelectLayer,
  onToggleVisibility,
  onSeek,
  onOpenMediaRelink,
  onOpenSceneSettings,
  onTriggerImportMedia,
  onTriggerImportProjectFile,
  onImportProjectFromLink,
  onAddAssetToTimeline,
  onCreateBlankProject,
  onOpenLibrary,
}: AeLeftDockProps) {
  const [search, setSearch] = useState('');

  const selectedLayer = useMemo(
    () => activeProject?.layers.find((l) => l.id === selectedLayerId) ?? null,
    [activeProject, selectedLayerId],
  );

  const nestedComps = useMemo(() => {
    if (!activeProject) return [];
    return activeProject.layers.filter((l) => l.tag === 'embedScene' && l.nestedScene);
  }, [activeProject]);

  const filteredMedia = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return mediaAssets;
    return mediaAssets.filter((m) => {
      const name = getAssetBasename(m.uri, m.fileName).toLowerCase();
      return name.includes(q) || m.uri.toLowerCase().includes(q) || m.kind.includes(q);
    });
  }, [mediaAssets, search]);

  const filteredComps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return nestedComps;
    return nestedComps.filter((c) => (c.label || c.id).toLowerCase().includes(q));
  }, [nestedComps, search]);

  const effectCount = selectedLayer?.effects.length ?? 0;

  return (
    <section
      className={`ae-panel ae-left-dock-slot ${focused ? 'is-focused' : ''}`}
      aria-label="Project and Effect Controls"
      onPointerDown={onFocusPanel}
    >
      <div className="ae-panel-header">
        <div className="ae-panel-tabs" role="tablist" aria-label="Left dock tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'project'}
            className={`ae-panel-tab ${activeTab === 'project' ? 'is-active' : ''}`}
            style={{ flexShrink: 0 }}
            onClick={() => onTabChange('project')}
          >
            <span className="ae-panel-tab-label">Project</span>
            {mediaAssets.length > 0 && (
              <span className="ae-panel-tab-count wm-mono">{mediaAssets.length}</span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'effects'}
            className={`ae-panel-tab ${activeTab === 'effects' ? 'is-active' : ''}`}
            style={{ flex: '1 1 auto' }}
            title={
              selectedLayer
                ? `Effect Controls · ${selectedLayer.label || `#${selectedLayer.id}`}`
                : 'Effect Controls'
            }
            onClick={() => onTabChange('effects')}
          >
            <span className="ae-panel-tab-label">
              Effect Controls{selectedLayer ? ` · ${selectedLayer.label || `#${selectedLayer.id}`}` : ''}
            </span>
            {effectCount > 0 && (
              <span className="ae-panel-tab-count wm-mono" style={{ flexShrink: 0 }}>
                {effectCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'graph'}
            className={`ae-panel-tab ${activeTab === 'graph' ? 'is-active' : ''}`}
            style={{ flexShrink: 0 }}
            title="Graph Editor: animation curves of the selected layer (Shift+F3)"
            onClick={() => onTabChange('graph')}
          >
            <span className="ae-panel-tab-label">Graph</span>
          </button>
        </div>
      </div>

      <div className="ae-panel-body">
        {activeTab === 'project' ? (
          <>
            <div className="ae-bin-search">
              <div className="ae-search-box">
                <span className="ae-search-box-icon">
                  <SearchIcon size={12} />
                </span>
                <input
                  type="search"
                  placeholder="Search project assets…"
                  aria-label="Search project assets"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>

            <div className="ae-bin-cols">
              <span>Name</span>
              <span style={{ textAlign: 'right' }}>Status</span>
            </div>

            <div className="ae-bin-list">
              {!rootProject ? (
                <div className="wm-panel-empty">
                  No project open. Create a new composition or import an Alight Motion{' '}
                  <span className="wm-mono">.xml</span> file.
                </div>
              ) : (
                <>
                  {/* Root Composition Row */}
                  <button
                    type="button"
                    className={`ae-bin-row ${editor.sceneBreadcrumbs && editor.sceneBreadcrumbs.length <= 1 ? 'is-active' : ''}`}
                    onClick={() => {
                      if (editor.sceneBreadcrumbs && editor.sceneBreadcrumbs.length > 1) {
                        editor.exitEmbedSceneToDepth?.(0);
                      } else {
                        onOpenSceneSettings();
                      }
                    }}
                    title="Root composition — click to edit settings or return from nested group"
                  >
                    <span className="ae-bin-icon is-comp">
                      <CompIcon size={13} />
                    </span>
                    <span className="ae-bin-name">
                      {rootProject.scene.title || fileName || 'Comp 1'}
                    </span>
                    <span className="ae-bin-status wm-mono">
                      {rootProject.scene.width}×{rootProject.scene.height}
                    </span>
                  </button>

                  {/* Nested Precomps (<embedScene>) */}
                  {filteredComps.map((compLayer) => (
                    <button
                      key={`comp-${compLayer.id}`}
                      type="button"
                      className={`ae-bin-row ${selectedLayerId === compLayer.id ? 'is-active' : ''}`}
                      onClick={() => onSelectLayer(compLayer.id)}
                      onDoubleClick={() => editor.enterEmbedScene?.(compLayer.id)}
                      title="Double-click to open nested EmbedScene group"
                    >
                      <span className="ae-bin-icon is-comp">
                        <CompIcon size={13} />
                      </span>
                      <span className="ae-bin-name">
                        {compLayer.label || `Group #${compLayer.id}`}
                      </span>
                      <span className="ae-bin-status wm-mono">
                        {compLayer.nestedScene?.layers.length ?? 0}L
                      </span>
                    </button>
                  ))}

                  {/* Project Media Assets */}
                  {filteredMedia.map((asset) => {
                    const name = getAssetBasename(asset.uri, asset.fileName);
                    const iconClass =
                      asset.kind === 'audio'
                        ? 'is-audio'
                        : asset.kind === 'video'
                          ? 'is-video'
                          : 'is-image';
                    const statusClass =
                      asset.status === 'linked'
                        ? 'is-linked'
                        : asset.status === 'synthetic'
                          ? 'is-synthetic'
                          : 'is-missing';
                    const statusText =
                      asset.status === 'linked'
                        ? 'Linked'
                        : asset.status === 'synthetic'
                          ? 'Synth'
                          : 'Missing';

                    return (
                      <div
                        key={asset.uri}
                        className="ae-bin-row-wrap"
                        draggable={asset.status !== 'missing'}
                        onDragStart={(e) => {
                          e.dataTransfer.setData(ASSET_DRAG_TYPE, asset.uri);
                          e.dataTransfer.effectAllowed = 'copy';
                        }}
                      >
                        <button
                          type="button"
                          className="ae-bin-row"
                          onClick={onOpenMediaRelink}
                          title={
                            asset.status === 'missing'
                              ? `${name} (${asset.uri}) — click to open Media Relinker`
                              : `${name} — drag onto the timeline or composition to add a layer · click to open Media Relinker`
                          }
                        >
                          <span className={`ae-bin-icon ${iconClass}`}>
                            {asset.kind === 'audio' ? (
                              <AudioWaveIcon size={13} />
                            ) : asset.kind === 'video' ? (
                              <FilmIcon size={13} />
                            ) : (
                              <MediaImportIcon size={13} />
                            )}
                          </span>
                          <span className="ae-bin-name">{name}</span>
                          <span className={`ae-bin-status ${statusClass}`}>{statusText}</span>
                        </button>
                        {asset.status !== 'missing' && (
                          <button
                            type="button"
                            className="ae-bin-add-btn"
                            title={`Add "${name}" to active composition timeline`}
                            aria-label={`Add ${name} to timeline`}
                            onClick={() => onAddAssetToTimeline(asset)}
                          >
                            <PlusIcon size={11} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>

            {/* Bottom Project Footer (Matches AE's Project panel bottom strip) */}
            <div className="ae-bin-footer">
              <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                <button
                  type="button"
                  className="ae-tool-btn"
                  style={{ width: 22, height: 20 }}
                  onClick={onCreateBlankProject}
                  title="New Composition"
                  aria-label="New Composition"
                >
                  <PlusIcon size={12} />
                </button>
                <button
                  type="button"
                  className="ae-tool-btn"
                  style={{ width: 22, height: 20 }}
                  disabled={!rootProject}
                  onClick={onTriggerImportMedia}
                  title="Import Image / Video / Audio into Composition"
                  aria-label="Import media"
                >
                  <MediaImportIcon size={12} />
                </button>
                <button
                  type="button"
                  className="ae-tool-btn"
                  style={{ width: 22, height: 20 }}
                  disabled={!rootProject}
                  onClick={onTriggerImportProjectFile}
                  title="Import Project File (.xml / .amproj) into Workspace"
                  aria-label="Import project file into workspace"
                >
                  <CompIcon size={12} />
                </button>
                <button
                  type="button"
                  className="ae-tool-btn"
                  style={{ width: 22, height: 20 }}
                  disabled={!rootProject}
                  onClick={onImportProjectFromLink}
                  title="Import Project from Link / QR into Workspace"
                  aria-label="Import project from link into workspace"
                >
                  <LinkIcon size={12} />
                </button>
                <button
                  type="button"
                  className="ae-tool-btn"
                  style={{ width: 22, height: 20 }}
                  onClick={onOpenLibrary}
                  title="Project Library & Fonts (Open or Import Saved Comp)"
                  aria-label="Project Library"
                >
                  <FolderXmlIcon size={12} />
                </button>
              </div>
              <span className="ae-bin-footer-meta wm-mono">
                {rootProject ? `${rootProject.scene.fps} fps · 8 bpc` : '8 bpc'}
              </span>
            </div>
          </>
        ) : activeTab === 'graph' ? (
          <GraphEditorPanel
            project={activeProject}
            selection={graphKeys}
            editor={editor}
          />
        ) : (
          <LayerInspector
            project={activeProject}
            catalog={catalog}
            layerStates={layerStates}
            currentTimeMs={currentTimeMs}
            selectedLayerId={selectedLayerId}
            hiddenOverrides={hiddenOverrides}
            editor={editor}
            panelMode="effects"
            onSelectLayer={onSelectLayer}
            onToggleVisibility={onToggleVisibility}
            onSeek={onSeek}
          />
        )}
      </div>
    </section>
  );
}
