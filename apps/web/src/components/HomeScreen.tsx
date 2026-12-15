import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import type { AmProject } from '@web-motion/am-core';
import type { SavedFontRecord, SavedProjectRecord } from '../storage/projectLibraryDb.js';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  CompFromFootageIcon,
  CompIcon,
  DuplicateIcon,
  FolderXmlIcon,
  FontIcon,
  GridIcon,
  HomeIcon,
  LinkIcon,
  ListIcon,
  PlusIcon,
  SearchIcon,
  SlidersIcon,
  TrashIcon,
} from './AeIcons.js';

export interface NewCompPresetOptions {
  title?: string;
  width: number;
  height: number;
  fps: number;
  totalTime: number;
  bgcolor?: string;
}

export interface HomeScreenProps {
  activeProject: AmProject | null;
  activeProjectName: string;
  activeLibraryId: string | null;
  savedProjects: SavedProjectRecord[];
  savedFonts: SavedFontRecord[];
  hasLocalSample: boolean;
  sampleName?: string;
  loadingSample: boolean;
  autoSaveStatus: 'idle' | 'saving' | 'saved' | 'error';
  effectCount: number;
  onCreateProject: (opts: NewCompPresetOptions) => void;
  onOpenXmlFile: (file: File) => void;
  onOpenFromLink: () => void;
  onLoadLocalSample: () => void;
  onOpenSavedProject: (record: SavedProjectRecord) => void | Promise<void>;
  onDuplicateSavedProject: (record: SavedProjectRecord) => void | Promise<void>;
  onDeleteSavedProject: (id: string) => void | Promise<void>;
  onUploadFonts: (files: File[]) => void | Promise<void>;
  onDeleteFont: (id: string) => void | Promise<void>;
  onReturnToEditor: () => void;
}

type HomeTab = 'home' | 'custom-comp' | 'fonts';
type RecentViewMode = 'list' | 'grid';
type RecentSortKey = 'title' | 'resolution' | 'layers' | 'updatedAt';
type SortDirection = 'asc' | 'desc';

const QUICK_COMP_PRESETS: ReadonlyArray<{
  id: string;
  title: string;
  subtitle: string;
  width: number;
  height: number;
  fps: number;
  totalTime: number;
  boxW: number;
  boxH: number;
}> = [
  {
    id: 'portrait-1080',
    title: 'Portrait 9:16',
    subtitle: '1080×1920 · 60 fps · 5s',
    width: 1080,
    height: 1920,
    fps: 60,
    totalTime: 5000,
    boxW: 13,
    boxH: 22,
  },
  {
    id: 'landscape-1080',
    title: 'HDTV 16:9',
    subtitle: '1920×1080 · 60 fps · 10s',
    width: 1920,
    height: 1080,
    fps: 60,
    totalTime: 10000,
    boxW: 22,
    boxH: 13,
  },
  {
    id: 'square-1080',
    title: 'Square 1:1',
    subtitle: '1080×1080 · 60 fps · 5s',
    width: 1080,
    height: 1080,
    fps: 60,
    totalTime: 5000,
    boxW: 18,
    boxH: 18,
  },
  {
    id: 'portrait-4k',
    title: 'UHD 4K Vertical',
    subtitle: '2160×3840 · 60 fps · 5s',
    width: 2160,
    height: 3840,
    fps: 60,
    totalTime: 5000,
    boxW: 14,
    boxH: 24,
  },
];

