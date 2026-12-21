import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { mediaFillUri, type AmLayer, type AmMediaItem, type AmProject, type AmTextureCropMode } from '@web-motion/am-core';
import type { MediaAssetEntry, MediaAssetStatus } from '@web-motion/am-render';

export interface MediaRelinkModalProps {
  open: boolean;
  project: AmProject | null;
  mediaAssets: MediaAssetEntry[];
  onClose: () => void;
  onLinkFile: (uri: string, file: File) => Promise<void>;
  onAutoMatchFiles: (files: File[]) => Promise<{ matched: number; unmatched: string[] }>;
  onGenerateSyntheticMissing: () => void;
  onGenerateSyntheticOne: (uri: string, label?: string) => void;
  /** Without `uri`, applies to every media layer. */
  onSetCropMode: (mode: AmTextureCropMode, uri?: string) => void;
}

const CROP_MODES: ReadonlyArray<{ value: AmTextureCropMode; label: string }> = [
  { value: 'fill', label: 'Fill' },
  { value: 'fit', label: 'Fit' },
  { value: 'stretch', label: 'Stretch' },
];

/** Crop modes in use per media uri, nested scenes included. */
function collectCropModes(layers: readonly AmLayer[], out: Map<string, Set<AmTextureCropMode>>) {
  for (const layer of layers) {
    const uri = mediaFillUri(layer);
    if (uri) {
      const set = out.get(uri) ?? new Set<AmTextureCropMode>();
      set.add(layer.mediaFillMode ?? 'fill');
      out.set(uri, set);
    }
    if (layer.nestedScene) collectCropModes(layer.nestedScene.layers, out);
  }
}

/** The one mode all given sets share, or null when mixed/empty. */
function sharedMode(sets: Iterable<Set<AmTextureCropMode>>): AmTextureCropMode | null {
  const all = new Set<AmTextureCropMode>();
  for (const set of sets) for (const m of set) all.add(m);
  return all.size === 1 ? [...all][0]! : null;
}

interface UnifiedMediaRow {
  uri: string;
  meta?: AmMediaItem;
  asset?: MediaAssetEntry;
  status: MediaAssetStatus;
  kind: 'image' | 'video' | 'audio' | 'unknown';
  displayName: string;
}

function getUriBasename(uri: string): string {
  const withoutScheme = uri.replace(/^[a-z]+:\/\//i, '').replace(/^am:/i, '');
  const parts = withoutScheme.split(/[\\/]/);
  return parts[parts.length - 1] || uri;
}

function inferKindFromMeta(meta?: AmMediaItem): 'image' | 'video' | 'audio' | 'unknown' {
  const mime = (meta?.type ?? '').toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  const name = (meta?.filename ?? meta?.title ?? meta?.uri ?? '').toLowerCase();
  if (/\.(png|jpe?g|webp|gif|bmp|avif)$/.test(name)) return 'image';
  if (/\.(mp4|webm|mov|mkv|m4v)$/.test(name)) return 'video';
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/.test(name)) return 'audio';
  return 'unknown';
}

