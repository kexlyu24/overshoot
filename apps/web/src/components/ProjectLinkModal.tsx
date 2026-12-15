import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  downloadProjectFromLink,
  extractProjectLinkFromText,
  fetchAlightLinkPreview,
  formatByteSize,
  getSavedCustomProxyUrl,
  isAlightShareUrl,
  parseProjectLink,
  ProjectLinkError,
  resolveLinkProxyConfig,
  setSavedCustomProxyUrl,
  type AlightLinkPreview,
} from '../import/projectLink.js';
import {
  unpackProjectPayload,
  type UnpackedProjectPackage,
} from '../import/projectPackage.js';
import { scanQrLinksFromImage } from '../import/qrScanner.js';
import {
  CheckIcon,
  CloseIcon,
  FolderXmlIcon,
  LinkIcon,
  QrCodeIcon,
  SettingsIcon,
} from './AeIcons.js';

export interface ProjectLinkModalProps {
  open: boolean;
  mode?: 'open' | 'import';
  initialUrl?: string;
  onClose: () => void;
  onImportPackage: (pkg: UnpackedProjectPackage, sceneIndex?: number) => Promise<void>;
}

type ModalStage = 'input' | 'downloading' | 'unpacking' | 'choose-scene';

export function ProjectLinkModal({
  open,
  mode = 'open',
  initialUrl = '',
  onClose,
  onImportPackage,
}: ProjectLinkModalProps) {
  const [linkText, setLinkText] = useState(initialUrl);
  const [stage, setStage] = useState<ModalStage>('input');
  const [errorText, setErrorText] = useState('');
  const [statusNote, setStatusNote] = useState('');

  const [preview, setPreview] = useState<AlightLinkPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [downloadLoaded, setDownloadLoaded] = useState(0);
  const [downloadTotal, setDownloadTotal] = useState(-1);

  const [qrScanning, setQrScanning] = useState(false);
  const [qrCandidates, setQrCandidates] = useState<string[]>([]);
  const [isDraggingQr, setIsDraggingQr] = useState(false);

  const [multiScenePkg, setMultiScenePkg] = useState<UnpackedProjectPackage | null>(null);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState(0);

  const [showProxySettings, setShowProxySettings] = useState(false);
  const [proxyInput, setProxyInput] = useState(() => getSavedCustomProxyUrl());
  const [proxyRevision, setProxyRevision] = useState(0);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const qrInputRef = useRef<HTMLInputElement | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const dragDepthRef = useRef(0);

  const proxyConfig = useMemo(() => {
    void proxyRevision;
    return resolveLinkProxyConfig();
  }, [proxyRevision]);

  const parsedUrl = useMemo(() => parseProjectLink(linkText), [linkText]);
  const isAlight = Boolean(parsedUrl && isAlightShareUrl(parsedUrl));

  // Reset state whenever modal opens or initialUrl changes
  useEffect(() => {
    if (!open) {
      downloadAbortRef.current?.abort();
      downloadAbortRef.current = null;
      return;
    }
    setStage('input');
    setErrorText('');
    setStatusNote('');
    setQrCandidates([]);
    setMultiScenePkg(null);
    setSelectedSceneIdx(0);
    setDownloadLoaded(0);
    setDownloadTotal(-1);
    setProxyInput(getSavedCustomProxyUrl());
    setProxyRevision((r) => r + 1);
    if (initialUrl) {
      setLinkText(initialUrl);
    }
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(focusTimer);
  }, [open, initialUrl]);

  // Escape key closes modal (when not mid-unpack)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'unpacking') {
        downloadAbortRef.current?.abort();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stage, onClose]);

  // Debounced live preview for Alight Motion share links
  useEffect(() => {
    if (!open || !parsedUrl || !isAlight || !proxyConfig.previewEndpoint) {
      setPreview(null);
      setPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    setPreview(null);
    setPreviewLoading(true);

    const timer = window.setTimeout(() => {
      void fetchAlightLinkPreview(parsedUrl, controller.signal)
        .then((card) => {
          if (!controller.signal.aborted) {
            setPreview(card);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setPreview(null);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setPreviewLoading(false);
          }
        });
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, parsedUrl, isAlight, proxyConfig.previewEndpoint]);

  const handleScanQrBlobs = useCallback(async (blobs: Blob[]) => {
    if (blobs.length === 0) return;
    setQrScanning(true);
    setErrorText('');
    setStatusNote('');
    try {
      const foundAll: string[] = [];
      const seen = new Set<string>();
      for (const blob of blobs) {
        const links = await scanQrLinksFromImage(blob);
        for (const link of links) {
          if (!seen.has(link)) {
            seen.add(link);
            foundAll.push(link);
          }
        }
      }

      if (foundAll.length === 0) {
        setErrorText('No Alight Motion or project link QR code was detected in that image.');
        return;
      }

      if (foundAll.length === 1) {
        setLinkText(foundAll[0]!);
        setQrCandidates([]);
        setStatusNote('QR code scanned successfully.');
      } else {
        setQrCandidates(foundAll);
        setLinkText(foundAll[0]!);
        setStatusNote(`Found ${foundAll.length} links in QR image(s). Choose one below to import.`);
      }
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Failed to scan QR image.');
    } finally {
      setQrScanning(false);
    }
  }, []);

  const handlePasteButton = useCallback(async () => {
    setErrorText('');
    setStatusNote('');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
        try {
          const items = await navigator.clipboard.read();
          const imageBlobs: Blob[] = [];
          for (const item of items) {
            const imgType = item.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              imageBlobs.push(await item.getType(imgType));
            }
          }
          if (imageBlobs.length > 0) {
            await handleScanQrBlobs(imageBlobs);
            return;
          }
        } catch {
          // Clipboard image permission may not be granted; fall back to readText
        }
      }

      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setErrorText('Clipboard is empty.');
        return;
      }
      const extracted = extractProjectLinkFromText(clipText) ?? clipText.trim();
      setLinkText(extracted);
      setQrCandidates([]);
    } catch {
      setErrorText('Browser blocked clipboard access. Paste directly into the input with Ctrl+V.');
    }
  }, [handleScanQrBlobs]);

  const handleInputPaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const imageItem = items.find((item) => item.type.startsWith('image/'));
      if (imageItem) {
        const file = imageItem.getAsFile();
        if (file) {
          e.preventDefault();
          void handleScanQrBlobs([file]);
          return;
        }
      }
      // If pasting multi-line caption text containing an Alight link into input
      if (e.target === inputRef.current) {
        const pasted = e.clipboardData?.getData('text/plain') ?? '';
        if (pasted.includes('\n') || pasted.includes(' ')) {
          const extracted = extractProjectLinkFromText(pasted);
          if (extracted) {
            e.preventDefault();
            setLinkText(extracted);
            setErrorText('');
            setQrCandidates([]);
          }
        }
      }
    },
    [handleScanQrBlobs],
  );

  const handleQrFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length > 0) {
      void handleScanQrBlobs(files);
    }
  };

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingQr(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingQr(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingQr(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length > 0) {
      void handleScanQrBlobs(images);
      return;
    }
    const droppedUrl = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (droppedUrl) {
      const extracted = extractProjectLinkFromText(droppedUrl) ?? droppedUrl.trim();
      setLinkText(extracted);
      setErrorText('');
    }
  };

  const handleSaveProxy = (e: FormEvent) => {
    e.preventDefault();
    const saved = setSavedCustomProxyUrl(proxyInput);
    setProxyInput(saved);
    setProxyRevision((r) => r + 1);
    setStatusNote(
      saved
        ? `Custom link proxy saved: ${saved}`
        : 'Custom link proxy cleared (using built-in default).',
    );
    setErrorText('');
  };

  const handleStartImport = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!parsedUrl) {
      setErrorText('Enter a valid Alight Motion share link or direct HTTPS .xml / .amproj / .zip URL.');
      return;
    }

    setErrorText('');
    setStatusNote('');
    setStage('downloading');
    setDownloadLoaded(0);
    setDownloadTotal(-1);

    const controller = new AbortController();
    downloadAbortRef.current = controller;

    try {
      const downloaded = await downloadProjectFromLink(parsedUrl, {
        signal: controller.signal,
        onProgress: ({ loaded, total }) => {
          setDownloadLoaded(loaded);
          setDownloadTotal(total);
        },
      });
      downloadAbortRef.current = null;

      if (controller.signal.aborted) return;
      setStage('unpacking');

      // Yield a paint frame so the "Unpacking..." UI renders before synchronous ZIP extraction
      await new Promise((resolve) => window.setTimeout(resolve, 20));

      const sourceTitle = preview?.title
        ? `${preview.title}.amproj`
        : downloaded.fileName;
      const unpacked = unpackProjectPayload(downloaded.bytes, sourceTitle);

      // If package contains multiple scenes, let user choose which scene to open
      if (unpacked.scenes.length > 1) {
        setMultiScenePkg(unpacked);
        setSelectedSceneIdx(0);
        setStage('choose-scene');
        return;
      }

      await onImportPackage(unpacked, 0);
      onClose();
    } catch (err) {
      if (err instanceof ProjectLinkError && err.code === 'ABORTED') {
        setStage('input');
        return;
      }
      if (err instanceof ProjectLinkError && (err.code === 'PROXY_REQUIRED' || err.code === 'CORS_BLOCKED')) {
        setShowProxySettings(true);
      }
      setErrorText(err instanceof Error ? err.message : String(err));
      setStage('input');
    } finally {
      downloadAbortRef.current = null;
    }
  };

  const handleOpenChosenScene = async () => {
    if (!multiScenePkg) return;
    setStage('unpacking');
    try {
      await onImportPackage(multiScenePkg, selectedSceneIdx);
      onClose();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
      setStage('choose-scene');
    }
  };

  if (!open) return null;

  const progressFraction =
    downloadTotal > 0 ? Math.min(1, Math.max(0, downloadLoaded / downloadTotal)) : null;

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Open Project from Link or QR Code"
      onClick={() => {
        if (stage !== 'unpacking') {
          downloadAbortRef.current?.abort();
          onClose();
        }
      }}
      onPaste={handleInputPaste}
    >
      <div
        className={`wm-modal ae-link-modal ${isDraggingQr ? 'is-dragging-qr' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <input
          ref={qrInputRef}
          type="file"
          multiple
          accept="image/*"
          className="wm-hidden-input"
          onChange={handleQrFileChange}
        />

        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>
              {mode === 'import'
                ? 'Import Project from Link or QR into Workspace'
                : 'Open Project from Link or QR'}
            </h3>
            <span className="wm-modal-sub">
              {mode === 'import'
                ? 'Adds the project as a Pre-comp & shares its media assets in your current Project bin'
                : 'Alight Motion share links (alightcreative.com, alight.link) · Direct .xml / .amproj / .zip URLs'}
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            aria-label="Close Open from Link dialog"
            disabled={stage === 'unpacking'}
            onClick={() => {
              downloadAbortRef.current?.abort();
              onClose();
            }}
          >
            <CloseIcon size={13} />
          </button>
        </div>

        <div className="wm-modal-body ae-link-modal-body">
          {stage === 'input' && (
            <>
              <form className="ae-link-form" onSubmit={(e) => void handleStartImport(e)}>
                <label className="ae-link-label" htmlFor="overshoot-project-link-input">
                  Project Link
                </label>
                <div className="ae-link-input-row">
                  <input
                    id="overshoot-project-link-input"
                    ref={inputRef}
                    type="url"
                    className="wm-input ae-link-input"
                    placeholder="https://alightcreative.com/am/share/u/.../p/... or https://.../project.xml"
                    value={linkText}
                    onChange={(e) => {
                      setLinkText(e.target.value);
                      setErrorText('');
                      setStatusNote('');
                    }}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="wm-btn wm-btn-ghost"
                    onClick={() => void handlePasteButton()}
                    title="Paste link or QR code screenshot from clipboard"
                  >
                    Paste
                  </button>
                  <button
                    type="button"
                    className="wm-btn wm-btn-ghost"
                    disabled={qrScanning}
                    onClick={() => qrInputRef.current?.click()}
                    title="Scan QR code from an image file"
                  >
                    <QrCodeIcon size={13} />
                    {qrScanning ? 'Scanning…' : 'Scan QR'}
                  </button>
                </div>

                <div className="ae-link-hint-row">
                  <span>
                    Drop or Ctrl+V a QR code image anywhere here to extract links automatically.
                  </span>
                  <button
                    type="button"
                    className="ae-link-proxy-toggle"
                    onClick={() => setShowProxySettings((v) => !v)}
                  >
                    <SettingsIcon size={12} />
                    <span>
                      Proxy: {proxyConfig.mode === 'vite-dev' ? 'Local Dev' : proxyConfig.mode === 'none' ? 'Not Configured' : 'Custom'}
                    </span>
                  </button>
                </div>

                {/* Multiple QR candidates chooser */}
                {qrCandidates.length > 1 && (
                  <div className="ae-link-qr-list">
                    <div className="ae-link-qr-list-title">
                      Scanned QR Links ({qrCandidates.length})
                    </div>
                    {qrCandidates.map((candidate) => {
                      const active = linkText === candidate;
                      return (
                        <button
                          key={candidate}
                          type="button"
                          className={`ae-link-qr-option ${active ? 'is-selected' : ''}`}
                          onClick={() => {
                            setLinkText(candidate);
                            setErrorText('');
                          }}
                        >
                          <span className="ae-link-qr-check">
                            {active ? <CheckIcon size={11} /> : null}
                          </span>
                          <span className="wm-mono">{candidate}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Live Alight Motion Preview Card */}
                {isAlight && (previewLoading || preview) && (
                  <div className="ae-link-preview-card" aria-live="polite">
                    <div className="ae-link-preview-thumb">
                      {preview?.thumbnailUrl ? (
                        <img src={preview.thumbnailUrl} alt={preview.title} />
                      ) : (
                        <LinkIcon size={20} />
                      )}
                    </div>
                    <div className="ae-link-preview-meta">
                      {previewLoading && !preview ? (
                        <>
                          <div className="ae-link-preview-title">Checking Alight Motion link…</div>
                          <div className="ae-link-preview-desc">
                            Fetching package metadata &amp; thumbnail
                          </div>
                        </>
                      ) : preview ? (
                        <>
                          <div className="ae-link-preview-title">{preview.title}</div>
                          {preview.description && (
                            <div className="ae-link-preview-desc">{preview.description}</div>
                          )}
                          <div className="ae-link-preview-badges wm-mono">
                            <span className="ae-link-badge">Alight Package</span>
                            {preview.amVersion && (
                              <span className="ae-link-badge">AM {preview.amVersion}</span>
                            )}
                            {preview.maxFFVer !== undefined && (
                              <span className="ae-link-badge">FF v{preview.maxFFVer}</span>
                            )}
                          </div>
                        </>
                      ) : null}
                    </div>
                  </div>
                )}

                {/* Direct URL ready pill */}
                {parsedUrl && !isAlight && (
                  <div className="ae-link-direct-card">
                    <FolderXmlIcon size={15} />
                    <div className="ae-link-direct-meta">
                      <strong>Direct HTTPS Project URL</strong>
                      <span className="wm-mono">{parsedUrl.hostname}{parsedUrl.pathname}</span>
                    </div>
                  </div>
                )}

                {/* Static hosting proxy warning for Alight links */}
                {isAlight && proxyConfig.mode === 'none' && (
                  <div className="ae-link-notice is-warn">
                    Alight Motion links require a CORS relay proxy on static hosting (GitHub Pages).
                    Deploy <code>workers/link-proxy</code> to Cloudflare Workers and enter its URL in{' '}
                    <strong>Proxy Settings</strong> below.
                  </div>
                )}

                {statusNote && <div className="ae-link-notice is-ok">{statusNote}</div>}
                {errorText && <div className="ae-link-notice is-error">{errorText}</div>}

                <div className="ae-link-actions">
                  <button type="button" className="wm-btn wm-btn-ghost" onClick={onClose}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="wm-btn wm-btn-primary"
                    disabled={!parsedUrl || qrScanning}
                  >
                    <LinkIcon size={13} />
                    {mode === 'import' ? 'Download & Import Comp' : 'Download & Open'}
                  </button>
                </div>
              </form>

              {showProxySettings && (
                <form className="ae-link-proxy-panel" onSubmit={handleSaveProxy}>
                  <div className="ae-link-proxy-head">
                    <strong>Link Proxy Settings (Cloudflare Worker)</strong>
                    <span className="wm-mono">
                      Active: {proxyConfig.mode === 'none' ? 'None' : proxyConfig.baseUrl}
                    </span>
                  </div>
                  <p className="ae-link-proxy-desc">
                    Local dev uses the built-in Vite proxy automatically. For GitHub Pages / static builds,
                    deploy <code>workers/link-proxy</code> and paste your Worker URL here.
                  </p>
                  <div className="ae-link-input-row">
                    <input
                      type="url"
                      className="wm-input ae-link-input"
                      placeholder="https://overshoot-link-proxy.your-name.workers.dev"
                      value={proxyInput}
                      onChange={(e) => setProxyInput(e.target.value)}
                      spellCheck={false}
                    />
                    <button type="submit" className="wm-btn wm-btn-ghost">
                      Save
                    </button>
                    {proxyInput && (
                      <button
                        type="button"
                        className="wm-btn wm-btn-ghost"
                        onClick={() => {
                          setSavedCustomProxyUrl('');
                          setProxyInput('');
                          setProxyRevision((r) => r + 1);
                          setStatusNote('Custom link proxy cleared.');
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          )}

          {(stage === 'downloading' || stage === 'unpacking') && (
            <div className="ae-link-progress-panel">
              {preview && (
                <div className="ae-link-preview-card">
                  <div className="ae-link-preview-thumb">
                    {preview.thumbnailUrl ? (
                      <img src={preview.thumbnailUrl} alt={preview.title} />
                    ) : (
                      <LinkIcon size={20} />
                    )}
                  </div>
                  <div className="ae-link-preview-meta">
                    <div className="ae-link-preview-title">{preview.title}</div>
                    {preview.description && (
                      <div className="ae-link-preview-desc">{preview.description}</div>
                    )}
                  </div>
                </div>
              )}

              <div className="ae-link-progress-header">
                <strong>
                  {stage === 'downloading'
                    ? 'Downloading project package…'
                    : 'Unpacking ZIP & auto-relinking media…'}
                </strong>
                <span className="wm-mono">
                  {stage === 'downloading'
                    ? downloadTotal > 0
                      ? `${formatByteSize(downloadLoaded)} / ${formatByteSize(downloadTotal)} (${Math.round((progressFraction ?? 0) * 100)}%)`
                      : downloadLoaded > 0
                        ? formatByteSize(downloadLoaded)
                        : 'Connecting…'
                    : 'Parsing scene XML'}
                </span>
              </div>

              <div className="ae-link-progress-track">
                <div
                  className={`ae-link-progress-fill ${
                    stage === 'unpacking' || progressFraction === null ? 'is-indeterminate' : ''
                  }`}
                  style={
                    stage === 'downloading' && progressFraction !== null
                      ? { width: `${Math.round(progressFraction * 100)}%` }
                      : undefined
                  }
                />
              </div>

              <div className="ae-link-actions">
                <button
                  type="button"
                  className="wm-btn wm-btn-ghost"
                  disabled={stage === 'unpacking'}
                  onClick={() => {
                    downloadAbortRef.current?.abort();
                    setStage('input');
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {stage === 'choose-scene' && multiScenePkg && (
            <div className="ae-link-scenes-panel">
              <div className="ae-link-progress-header">
                <strong>Choose Project from Package</strong>
                <span className="wm-mono">{multiScenePkg.scenes.length} projects found</span>
              </div>
              <div className="ae-link-scene-list">
                {multiScenePkg.scenes.map((scene, idx) => {
                  const active = idx === selectedSceneIdx;
                  return (
                    <button
                      key={`${scene.fileName}-${idx}`}
                      type="button"
                      className={`ae-link-scene-row ${active ? 'is-selected' : ''}`}
                      onClick={() => setSelectedSceneIdx(idx)}
                    >
                      <div className="ae-link-scene-main">
                        <strong>{scene.title}</strong>
                        <span className="wm-mono">
                          {scene.width}×{scene.height} · {scene.fps}fps · {(scene.totalTime / 1000).toFixed(1)}s
                        </span>
                      </div>
                      <span className="ae-link-scene-counts wm-mono">
                        {scene.layerCount} layers · {scene.linkedMedia.length}/{scene.mediaCount} media
                      </span>
                    </button>
                  );
                })}
              </div>
              {errorText && <div className="ae-link-notice is-error">{errorText}</div>}
              <div className="ae-link-actions">
                <button
                  type="button"
                  className="wm-btn wm-btn-ghost"
                  onClick={() => {
                    setMultiScenePkg(null);
                    setStage('input');
                  }}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="wm-btn wm-btn-primary"
                  onClick={() => void handleOpenChosenScene()}
                >
                  {mode === 'import' ? 'Import Selected Comp' : 'Open Selected Project'}
                </button>
              </div>
            </div>
          )}
        </div>

        {isDraggingQr && (
          <div className="ae-link-qr-drop-overlay">
            <QrCodeIcon size={28} />
            <strong>Drop QR code image to extract link</strong>
          </div>
        )}
      </div>
    </div>
  );
}
