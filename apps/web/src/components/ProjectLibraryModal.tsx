import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type DragEvent,
} from 'react';
import type { SavedFontRecord, SavedProjectRecord } from '../storage/projectLibraryDb';

export interface ProjectLibraryModalProps {
  open: boolean;
  activeProjectId: string | null;
  hasActiveProject: boolean;
  projects: SavedProjectRecord[];
  fonts: SavedFontRecord[];
  selectedLayerIsText: boolean;
  autoSaveStatus: 'idle' | 'saving' | 'saved' | 'error';
  lastSavedAt: number | null;
  onClose: () => void;
  onOpenProject: (record: SavedProjectRecord) => Promise<void> | void;
  onImportProjectIntoWorkspace?: (record: SavedProjectRecord) => Promise<void> | void;
  onSaveCurrentNow: () => Promise<void> | void;
  onDuplicateProject: (record: SavedProjectRecord) => Promise<void> | void;
  onDeleteProject: (id: string) => Promise<void> | void;
  onCreateNewProject: () => void;
  onUploadFonts: (files: File[]) => Promise<void>;
  onDeleteFont: (id: string) => Promise<void>;
  onApplyFontToSelectedText?: (font: SavedFontRecord) => void;
}

type LibraryTab = 'projects' | 'fonts';

const FONT_FILE_ACCEPT = '.ttf,.otf,.woff,.woff2';
const FONT_FILE_PATTERN = /\.(ttf|otf|woff2?)$/i;

function formatRelativeTime(timestamp: number | null, nowMs: number): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '';
  const diffMs = Math.max(0, nowMs - timestamp);
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function formatDuration(totalTimeMs: number): string {
  const safeMs = Number.isFinite(totalTimeMs) && totalTimeMs >= 0 ? totalTimeMs : 0;
  const seconds = safeMs / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const rem = seconds - minutes * 60;
  return `${minutes}m ${rem.toFixed(1)}s`;
}