export function MediaRelinkModal({
  open,
  project,
  mediaAssets,
  onClose,
  onLinkFile,
  onAutoMatchFiles,
  onGenerateSyntheticMissing,
  onGenerateSyntheticOne,
  onSetCropMode,
}: MediaRelinkModalProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [matchSummary, setMatchSummary] = useState<string>('');
  const [linkingUri, setLinkingUri] = useState<string | null>(null);
  const [busyBatch, setBusyBatch] = useState(false);

  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const singleInputRef = useRef<HTMLInputElement | null>(null);
  const targetUriRef = useRef<string | null>(null);

  const rows = useMemo<UnifiedMediaRow[]>(() => {
    const assetMap = new Map<string, MediaAssetEntry>();
    for (const entry of mediaAssets) {
      assetMap.set(entry.uri, entry);
    }

    const seen = new Set<string>();
    const list: UnifiedMediaRow[] = [];

    if (project) {
      for (const item of project.media) {
        if (seen.has(item.uri)) continue;
        seen.add(item.uri);
        const asset = assetMap.get(item.uri);
        list.push({
          uri: item.uri,
          meta: item,
          asset,
          status: asset?.status ?? 'missing',
          kind: asset?.kind && asset.kind !== 'unknown' ? asset.kind : inferKindFromMeta(item),
          displayName: item.filename || item.title || getUriBasename(item.uri),
        });
      }
    }

    for (const asset of mediaAssets) {
      if (seen.has(asset.uri)) continue;
      seen.add(asset.uri);
      list.push({
        uri: asset.uri,
        meta: asset.meta,
        asset,
        status: asset.status,
        kind: asset.kind,
        displayName:
          asset.fileName ||
          asset.meta?.filename ||
          asset.meta?.title ||
          getUriBasename(asset.uri),
      });
    }

    return list;
  }, [project, mediaAssets]);

  const cropModes = useMemo(() => {
    const map = new Map<string, Set<AmTextureCropMode>>();
    if (project) collectCropModes(project.layers, map);
    return map;
  }, [project]);
  const allCropMode = sharedMode(cropModes.values());

  const counts = useMemo(() => {
    let linked = 0;
    let synthetic = 0;
    let missing = 0;
    for (const r of rows) {
      if (r.status === 'linked') linked += 1;
      else if (r.status === 'synthetic') synthetic += 1;
      else missing += 1;
    }
    return { linked, synthetic, missing, total: rows.length };
  }, [rows]);

  if (!open) return null;

  const runBatchAutoMatch = async (files: File[]) => {
    if (files.length === 0) return;
    setBusyBatch(true);
    try {
      const result = await onAutoMatchFiles(files);
      if (result.unmatched.length === 0) {
        setMatchSummary(`Matched and linked ${result.matched} of ${files.length} file(s).`);
      } else {
        setMatchSummary(
          `Matched ${result.matched} of ${files.length} file(s). Unmatched: ${result.unmatched.slice(0, 4).join(', ')}${result.unmatched.length > 4 ? ` (+${result.unmatched.length - 4} more)` : ''}.`,
        );
      }
    } catch (error) {
      setMatchSummary(error instanceof Error ? error.message : 'Could not link the selected files.');
    } finally {
      setBusyBatch(false);
    }
  };

  const handleMultiFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void runBatchAutoMatch(files);
  };

  const handleSingleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    const uri = targetUriRef.current;
    event.target.value = '';
    targetUriRef.current = null;
    if (!file || !uri) return;

    setLinkingUri(uri);
    try {
      await onLinkFile(uri, file);
      setMatchSummary(`Linked "${file.name}" to ${getUriBasename(uri)}.`);
    } catch (error) {
      setMatchSummary(error instanceof Error ? error.message : 'Could not link the selected file.');
    } finally {
      setLinkingUri(null);
    }
  };

  const triggerSingleLink = (uri: string) => {
    targetUriRef.current = uri;
    singleInputRef.current?.click();
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDragging(false);
    const files = Array.from(event.dataTransfer.files);
    void runBatchAutoMatch(files);
  };

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Media Relinker"
      onClick={onClose}
    >
      <div className="wm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Media Relinker</h3>
            <span className="wm-modal-sub wm-mono">
              {counts.linked} Linked · {counts.synthetic} Synthetic · {counts.missing} Missing (
              {counts.total} total)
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

        <div className="wm-modal-body">
          <div
            className={`wm-modal-dropzone ${isDragging ? 'is-dragging' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
          >
            <div>
              <strong style={{ display: 'block', fontSize: 12.5 }}>
                Drop multiple images, videos, or audio files here to auto-match
              </strong>
              <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Matches case-insensitively against XML filename, title, or URI basename.
              </span>
            </div>

            <div className="wm-modal-actions">
              <button
                type="button"
                className="wm-btn wm-btn-primary"
                disabled={busyBatch || rows.length === 0}
                onClick={() => multiInputRef.current?.click()}
              >
                {busyBatch ? 'Matching…' : 'Auto-Match Multiple Files'}
              </button>

              <button
                type="button"
                className="wm-btn wm-btn-cyan"
                disabled={counts.missing === 0}
                onClick={() => {
                  onGenerateSyntheticMissing();
                  setMatchSummary(
                    `Generated procedural test visuals for ${counts.missing} missing media item(s).`,
                  );
                }}
              >
                Generate Test Visuals for Missing ({counts.missing})
              </button>
            </div>
          </div>

          {cropModes.size > 0 && (
            <div className="wm-media-crop-all">
              <span title="Applies to every layer that shows a media file, inside groups too">
                Media Crop Mode (all media layers){allCropMode ? '' : ' · mixed'}
              </span>
              <div className="wm-segmented">
                {CROP_MODES.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    className={allCropMode === opt.value ? 'is-active' : ''}
                    onClick={() => onSetCropMode(opt.value)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {matchSummary && <div className="wm-match-banner">{matchSummary}</div>}

          {rows.length === 0 ? (
            <div className="wm-panel-empty">
              This project does not declare any external <span className="wm-mono">&lt;media&gt;</span>{' '}
              assets.
            </div>
          ) : (
            <div className="wm-media-list">
              {rows.map((row) => {
                const width = row.asset?.width && row.asset.width > 1 ? row.asset.width : row.meta?.width;
                const height = row.asset?.height && row.asset.height > 1 ? row.asset.height : row.meta?.height;
                const dimLabel = width && height ? `${width}×${height}` : null;

                const src = row.status === 'linked' ? row.asset?.objectUrl : undefined;

                return (
                  <div key={row.uri} className="wm-media-row">
                    <div className="wm-media-thumb" title={row.displayName}>
                      {src && row.kind === 'image' ? (
                        <img src={src} alt={row.displayName} loading="lazy" />
                      ) : src && row.kind === 'video' ? (
                        // #t=0.1: show a decoded frame instead of a black first frame.
                        <video src={`${src}#t=0.1`} muted preload="metadata" aria-label={row.displayName} />
                      ) : (
                        <span className="wm-media-thumb-empty">{row.kind === 'audio' ? '♪' : row.status}</span>
                      )}
                    </div>
                    <div className="wm-media-info">
                      <div className="wm-media-top">
                        <span className={`wm-status-badge status-${row.status}`}>{row.status}</span>
                        <span className="wm-chip">{row.kind}</span>
                        {dimLabel && <span className="wm-chip wm-mono">{dimLabel}</span>}
                        <span className="wm-media-name" title={row.displayName}>
                          {row.displayName}
                        </span>
                      </div>
                      <div className="wm-media-uri wm-mono" title={row.uri}>
                        {row.uri}
                        {row.asset?.fileName && row.status === 'linked'
                          ? ` → ${row.asset.fileName}`
                          : ''}
                      </div>
                    </div>

                    <div className="wm-media-row-actions">
                      {cropModes.has(row.uri) && (
                        <select
                          className="wm-speed-select"
                          style={{ height: 26 }}
                          title="Media Crop Mode for layers using this media"
                          aria-label={`Media crop mode for ${row.displayName}`}
                          value={sharedMode([cropModes.get(row.uri)!]) ?? ''}
                          onChange={(e) => onSetCropMode(e.target.value as AmTextureCropMode, row.uri)}
                        >
                          <option value="" disabled>
                            Mixed
                          </option>
                          {CROP_MODES.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )}
                      {row.status === 'missing' && (
                        <button
                          type="button"
                          className="wm-btn wm-btn-sm wm-btn-cyan"
                          title="Generate a synthetic test card texture for this URI"
                          onClick={() => {
                            onGenerateSyntheticOne(row.uri, row.displayName);
                            setMatchSummary(`Generated test visual for "${row.displayName}".`);
                          }}
                        >
                          Test Card
                        </button>
                      )}
                      <button
                        type="button"
                        className="wm-btn wm-btn-sm"
                        disabled={linkingUri === row.uri}
                        onClick={() => triggerSingleLink(row.uri)}
                      >
                        {linkingUri === row.uri ? 'Linking…' : 'Link File'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <input
            ref={multiInputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            className="wm-hidden-input"
            onChange={handleMultiFileChange}
          />
          <input
            ref={singleInputRef}
            type="file"
            accept="image/*,video/*,audio/*"
            className="wm-hidden-input"
            onChange={handleSingleFileChange}
          />
        </div>
      </div>
    </div>
  );
}