function formatRelativeDate(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDurationShort(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  return sec >= 60
    ? `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`
    : `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
}

export function HomeScreen({
  activeProject,
  activeProjectName,
  activeLibraryId,
  savedProjects,
  savedFonts,
  hasLocalSample,
  sampleName,
  loadingSample,
  autoSaveStatus,
  effectCount,
  onCreateProject,
  onOpenXmlFile,
  onOpenFromLink,
  onLoadLocalSample,
  onOpenSavedProject,
  onDuplicateSavedProject,
  onDeleteSavedProject,
  onUploadFonts,
  onDeleteFont,
  onReturnToEditor,
}: HomeScreenProps) {
  const [activeTab, setActiveTab] = useState<HomeTab>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<RecentViewMode>('list');
  const [sortKey, setSortKey] = useState<RecentSortKey>('updatedAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDraggingXml, setIsDraggingXml] = useState(false);

  // Custom New Composition form state
  const [compTitle, setCompTitle] = useState('Comp 1');
  const [compWidth, setCompWidth] = useState(1080);
  const [compHeight, setCompHeight] = useState(1920);
  const [compFps, setCompFps] = useState(60);
  const [compDurationSec, setCompDurationSec] = useState(5);
  const [compBgHex, setCompBgHex] = useState('#000000');

  const xmlInputRef = useRef<HTMLInputElement | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

  const toggleSort = (key: RecentSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'title' ? 'asc' : 'desc');
    }
  };

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? savedProjects.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.fileName.toLowerCase().includes(q) ||
            `${p.width}x${p.height}`.includes(q),
        )
      : savedProjects.slice();

    const dir = sortDir === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      switch (sortKey) {
        case 'title':
          return a.title.localeCompare(b.title) * dir;
        case 'resolution':
          return (a.width * a.height - b.width * b.height) * dir;
        case 'layers':
          return (a.layerCount - b.layerCount) * dir;
        default:
          return (a.updatedAt - b.updatedAt) * dir;
      }
    });
    return list;
  }, [savedProjects, searchQuery, sortKey, sortDir]);

  const handleXmlInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) onOpenXmlFile(file);
  };

  const handleFontInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) void onUploadFonts(files);
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingXml(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingXml(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingXml(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    const projectFile = files.find((f) => /\.(xml|amproj|absproj|zip)$/i.test(f.name));
    if (projectFile) {
      onOpenXmlFile(projectFile);
      return;
    }
    const fontFiles = files.filter((f) => /\.(ttf|otf|woff2?|ttc)$/i.test(f.name));
    if (fontFiles.length > 0) {
      void onUploadFonts(fontFiles);
      setActiveTab('fonts');
    }
  };

  const handleCustomCompSubmit = (e: FormEvent) => {
    e.preventDefault();
    const safeW = Math.max(64, Math.min(4096, Math.round(Number(compWidth) || 1080)));
    const safeH = Math.max(64, Math.min(4096, Math.round(Number(compHeight) || 1920)));
    const safeFps = Math.max(1, Math.min(120, Math.round(Number(compFps) || 60)));
    const safeDurMs = Math.max(500, Math.min(600_000, Math.round((Number(compDurationSec) || 5) * 1000)));
    const hexBody = compBgHex.replace('#', '').padEnd(6, '0').slice(0, 6);
    onCreateProject({
      title: compTitle.trim() || 'Comp 1',
      width: safeW,
      height: safeH,
      fps: safeFps,
      totalTime: safeDurMs,
      bgcolor: `#ff${hexBody}`,
    });
  };

  return (
    <div
      className="ae-home"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={xmlInputRef}
        type="file"
        accept=".xml,.amproj,.absproj,.zip,text/xml,application/xml,application/zip,application/octet-stream"
        className="wm-hidden-input"
        onChange={handleXmlInputChange}
      />
      <input
        ref={fontInputRef}
        type="file"
        multiple
        accept=".ttf,.otf,.woff,.woff2"
        className="wm-hidden-input"
        onChange={handleFontInputChange}
      />

      {/* Left Sidebar Rail (After Effects Home Screen Layout) */}
      <aside className="ae-home-rail" aria-label="Overshoot Home navigation">
        <div>
          <div className="ae-home-brand">
            <div className="ae-home-mark">Os</div>
            <div className="ae-home-brand-text">
              <span className="ae-home-brand-name">Overshoot</span>
              <span className="ae-home-brand-sub">WebGL 2 · {effectCount} FX</span>
            </div>
          </div>

          <div className="ae-home-cta-stack">
            <button
              type="button"
              className="ae-home-primary-btn"
              onClick={() =>
                onCreateProject({
                  title: 'Comp 1',
                  width: 1080,
                  height: 1920,
                  fps: 60,
                  totalTime: 5000,
                })
              }
            >
              <PlusIcon size={14} />
              New Composition
            </button>
            <button
              type="button"
              className="ae-home-secondary-btn"
              onClick={() => xmlInputRef.current?.click()}
            >
              <FolderXmlIcon size={14} />
              Open Project (.xml / .amproj)…
            </button>
            <button
              type="button"
              className="ae-home-secondary-btn"
              onClick={onOpenFromLink}
            >
              <LinkIcon size={14} />
              Open from Link / QR…
            </button>
          </div>

          <nav className="ae-home-nav" aria-label="Home sections">
            <button
              type="button"
              className={`ae-home-nav-btn ${activeTab === 'home' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('home')}
            >
              <span className="ae-home-nav-left">
                <HomeIcon size={14} />
                <span>Home</span>
              </span>
              {savedProjects.length > 0 && (
                <span className="ae-home-nav-count wm-mono">{savedProjects.length}</span>
              )}
            </button>

            <button
              type="button"
              className={`ae-home-nav-btn ${activeTab === 'custom-comp' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('custom-comp')}
            >
              <span className="ae-home-nav-left">
                <SlidersIcon size={14} />
                <span>Composition Setup</span>
              </span>
            </button>

            <button
              type="button"
              className={`ae-home-nav-btn ${activeTab === 'fonts' ? 'is-active' : ''}`}
              onClick={() => setActiveTab('fonts')}
            >
              <span className="ae-home-nav-left">
                <FontIcon size={14} />
                <span>Custom Fonts</span>
              </span>
              {savedFonts.length > 0 && (
                <span className="ae-home-nav-count wm-mono">{savedFonts.length}</span>
              )}
            </button>
          </nav>

          {activeProject && (
            <div className="ae-home-return-box">
              <button
                type="button"
                className="ae-home-return-btn"
                onClick={onReturnToEditor}
              >
                <span className="ae-home-return-top">
                  <ArrowLeftIcon size={13} />
                  Return to Workspace
                </span>
                <span className="ae-home-return-meta wm-mono" title={activeProjectName}>
                  {activeProjectName} · {activeProject.scene.width}×{activeProject.scene.height}
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="ae-home-rail-foot">
          <span>
            Storage: IndexedDB ({savedProjects.length} project{savedProjects.length === 1 ? '' : 's'})
          </span>
          <span>
            {autoSaveStatus === 'saved'
              ? 'Auto-save active locally'
              : 'All processing runs locally in browser'}
          </span>
        </div>
      </aside>

      {/* Main Content Stage */}
      <main className="ae-home-main">
        {activeTab === 'home' && (
          <>
            <header className="ae-home-header">
              <div>
                <h1>Welcome to Overshoot</h1>
                <p>
                  Open an Alight Motion <span className="wm-mono">.xml</span> /{' '}
                  <span className="wm-mono">.amproj</span> project or share link, resume a recent
                  composition, or start fresh with WebGL 2 effects.
                </p>
              </div>

              <div className="ae-home-header-actions">
                {hasLocalSample && (
                  <button
                    type="button"
                    className="wm-btn wm-btn-accent-outline"
                    disabled={loadingSample}
                    onClick={onLoadLocalSample}
                  >
                    <CompFromFootageIcon size={14} />
                    {loadingSample ? 'Loading Sample…' : `Open ${sampleName ?? 'Local Sample'}`}
                  </button>
                )}
                <button
                  type="button"
                  className="wm-btn"
                  onClick={onReturnToEditor}
                  title="Enter the After Effects workspace directly"
                >
                  <CompIcon size={14} />
                  {activeProject ? 'Go to Composition' : 'Open Empty Workspace'}
                </button>
              </div>
            </header>

            {/* Quick Start Composition Presets */}
            <section className="ae-home-section" aria-label="Quick start presets">
              <div className="ae-home-section-head">
                <h2>New Composition Presets</h2>
                <button
                  type="button"
                  className="wm-btn wm-btn-sm wm-btn-ghost"
                  onClick={() => setActiveTab('custom-comp')}
                >
                  Custom Dimensions…
                </button>
              </div>

              <div className="ae-preset-strip">
                {QUICK_COMP_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="ae-preset-btn"
                    onClick={() =>
                      onCreateProject({
                        title: preset.title,
                        width: preset.width,
                        height: preset.height,
                        fps: preset.fps,
                        totalTime: preset.totalTime,
                      })
                    }
                  >
                    <span className="ae-preset-frame-wrap" aria-hidden="true">
                      <span
                        className="ae-preset-frame"
                        style={{ width: preset.boxW, height: preset.boxH }}
                      />
                    </span>
                    <span className="ae-preset-info">
                      <span className="ae-preset-title">{preset.title}</span>
                      <span className="ae-preset-meta wm-mono">{preset.subtitle}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {/* Recent Projects Table / Grid */}
            <section className="ae-home-section" aria-label="Recent projects">
              <div className="ae-home-section-head">
                <h2>Recent Projects</h2>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div className="ae-search-box" style={{ width: 220 }}>
                    <span className="ae-search-box-icon">
                      <SearchIcon size={12} />
                    </span>
                    <input
                      type="search"
                      placeholder="Filter recent projects…"
                      aria-label="Filter recent projects"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>

                  <div className="wm-segmented" role="group" aria-label="Recent view layout">
                    <button
                      type="button"
                      className={viewMode === 'list' ? 'is-active' : ''}
                      onClick={() => setViewMode('list')}
                      title="List view"
                      aria-label="List view"
                    >
                      <ListIcon size={12} />
                    </button>
                    <button
                      type="button"
                      className={viewMode === 'grid' ? 'is-active' : ''}
                      onClick={() => setViewMode('grid')}
                      title="Thumbnail view"
                      aria-label="Thumbnail view"
                    >
                      <GridIcon size={12} />
                    </button>
                  </div>
                </div>
              </div>

              {savedProjects.length === 0 ? (
                <div className="ae-home-empty">
                  <CompIcon size={26} />
                  <h3>No recent projects saved yet</h3>
                  <p>
                    Drag and drop an Alight Motion <span className="wm-mono">.xml</span> or{' '}
                    <span className="wm-mono">.amproj</span> package anywhere on this window, open a
                    share link, or pick a composition preset above to get started.
                  </p>
                </div>
              ) : filteredProjects.length === 0 ? (
                <div className="ae-home-empty">
                  <h3>No projects match “{searchQuery}”</h3>
                  <button
                    type="button"
                    className="wm-btn wm-btn-sm"
                    onClick={() => setSearchQuery('')}
                  >
                    Clear filter
                  </button>
                </div>
              ) : viewMode === 'list' ? (
                <div className="ae-recent-table" role="table" aria-label="Recent projects list">
                  <div className="ae-recent-thead" role="row">
                    <span role="columnheader">
                      <button
                        type="button"
                        className={`ae-sort-btn ${sortKey === 'title' ? 'is-active' : ''}`}
                        onClick={() => toggleSort('title')}
                      >
                        <span>Name</span>
                        {sortKey === 'title' &&
                          (sortDir === 'asc' ? <ArrowUpIcon size={10} /> : <ArrowDownIcon size={10} />)}
                      </button>
                    </span>
                    <span role="columnheader" className="ae-recent-col-comp">
                      <button
                        type="button"
                        className={`ae-sort-btn ${sortKey === 'resolution' ? 'is-active' : ''}`}
                        onClick={() => toggleSort('resolution')}
                      >
                        <span>Composition</span>
                        {sortKey === 'resolution' &&
                          (sortDir === 'asc' ? <ArrowUpIcon size={10} /> : <ArrowDownIcon size={10} />)}
                      </button>
                    </span>
                    <span role="columnheader" className="ae-recent-col-layers">
                      <button
                        type="button"
                        className={`ae-sort-btn ${sortKey === 'layers' ? 'is-active' : ''}`}
                        onClick={() => toggleSort('layers')}
                      >
                        <span>Layers</span>
                        {sortKey === 'layers' &&
                          (sortDir === 'asc' ? <ArrowUpIcon size={10} /> : <ArrowDownIcon size={10} />)}
                      </button>
                    </span>
                    <span role="columnheader" className="ae-recent-col-date">
                      <button
                        type="button"
                        className={`ae-sort-btn ${sortKey === 'updatedAt' ? 'is-active' : ''}`}
                        onClick={() => toggleSort('updatedAt')}
                      >
                        <span>Modified</span>
                        {sortKey === 'updatedAt' &&
                          (sortDir === 'asc' ? <ArrowUpIcon size={10} /> : <ArrowDownIcon size={10} />)}
                      </button>
                    </span>
                    <span role="columnheader" style={{ textAlign: 'right' }}>
                      Actions
                    </span>
                  </div>

                  {filteredProjects.map((rec) => {
                    const isActive = activeLibraryId === rec.id && activeProject !== null;
                    const confirming = confirmDeleteId === rec.id;
                    return (
                      <div
                        key={rec.id}
                        role="row"
                        tabIndex={0}
                        className={`ae-recent-row ${isActive ? 'is-active-proj' : ''}`}
                        onClick={() => void onOpenSavedProject(rec)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void onOpenSavedProject(rec);
                          }
                        }}
                      >
                        <div className="ae-recent-name-cell" role="cell">
                          <span className="ae-recent-thumb">
                            <CompIcon size={13} />
                          </span>
                          <span className="ae-recent-title-wrap">
                            <span className="ae-recent-title" title={rec.title}>
                              {rec.title}
                            </span>
                            <span className="ae-recent-file wm-mono" title={rec.fileName}>
                              {rec.fileName}
                            </span>
                          </span>
                        </div>

                        <span className="ae-recent-cell ae-recent-col-comp wm-mono" role="cell">
                          {rec.width}×{rec.height} · {rec.fps}fps ·{' '}
                          {formatDurationShort(rec.totalTime)}
                        </span>

                        <span className="ae-recent-cell ae-recent-col-layers wm-mono" role="cell">
                          {rec.layerCount}
                        </span>

                        <span
                          className="ae-recent-cell ae-recent-col-date"
                          role="cell"
                          title={new Date(rec.updatedAt).toLocaleString()}
                        >
                          {formatRelativeDate(rec.updatedAt)}
                        </span>

                        <div
                          className="ae-recent-actions"
                          role="cell"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {confirming ? (
                            <>
                              <button
                                type="button"
                                className="wm-btn wm-btn-sm wm-btn-danger"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  void onDeleteSavedProject(rec.id);
                                }}
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                className="wm-btn wm-btn-sm"
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="wm-btn wm-btn-sm"
                                onClick={() => void onOpenSavedProject(rec)}
                              >
                                Open
                              </button>
                              <button
                                type="button"
                                className="wm-icon-btn"
                                title="Duplicate project"
                                aria-label={`Duplicate ${rec.title}`}
                                onClick={() => void onDuplicateSavedProject(rec)}
                              >
                                <DuplicateIcon size={13} />
                              </button>
                              <button
                                type="button"
                                className="wm-icon-btn"
                                title="Delete project"
                                aria-label={`Delete ${rec.title}`}
                                onClick={() => setConfirmDeleteId(rec.id)}
                              >
                                <TrashIcon size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="ae-recent-grid">
                  {filteredProjects.map((rec) => {
                    const aspect = rec.width / Math.max(1, rec.height);
                    const previewH = aspect >= 1 ? Math.round(56 / Math.min(2.2, aspect)) : 56;
                    const previewW = aspect >= 1 ? 56 : Math.round(56 * Math.max(0.42, aspect));
                    return (
                      <div
                        key={rec.id}
                        role="button"
                        tabIndex={0}
                        className="ae-recent-card"
                        onClick={() => void onOpenSavedProject(rec)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void onOpenSavedProject(rec);
                          }
                        }}
                      >
                        <div className="ae-recent-card-preview">
                          <div
                            className="ae-recent-card-aspect wm-mono"
                            style={{ width: previewW, height: previewH }}
                          >
                            {rec.fps}p
                          </div>
                        </div>
                        <div className="ae-recent-card-body">
                          <span className="ae-recent-title" title={rec.title}>
                            {rec.title}
                          </span>
                          <span className="ae-recent-cell wm-mono">
                            {rec.width}×{rec.height} · {rec.layerCount} layers ·{' '}
                            {formatDurationShort(rec.totalTime)}
                          </span>
                        </div>
                        <div
                          className="ae-recent-card-foot"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="ae-recent-file">
                            {formatRelativeDate(rec.updatedAt)}
                          </span>
                          <div style={{ display: 'flex', gap: 4 }}>
                            <button
                              type="button"
                              className="wm-icon-btn"
                              title="Duplicate project"
                              aria-label={`Duplicate ${rec.title}`}
                              onClick={() => void onDuplicateSavedProject(rec)}
                            >
                              <DuplicateIcon size={12} />
                            </button>
                            <button
                              type="button"
                              className="wm-icon-btn"
                              title="Delete project"
                              aria-label={`Delete ${rec.title}`}
                              onClick={() => void onDeleteSavedProject(rec.id)}
                            >
                              <TrashIcon size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'custom-comp' && (
          <>
            <header className="ae-home-header">
              <div>
                <h1>Composition Settings</h1>
                <p>Configure resolution, frame rate, and duration for a new composition.</p>
              </div>
            </header>

            <form className="ae-comp-form" onSubmit={handleCustomCompSubmit}>
              <div className="wme-field">
                <label className="wme-field-label" htmlFor="ae-new-comp-name">
                  Composition Name
                </label>
                <input
                  id="ae-new-comp-name"
                  type="text"
                  className="wme-text-input"
                  value={compTitle}
                  onChange={(e) => setCompTitle(e.target.value)}
                  placeholder="Comp 1"
                />
              </div>

              <div className="ae-comp-form-grid">
                <div className="wme-field">
                  <label className="wme-field-label" htmlFor="ae-new-comp-w">
                    Width (px)
                  </label>
                  <input
                    id="ae-new-comp-w"
                    type="number"
                    min={64}
                    max={4096}
                    step={2}
                    className="wme-text-input wm-mono"
                    value={compWidth}
                    onChange={(e) => setCompWidth(Number(e.target.value))}
                  />
                </div>
                <div className="wme-field">
                  <label className="wme-field-label" htmlFor="ae-new-comp-h">
                    Height (px)
                  </label>
                  <input
                    id="ae-new-comp-h"
                    type="number"
                    min={64}
                    max={4096}
                    step={2}
                    className="wme-text-input wm-mono"
                    value={compHeight}
                    onChange={(e) => setCompHeight(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="ae-comp-form-grid">
                <div className="wme-field">
                  <label className="wme-field-label" htmlFor="ae-new-comp-fps">
                    Frame Rate (fps)
                  </label>
                  <select
                    id="ae-new-comp-fps"
                    className="wme-select wm-mono"
                    value={compFps}
                    onChange={(e) => setCompFps(Number(e.target.value))}
                  >
                    <option value={24}>24 fps</option>
                    <option value={30}>30 fps</option>
                    <option value={60}>60 fps</option>
                  </select>
                </div>
                <div className="wme-field">
                  <label className="wme-field-label" htmlFor="ae-new-comp-dur">
                    Duration (seconds)
                  </label>
                  <input
                    id="ae-new-comp-dur"
                    type="number"
                    min={1}
                    max={600}
                    step={0.5}
                    className="wme-text-input wm-mono"
                    value={compDurationSec}
                    onChange={(e) => setCompDurationSec(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="wme-field">
                <label className="wme-field-label" htmlFor="ae-new-comp-bg">
                  Background Color
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    id="ae-new-comp-bg"
                    type="color"
                    value={compBgHex}
                    onChange={(e) => setCompBgHex(e.target.value)}
                    style={{
                      width: 34,
                      height: 24,
                      padding: 0,
                      border: '1px solid #444',
                      background: 'transparent',
                      cursor: 'pointer',
                    }}
                  />
                  <span className="wm-mono" style={{ color: 'var(--text-secondary)' }}>
                    {compBgHex.toUpperCase()}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button type="submit" className="wm-btn wm-btn-primary">
                  Create Composition
                </button>
                <button
                  type="button"
                  className="wm-btn"
                  onClick={() => {
                    setCompWidth(1080);
                    setCompHeight(1920);
                    setCompFps(60);
                    setCompDurationSec(5);
                    setCompBgHex('#000000');
                  }}
                >
                  Reset 9:16
                </button>
              </div>
            </form>
          </>
        )}

        {activeTab === 'fonts' && (
          <>
            <header className="ae-home-header">
              <div>
                <h1>Custom Fonts</h1>
                <p>
                  Imported <span className="wm-mono">.ttf</span>,{' '}
                  <span className="wm-mono">.otf</span>, and{' '}
                  <span className="wm-mono">.woff2</span> fonts persist in IndexedDB and are
                  registered automatically for WebGL text layers.
                </p>
              </div>
              <button
                type="button"
                className="wm-btn wm-btn-primary"
                onClick={() => fontInputRef.current?.click()}
              >
                <PlusIcon size={13} />
                Import Font Files…
              </button>
            </header>

            {savedFonts.length === 0 ? (
              <div className="ae-home-empty">
                <FontIcon size={28} />
                <h3>No custom fonts imported</h3>
                <p>
                  Upload font files used by your Alight Motion XML presets so text layers render
                  with exact typography.
                </p>
                <button
                  type="button"
                  className="wm-btn wm-btn-primary"
                  onClick={() => fontInputRef.current?.click()}
                >
                  Choose Font Files…
                </button>
              </div>
            ) : (
              <div className="ae-recent-table">
                <div className="ae-recent-thead" style={{ gridTemplateColumns: 'minmax(0,1.6fr) 1fr 90px' }}>
                  <span>Font Name</span>
                  <span>File</span>
                  <span style={{ textAlign: 'right' }}>Action</span>
                </div>
                {savedFonts.map((font) => (
                  <div
                    key={font.id}
                    className="ae-recent-row"
                    style={{ gridTemplateColumns: 'minmax(0,1.6fr) 1fr 90px', cursor: 'default' }}
                  >
                    <div className="ae-recent-name-cell">
                      <span className="ae-recent-thumb">
                        <FontIcon size={13} />
                      </span>
                      <span className="ae-recent-title">{font.name}</span>
                    </div>
                    <span className="ae-recent-cell wm-mono">{font.fileName}</span>
                    <div className="ae-recent-actions">
                      <button
                        type="button"
                        className="wm-btn wm-btn-sm wm-btn-danger"
                        onClick={() => void onDeleteFont(font.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {isDraggingXml && (
        <div className="ae-home-drop-banner">
          <strong>Drop Alight Motion XML, .amproj Package, or Font Files</strong>
          <span>.xml / .amproj / .zip opens with auto-relinked media · .ttf / .otf / .woff2 installs to Fonts</span>
        </div>
      )}
    </div>
  );
}