function formatFontSizeKb(sizeBytes: number): string {
  const safeBytes = Number.isFinite(sizeBytes) && sizeBytes >= 0 ? sizeBytes : 0;
  const kb = safeBytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(kb / 1024).toFixed(2)} MB`;
}

function formatProjectSpecs(record: SavedProjectRecord): string {
  const width = Math.max(1, Math.round(record.width || 1080));
  const height = Math.max(1, Math.round(record.height || 1920));
  const fps = Math.max(1, Math.round(record.fps || 60));
  const duration = formatDuration(record.totalTime);
  const layers = Math.max(0, Math.round(record.layerCount || 0));
  const layerLabel = layers === 1 ? 'layer' : 'layers';
  return `${width}×${height} · ${fps}fps · ${duration} · ${layers} ${layerLabel}`;
}

function computeAspectBox(width: number, height: number): { w: number; h: number } {
  const safeW = width > 0 ? width : 1080;
  const safeH = height > 0 ? height : 1920;
  const ratio = safeW / safeH;
  if (ratio >= 1) {
    const w = 68;
    const h = Math.max(26, Math.round(w / ratio));
    return { w, h };
  }
  const h = 64;
  const w = Math.max(26, Math.round(h * ratio));
  return { w, h };
}

function normalizeFontFamilyName(family: string): string {
  return family.trim().replace(/^['"]|['"]$/g, '');
}

const MODAL_STYLE: CSSProperties = {
  width: 'min(880px, 100%)',
  maxHeight: 'min(86vh, 760px)',
};

const ACTION_BAR_STYLE: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  gap: 10,
  padding: '10px 12px',
  borderRadius: 9,
  background: 'var(--bg-elevated)',
  border: '1px solid var(--border-hairline)',
};

const PROJECT_GRID_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(252px, 1fr))',
  gap: 12,
};

const EMPTY_STATE_STYLE: CSSProperties = {
  padding: '38px 24px',
  borderRadius: 10,
  background: 'var(--bg-surface)',
  border: '1px dashed var(--border-strong)',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  textAlign: 'center',
  gap: 10,
};

const FONT_LIST_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 9,
};

const FONT_CARD_STYLE: CSSProperties = {
  padding: '11px 13px',
  borderRadius: 9,
  background: 'var(--bg-elevated)',
  border: '1px solid var(--border-hairline)',
  display: 'flex',
  flexDirection: 'column',
  gap: 9,
};

export function ProjectLibraryModal({
  open,
  activeProjectId,
  hasActiveProject,
  projects,
  fonts,
  selectedLayerIsText,
  autoSaveStatus,
  lastSavedAt,
  onClose,
  onOpenProject,
  onImportProjectIntoWorkspace,
  onSaveCurrentNow,
  onDuplicateProject,
  onDeleteProject,
  onCreateNewProject,
  onUploadFonts,
  onDeleteFont,
  onApplyFontToSelectedText,
}: ProjectLibraryModalProps) {
  const [activeTab, setActiveTab] = useState<LibraryTab>('projects');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [savingCurrent, setSavingCurrent] = useState(false);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<string | null>(null);
  const [isFontDragging, setIsFontDragging] = useState(false);
  const [uploadingFonts, setUploadingFonts] = useState(false);
  const [busyFontId, setBusyFontId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'error'; message: string } | null>(
    null,
  );

  const fontInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteProjectId(null);
      setIsFontDragging(false);
      setFeedback(null);
      return;
    }

    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  // Ensure uploaded custom fonts are loaded into document.fonts for live previews
  useEffect(() => {
    if (!open || activeTab !== 'fonts' || fonts.length === 0) return;
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) {
      return;
    }

    const loadedFamilies = new Set<string>();
    document.fonts.forEach((face) => {
      if (face.status === 'loaded') {
        loadedFamilies.add(normalizeFontFamilyName(face.family));
      }
    });

    for (const font of fonts) {
      const normalized = normalizeFontFamilyName(font.name);
      if (!normalized || loadedFamilies.has(normalized) || font.data.byteLength === 0) {
        continue;
      }
      try {
        const face = new FontFace(font.name, font.data.slice(0));
        void face
          .load()
          .then((loaded) => {
            document.fonts.add(loaded);
          })
          .catch(() => {
            // Gracefully fall back to system sans-serif if font bytes cannot be parsed
          });
      } catch {
        // Ignore invalid FontFace buffers during preview
      }
    }
  }, [open, activeTab, fonts]);

  if (!open) return null;

  const renderAutoSaveBadge = () => {
    const relative = formatRelativeTime(lastSavedAt, nowMs);

    if (autoSaveStatus === 'saving') {
      return (
        <span
          className="wm-status-badge status-synthetic"
          title="Saving active project to local IndexedDB"
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: 'var(--cyan)',
              display: 'inline-block',
            }}
          />
          Saving…
        </span>
      );
    }

    if (autoSaveStatus === 'error') {
      return (
        <span
          className="wm-status-badge"
          style={{
            background: 'var(--rose-dim)',
            color: '#fda4af',
            border: '1px solid rgba(244, 63, 94, 0.35)',
          }}
          title="Auto-save encountered a storage error"
        >
          Auto-save error
        </span>
      );
    }

    if (autoSaveStatus === 'saved') {
      return (
        <span
          className="wm-status-badge status-linked"
          title={lastSavedAt ? `Last saved ${new Date(lastSavedAt).toLocaleTimeString()}` : undefined}
        >
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: '50%',
              background: 'var(--accent)',
              display: 'inline-block',
            }}
          />
          {relative ? `Auto-saved · ${relative}` : 'Auto-saved'}
        </span>
      );
    }

    return (
      <span
        className="wm-status-badge"
        style={{
          background: 'rgba(148, 163, 184, 0.14)',
          color: 'var(--text-secondary)',
        }}
        title={lastSavedAt ? `Last saved ${new Date(lastSavedAt).toLocaleTimeString()}` : undefined}
      >
        {relative ? `Saved · ${relative}` : 'Auto-save ready'}
      </span>
    );
  };

  const handleSaveCurrentNow = async () => {
    setSavingCurrent(true);
    setFeedback(null);
    try {
      await onSaveCurrentNow();
      setNowMs(Date.now());
      setFeedback({ kind: 'info', message: 'Saved current project snapshot to local library.' });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to save current project.',
      });
    } finally {
      setSavingCurrent(false);
    }
  };

  const handleOpenProject = async (record: SavedProjectRecord) => {
    setBusyProjectId(record.id);
    setFeedback(null);
    setConfirmDeleteProjectId(null);
    try {
      await onOpenProject(record);
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : `Failed to open "${record.title}".`,
      });
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleDuplicateProject = async (record: SavedProjectRecord) => {
    setBusyProjectId(record.id);
    setFeedback(null);
    setConfirmDeleteProjectId(null);
    try {
      await onDuplicateProject(record);
      setNowMs(Date.now());
      setFeedback({ kind: 'info', message: `Duplicated "${record.title || record.fileName}".` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : `Failed to duplicate "${record.title}".`,
      });
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleConfirmDeleteProject = async (record: SavedProjectRecord) => {
    setBusyProjectId(record.id);
    setFeedback(null);
    try {
      await onDeleteProject(record.id);
      setConfirmDeleteProjectId(null);
      setFeedback({
        kind: 'info',
        message: `Deleted "${record.title || record.fileName}" and its cached media blobs.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : `Failed to delete "${record.title}".`,
      });
    } finally {
      setBusyProjectId(null);
    }
  };

  const processFontFiles = async (rawFiles: File[]) => {
    if (rawFiles.length === 0) return;
    const accepted = rawFiles.filter((file) => FONT_FILE_PATTERN.test(file.name));
    const skippedCount = rawFiles.length - accepted.length;

    if (accepted.length === 0) {
      setFeedback({
        kind: 'error',
        message: 'Unsupported file type. Please upload .ttf, .otf, .woff, or .woff2 font files.',
      });
      return;
    }

    setUploadingFonts(true);
    setFeedback(null);
    try {
      await onUploadFonts(accepted);
      setNowMs(Date.now());
      const skippedNote =
        skippedCount > 0 ? ` (${skippedCount} unsupported file(s) skipped)` : '';
      setFeedback({
        kind: 'info',
        message: `Imported ${accepted.length} custom font${accepted.length === 1 ? '' : 's'} into local library${skippedNote}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Failed to upload custom font(s).',
      });
    } finally {
      setUploadingFonts(false);
    }
  };

  const handleFontInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void processFontFiles(files);
  };

  const handleFontDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsFontDragging(false);
    const files = Array.from(event.dataTransfer.files);
    void processFontFiles(files);
  };

  const handleDeleteFont = async (font: SavedFontRecord) => {
    setBusyFontId(font.id);
    setFeedback(null);
    try {
      await onDeleteFont(font.id);
      setFeedback({ kind: 'info', message: `Removed font "${font.name}".` });
    } catch (err) {
      setFeedback({
        kind: 'error',
        message: err instanceof Error ? err.message : `Failed to remove font "${font.name}".`,
      });
    } finally {
      setBusyFontId(null);
    }
  };

  const handleApplyFont = (font: SavedFontRecord) => {
    if (!onApplyFontToSelectedText) return;
    onApplyFontToSelectedText(font);
    setFeedback({
      kind: 'info',
      message: `Applied "${font.name}" (${font.amFontUri}) to selected text layer.`,
    });
  };

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Project Library"
      onClick={onClose}
    >
      <div className="wm-modal" style={MODAL_STYLE} onClick={(e) => e.stopPropagation()}>
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Project Library</h3>
            <span className="wm-modal-sub wm-mono">
              {projects.length} {projects.length === 1 ? 'project' : 'projects'} · {fonts.length}{' '}
              custom {fonts.length === 1 ? 'font' : 'fonts'} · Local IndexedDB
            </span>
          </div>

          <button type="button" className="wm-icon-btn" onClick={onClose} aria-label="Close">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="wm-tabs" role="tablist" aria-label="Library sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'projects'}
            className={`wm-tab ${activeTab === 'projects' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveTab('projects');
              setFeedback(null);
            }}
          >
            <span>Projects ({projects.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'fonts'}
            className={`wm-tab ${activeTab === 'fonts' ? 'is-active' : ''}`}
            onClick={() => {
              setActiveTab('fonts');
              setFeedback(null);
            }}
          >
            <span>Custom Fonts ({fonts.length})</span>
          </button>
        </div>

        <div className="wm-modal-body">
          {feedback && (
            <div
              className="wm-match-banner"
              style={
                feedback.kind === 'error'
                  ? {
                      background: 'var(--rose-dim)',
                      borderColor: 'rgba(244, 63, 94, 0.4)',
                      color: '#fecdd3',
                    }
                  : undefined
              }
            >
              {feedback.message}
            </div>
          )}

          {activeTab === 'projects' ? (
            <>
              <div style={ACTION_BAR_STYLE}>
                <div className="wm-modal-actions">
                  {hasActiveProject && (
                    <button
                      type="button"
                      className="wm-btn wm-btn-primary"
                      disabled={savingCurrent || autoSaveStatus === 'saving'}
                      onClick={() => void handleSaveCurrentNow()}
                    >
                      {savingCurrent || autoSaveStatus === 'saving'
                        ? 'Saving…'
                        : 'Save Current Now'}
                    </button>
                  )}

                  <button
                    type="button"
                    className="wm-btn wm-btn-accent-outline"
                    onClick={() => {
                      onCreateNewProject();
                    }}
                  >
                    + New Blank Project
                  </button>
                </div>

                {renderAutoSaveBadge()}
              </div>

              {projects.length === 0 ? (
                <div style={EMPTY_STATE_STYLE}>
                  <div
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 10,
                      background: 'var(--accent-dim)',
                      border: '1px solid rgba(20, 216, 163, 0.35)',
                      color: 'var(--accent)',
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    <svg
                      width="20"
                      height="20"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
                    </svg>
                  </div>
                  <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
                    No saved projects in your browser library yet
                  </strong>
                  <p
                    style={{
                      margin: 0,
                      maxWidth: 440,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      lineHeight: 1.5,
                    }}
                  >
                    Active projects, XML timeline edits, and linked media assets auto-save locally
                    in IndexedDB so your compositions persist across reloads without leaving your
                    device.
                  </p>
                </div>
              ) : (
                <div style={PROJECT_GRID_STYLE}>
                  {projects.map((record) => {
                    const isCurrent = activeProjectId === record.id;
                    const isBusy = busyProjectId === record.id;
                    const isConfirmingDelete = confirmDeleteProjectId === record.id;
                    const aspectBox = computeAspectBox(record.width, record.height);
                    const displayTitle = record.title?.trim() || record.fileName || 'Untitled Project';

                    return (
                      <div
                        key={record.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          borderRadius: 10,
                          overflow: 'hidden',
                          background: 'var(--bg-elevated)',
                          border: isCurrent
                            ? '1px solid rgba(20, 216, 163, 0.55)'
                            : '1px solid var(--border-hairline)',
                          boxShadow: isCurrent
                            ? '0 0 0 1px rgba(20, 216, 163, 0.18), 0 8px 24px rgba(0, 0, 0, 0.35)'
                            : '0 4px 14px rgba(0, 0, 0, 0.22)',
                        }}
                      >
                        <div
                          onClick={() => {
                            if (!isBusy) void handleOpenProject(record);
                          }}
                          style={{
                            position: 'relative',
                            height: 132,
                            background:
                              'radial-gradient(circle at 50% 45%, #192438 0%, #0b0e14 82%)',
                            borderBottom: '1px solid var(--border-hairline)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            overflow: 'hidden',
                            cursor: isBusy ? 'wait' : 'pointer',
                          }}
                          title={`Open "${displayTitle}"`}
                        >
                          {record.thumbnailDataUrl ? (
                            <img
                              src={record.thumbnailDataUrl}
                              alt={`${displayTitle} preview`}
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'contain',
                                display: 'block',
                              }}
                            />
                          ) : (
                            <div
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                gap: 7,
                                color: 'var(--text-muted)',
                              }}
                            >
                              <div
                                style={{
                                  width: aspectBox.w,
                                  height: aspectBox.h,
                                  borderRadius: 5,
                                  border: '1px dashed rgba(148, 163, 184, 0.38)',
                                  background: 'rgba(255, 255, 255, 0.03)',
                                  display: 'grid',
                                  placeItems: 'center',
                                }}
                              >
                                <svg
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <rect x="3" y="4" width="18" height="16" rx="2" />
                                  <polygon points="10 9 15 12 10 15 10 9" fill="currentColor" />
                                </svg>
                              </div>
                              <span className="wm-mono" style={{ fontSize: 10 }}>
                                {record.width}×{record.height}
                              </span>
                            </div>
                          )}

                          {isCurrent && (
                            <span
                              className="wm-status-badge status-linked"
                              style={{
                                position: 'absolute',
                                top: 8,
                                left: 8,
                                backdropFilter: 'blur(6px)',
                              }}
                            >
                              Current
                            </span>
                          )}

                          {record.mediaCount > 0 && (
                            <span
                              className="wm-chip wm-mono"
                              style={{
                                position: 'absolute',
                                top: 8,
                                right: 8,
                                background: 'rgba(11, 14, 20, 0.78)',
                                border: '1px solid var(--border-hairline)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {record.mediaCount} media
                            </span>
                          )}
                        </div>

                        <div
                          style={{
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 5,
                            flex: 1,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'baseline',
                              justifyContent: 'space-between',
                              gap: 8,
                              minWidth: 0,
                            }}
                          >
                            <span
                              style={{
                                fontWeight: 650,
                                fontSize: 13,
                                color: 'var(--text-primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={displayTitle}
                            >
                              {displayTitle}
                            </span>
                            <span
                              style={{
                                fontSize: 10.5,
                                color: 'var(--text-muted)',
                                whiteSpace: 'nowrap',
                                flexShrink: 0,
                              }}
                              title={new Date(record.updatedAt).toLocaleString()}
                            >
                              {formatRelativeTime(record.updatedAt, nowMs)}
                            </span>
                          </div>

                          <div
                            className="wm-mono"
                            style={{
                              fontSize: 11,
                              color: 'var(--text-secondary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={formatProjectSpecs(record)}
                          >
                            {formatProjectSpecs(record)}
                          </div>
                        </div>

                        <div
                          style={{
                            padding: '8px 10px',
                            borderTop: '1px solid var(--border-hairline)',
                            background: 'rgba(11, 14, 20, 0.28)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                          }}
                        >
                          {isConfirmingDelete ? (
                            <>
                              <span style={{ fontSize: 11, color: '#fda4af', fontWeight: 600 }}>
                                Delete project?
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <button
                                  type="button"
                                  className="wm-btn wm-btn-sm wm-btn-ghost"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteProjectId(null)}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className="wm-btn wm-btn-sm wm-btn-danger"
                                  disabled={isBusy}
                                  onClick={() => void handleConfirmDeleteProject(record)}
                                >
                                  {isBusy ? 'Deleting…' : 'Confirm'}
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <button
                                  type="button"
                                  className={`wm-btn wm-btn-sm ${
                                    isCurrent ? 'wm-btn-accent-outline' : 'wm-btn-primary'
                                  }`}
                                  disabled={isBusy}
                                  onClick={() => void handleOpenProject(record)}
                                >
                                  {isBusy ? 'Opening…' : 'Open'}
                                </button>
                                {hasActiveProject && onImportProjectIntoWorkspace && (
                                  <button
                                    type="button"
                                    className="wm-btn wm-btn-sm wm-btn-accent-outline"
                                    disabled={isBusy}
                                    title="Import this project as a Pre-comp & shared media assets into the active workspace"
                                    onClick={() => void onImportProjectIntoWorkspace(record)}
                                  >
                                    + Import
                                  </button>
                                )}
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                                <button
                                  type="button"
                                  className="wm-btn wm-btn-sm"
                                  disabled={isBusy}
                                  onClick={() => void handleDuplicateProject(record)}
                                >
                                  Duplicate
                                </button>
                                <button
                                  type="button"
                                  className="wm-btn wm-btn-sm wm-btn-danger"
                                  disabled={isBusy}
                                  onClick={() => setConfirmDeleteProjectId(record.id)}
                                >
                                  Delete
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <>
              <div
                className={`wm-modal-dropzone ${isFontDragging ? 'is-dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsFontDragging(true);
                }}
                onDragLeave={() => setIsFontDragging(false)}
                onDrop={handleFontDrop}
              >
                <div>
                  <strong style={{ display: 'block', fontSize: 12.5 }}>
                    Drop custom font files here (.TTF, .OTF, .WOFF, .WOFF2)
                  </strong>
                  <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                    Fonts persist in IndexedDB and map to Alight Motion{' '}
                    <span className="wm-mono">imported?name=…</span> URIs.
                  </span>
                </div>

                <div className="wm-modal-actions">
                  <button
                    type="button"
                    className="wm-btn wm-btn-primary"
                    disabled={uploadingFonts}
                    onClick={() => fontInputRef.current?.click()}
                  >
                    {uploadingFonts ? 'Uploading…' : 'Upload Fonts'}
                  </button>
                </div>
              </div>

              {fonts.length === 0 ? (
                <div style={EMPTY_STATE_STYLE}>
                  <div
                    style={{
                      width: 42,
                      height: 42,
                      borderRadius: 10,
                      background: 'var(--cyan-dim)',
                      border: '1px solid rgba(56, 189, 248, 0.35)',
                      color: 'var(--cyan)',
                      display: 'grid',
                      placeItems: 'center',
                      fontWeight: 700,
                      fontSize: 16,
                    }}
                  >
                    Aa
                  </div>
                  <strong style={{ fontSize: 14, color: 'var(--text-primary)' }}>
                    No custom fonts uploaded
                  </strong>
                  <p
                    style={{
                      margin: 0,
                      maxWidth: 440,
                      fontSize: 12,
                      color: 'var(--text-secondary)',
                      lineHeight: 1.5,
                    }}
                  >
                    Drop <span className="wm-mono">.ttf</span>,{' '}
                    <span className="wm-mono">.otf</span>, <span className="wm-mono">.woff</span>,
                    or <span className="wm-mono">.woff2</span> files above to preview typefaces live
                    and apply them directly to text layers.
                  </p>
                </div>
              ) : (
                <div style={FONT_LIST_STYLE}>
                  {fonts.map((font) => {
                    const isBusy = busyFontId === font.id;
                    const safeCssFamily = `"${font.name.replace(/["\\]/g, '\\$&')}", var(--font-sans)`;

                    return (
                      <div key={font.id} style={FONT_CARD_STYLE}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: 10,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 4,
                              minWidth: 0,
                              flex: '1 1 260px',
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: 6,
                              }}
                            >
                              <strong
                                style={{
                                  fontSize: 13,
                                  color: 'var(--text-primary)',
                                }}
                              >
                                {font.name}
                              </strong>
                              <span className="wm-chip wm-mono">
                                {formatFontSizeKb(font.sizeBytes)}
                              </span>
                              <span
                                style={{
                                  fontSize: 10.5,
                                  color: 'var(--text-muted)',
                                }}
                                title={new Date(font.updatedAt).toLocaleString()}
                              >
                                {formatRelativeTime(font.updatedAt, nowMs)}
                              </span>
                            </div>
                            <span
                              className="wm-mono"
                              style={{
                                fontSize: 11,
                                color: 'var(--text-muted)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                              title={font.amFontUri}
                            >
                              {font.amFontUri}
                            </span>
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                              flexShrink: 0,
                            }}
                          >
                            {selectedLayerIsText && onApplyFontToSelectedText && (
                              <button
                                type="button"
                                className="wm-btn wm-btn-sm wm-btn-accent-outline"
                                disabled={isBusy}
                                onClick={() => handleApplyFont(font)}
                              >
                                Apply to Selected Text
                              </button>
                            )}
                            <button
                              type="button"
                              className="wm-btn wm-btn-sm wm-btn-danger"
                              disabled={isBusy}
                              onClick={() => void handleDeleteFont(font)}
                            >
                              {isBusy ? 'Deleting…' : 'Delete'}
                            </button>
                          </div>
                        </div>

                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 6,
                            background: 'var(--bg-root)',
                            border: '1px solid var(--border-hairline)',
                            fontFamily: safeCssFamily,
                            fontSize: 18,
                            lineHeight: 1.35,
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={`Live preview rendered with ${font.name}`}
                        >
                          Aa Bb Cc 123 — The quick brown fox
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <input
                ref={fontInputRef}
                type="file"
                multiple
                accept={FONT_FILE_ACCEPT}
                className="wm-hidden-input"
                onChange={handleFontInputChange}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
