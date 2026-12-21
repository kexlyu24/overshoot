import { useEffect, useRef, useState, type RefObject } from 'react';
import type { AmProject } from '@web-motion/am-core';
import type { AmSceneRenderer } from '@web-motion/am-render';
import {
  computeScaledDimensions,
  exportProjectToMp4,
  isWebCodecsMp4Supported,
  resolveProjectBaseDimensions,
  type Mp4BitrateMode,
  type Mp4ExportProgress,
} from '../export/mp4Exporter.js';

export interface ExportPanelProps {
  open: boolean;
  project: AmProject | null;
  rawXml: string | null;
  fileName: string;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  rendererRef: RefObject<AmSceneRenderer | null>;
  currentTimeMs: number;
  onClose: () => void;
  onRecordingChange: (recording: boolean) => void;
  onSeek: (timeMs: number) => void;
  onSerializeXml?: (project: AmProject) => string;
}

type ResolutionPreset = 'original' | '2160' | '1440' | '1080' | '720' | '540';
type FpsPreset = 'project' | '60' | '30' | '24';
type QualityPreset = 'master' | 'ultra' | 'high' | 'standard' | 'compact' | 'custom';
type EncoderPreset = 'prefer-hardware' | 'prefer-software';

const RESOLUTION_PRESETS: ReadonlyArray<{
  value: ResolutionPreset;
  label: string;
  targetShortSide: number | null;
}> = [
  { value: 'original', label: 'Original', targetShortSide: null },
  { value: '2160', label: '4K (2160p)', targetShortSide: 2160 },
  { value: '1440', label: '2K (1440p)', targetShortSide: 1440 },
  { value: '1080', label: '1080p', targetShortSide: 1080 },
  { value: '720', label: '720p', targetShortSide: 720 },
  { value: '540', label: '540p', targetShortSide: 540 },
];

const QUALITY_PRESETS: Record<
  Exclude<QualityPreset, 'custom'>,
  { label: string; bitrate: number; mbpsLabel: string }
> = {
  master: { label: 'Master (50 Mbps)', bitrate: 50_000_000, mbpsLabel: '50 Mbps' },
  ultra: { label: 'Ultra (35 Mbps)', bitrate: 35_000_000, mbpsLabel: '35 Mbps' },
  high: { label: 'High (20 Mbps)', bitrate: 20_000_000, mbpsLabel: '20 Mbps' },
  standard: { label: 'Standard (12 Mbps)', bitrate: 12_000_000, mbpsLabel: '12 Mbps' },
  compact: { label: 'Compact (6 Mbps)', bitrate: 6_000_000, mbpsLabel: '6 Mbps' },
};

function getTargetShortSide(preset: ResolutionPreset): number | null {
  switch (preset) {
    case '2160':
      return 2160;
    case '1440':
      return 1440;
    case '1080':
      return 1080;
    case '720':
      return 720;
    case '540':
      return 540;
    case 'original':
    default:
      return null;
  }
}

function clampCustomMbps(raw: number): number {
  if (!Number.isFinite(raw)) return 25;
  return Math.max(1, Math.min(150, Math.round(raw)));
}

function formatEtaShort(etaMs: number | null): string | null {
  if (etaMs === null || !Number.isFinite(etaMs) || etaMs < 0) return null;
  const totalSec = Math.max(0, Math.ceil(etaMs / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${secs}s`;
}

function formatElapsedTime(elapsedMs: number): string {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return '0.0s';
  if (elapsedMs < 60_000) return `${(elapsedMs / 1000).toFixed(1)}s`;
  const mins = Math.floor(elapsedMs / 60_000);
  const secs = ((elapsedMs % 60_000) / 1000).toFixed(1);
  return `${mins}m ${secs}s`;
}

function formatMp4PhaseLabel(progress: Mp4ExportProgress | null): string {
  if (!progress) return 'Preparing…';
  switch (progress.phase) {
    case 'preparing':
      return 'Preparing…';
    case 'video': {
      const pct = Math.round(progress.percent);
      const eta = formatEtaShort(progress.etaMs);
      const base = `Rendering Frame ${progress.frame} / ${progress.totalFrames} (${pct}%)`;
      return eta !== null ? `${base} · ETA ${eta}` : base;
    }
    case 'audio':
      return 'Encoding AAC Audio…';
    case 'muxing':
      return 'Muxing MP4…';
    case 'patching':
      return 'Applying TikTok Quality Compress Bypass…';
    case 'done':
      return 'Muxing MP4…';
  }
}

function makeSafeSlug(name: string): string {
  const cleaned = name
    .replace(/\.xml$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'web-motion-project';
}

function triggerDownloadUrl(url: string, downloadName: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function triggerBlobDownload(blob: Blob, downloadName: string): void {
  const url = URL.createObjectURL(blob);
  triggerDownloadUrl(url, downloadName);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function pickSupportedWebmMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

export function ExportPanel({
  open,
  project,
  rawXml,
  fileName,
  canvasRef,
  rendererRef,
  currentTimeMs,
  onClose,
  onRecordingChange,
  onSeek,
  onSerializeXml,
}: ExportPanelProps) {
  const [resolutionPreset, setResolutionPreset] = useState<ResolutionPreset>('1080');
  const [fpsPreset, setFpsPreset] = useState<FpsPreset>('project');
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>('high');
  const [customBitrateMbps, setCustomBitrateMbps] = useState<number>(25);
  const [bitrateMode, setBitrateMode] = useState<Mp4BitrateMode>('variable');
  const [encoderPreset, setEncoderPreset] = useState<EncoderPreset>('prefer-hardware');
  const [includeAudio, setIncludeAudio] = useState(true);
  const [tiktokQualityBypass, setTiktokQualityBypass] = useState(true);
  const [isExportingMp4, setIsExportingMp4] = useState(false);
  const [mp4Progress, setMp4Progress] = useState<Mp4ExportProgress | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [progress, setProgress] = useState(0);
  const [recordTimeMs, setRecordTimeMs] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const rafIdRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cancelledRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  const cleanupRecording = () => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    recorderRef.current = null;
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRef.current = true;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore cleanup stop errors
        }
      }
      cleanupRecording();
      onRecordingChange(false);
    };
  }, [onRecordingChange]);

  if (!open) return null;

  const isExporting = isExportingMp4 || isRecording;
  const webCodecsSupported = isWebCodecsMp4Supported();
  const baseName = makeSafeSlug(project?.scene.title || fileName || 'web-motion');
  const fps = project?.scene.fps && project.scene.fps > 0 ? project.scene.fps : 60;
  const totalTime = project?.scene.totalTime && project.scene.totalTime > 0 ? project.scene.totalTime : 0;
  const currentFrame = Math.max(0, Math.floor((currentTimeMs / 1000) * fps));

  const resolvedFps = fpsPreset === 'project' ? fps : Number(fpsPreset);
  const baseDims = project ? resolveProjectBaseDimensions(project.scene) : null;
  const selectedDims = baseDims
    ? computeScaledDimensions(
        baseDims.width,
        baseDims.height,
        getTargetShortSide(resolutionPreset),
        true,
      )
    : null;
  const resolvedBitrate =
    qualityPreset === 'custom'
      ? clampCustomMbps(customBitrateMbps) * 1_000_000
      : QUALITY_PRESETS[qualityPreset].bitrate;
  const resolvedBitrateLabel =
    qualityPreset === 'custom'
      ? `${clampCustomMbps(customBitrateMbps)} Mbps`
      : QUALITY_PRESETS[qualityPreset].mbpsLabel;
  const resolvedRateControlShort = bitrateMode === 'constant' ? 'CBR' : 'VBR';
  const resolutionOptions = RESOLUTION_PRESETS.map((preset) => {
    if (!baseDims) {
      return { value: preset.value, label: preset.label };
    }
    const dims = computeScaledDimensions(
      baseDims.width,
      baseDims.height,
      preset.targetShortSide,
      true,
    );
    return {
      value: preset.value,
      label: `${preset.label} (${dims.width}×${dims.height})`,
    };
  });
  const estimatedMp4Frames =
    totalTime > 0 ? Math.max(1, Math.ceil((totalTime / 1000) * resolvedFps)) : 0;

  const handleCancelMp4Export = () => {
    abortControllerRef.current?.abort();
  };

  const handleExportMp4 = async () => {
    if (isExporting) return;
    setErrorMessage('');
    setStatusMessage('');

    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer || !project || totalTime <= 0) {
      setErrorMessage('Load a project with a positive duration to export MP4 video.');
      return;
    }
    if (!webCodecsSupported) {
      setErrorMessage(
        'WebCodecs MP4 export is not supported in this browser. Use the WebM fallback below.',
      );
      return;
    }

    const restoreTimeMs = currentTimeMs;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const exportBase = resolveProjectBaseDimensions(project.scene);
    const dims = computeScaledDimensions(
      exportBase.width,
      exportBase.height,
      getTargetShortSide(resolutionPreset),
      true,
    );
    const targetFps = fpsPreset === 'project' ? fps : Number(fpsPreset);
    const videoBitrate = resolvedBitrate;

    setIsExportingMp4(true);
    setMp4Progress({
      phase: 'preparing',
      frame: 0,
      totalFrames: Math.max(1, Math.ceil((totalTime / 1000) * targetFps)),
      percent: 0,
      elapsedMs: 0,
      etaMs: null,
      message: 'Preparing…',
    });
    onRecordingChange(true);

    try {
      const result = await exportProjectToMp4({
        project,
        canvas,
        renderer,
        width: dims.width,
        height: dims.height,
        fps: targetFps,
        videoBitrate,
        bitrateMode,
        hardwareAcceleration: encoderPreset,
        includeAudio: includeAudio || tiktokQualityBypass,
        tiktokQualityBypass,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (mountedRef.current) {
            setMp4Progress(nextProgress);
          }
        },
      });

      if (!mountedRef.current) return;

      const outName = `${baseName}.mp4`;
      triggerBlobDownload(result.blob, outName);

      const sizeMb = (result.blob.size / (1024 * 1024)).toFixed(2);
      const audioLabel = result.hasAudio ? 'with AAC audio' : 'video only';
      const rateModeLabel = result.bitrateMode === 'constant' ? 'CBR' : 'VBR';
      const bypassLabel = result.tiktokQualityBypassApplied ? ' · TikTok quality bypass' : '';
      const elapsedLabel = formatElapsedTime(result.elapsedMs);
      setStatusMessage(
        `Exported ${outName} (${sizeMb} MB · ${result.videoCodec} ${rateModeLabel} · ${result.width}×${result.height} @ ${result.fps} fps · ${audioLabel}${bypassLabel} · ${elapsedLabel}).`,
      );
    } catch (err) {
      if (!mountedRef.current) return;
      const isAbort =
        controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      if (isAbort) {
        setStatusMessage('MP4 export cancelled.');
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to export MP4 video.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (mountedRef.current) {
        setIsExportingMp4(false);
        setMp4Progress(null);
      }
      onRecordingChange(false);
      try {
        renderer.renderFrame(restoreTimeMs);
      } catch {
        // ignore preview restore errors
      }
      onSeek(restoreTimeMs);
    }
  };

  const handleSnapshotPng = () => {
    if (isExporting) return;
    setErrorMessage('');
    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !project) {
      setErrorMessage('Load a project before capturing a PNG snapshot.');
      return;
    }
    try {
      const snapDims = resolveProjectBaseDimensions(project.scene);
      renderer?.renderFrame(currentTimeMs, {
        width: snapDims.width,
        height: snapDims.height,
        suppressCheckerboard: true,
      });
      const dataUrl = canvas.toDataURL('image/png');
      const outName = `${baseName}-frame-${currentFrame}.png`;
      triggerDownloadUrl(dataUrl, outName);
      setStatusMessage(`Downloaded PNG snapshot (${outName} · ${snapDims.width}×${snapDims.height}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to capture PNG snapshot.');
    } finally {
      try {
        renderer?.renderFrame(currentTimeMs);
      } catch {
        // ignore preview restore errors
      }
    }
  };

  const handleCancelRecording = () => {
    cancelledRef.current = true;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // ignore stop errors
      }
    } else {
      cleanupRecording();
      setIsRecording(false);
      onRecordingChange(false);
    }
    setStatusMessage('WebM recording cancelled.');
  };

  const handleRecordWebm = () => {
    if (isExporting) return;
    setErrorMessage('');
    setStatusMessage('');

    const canvas = canvasRef.current;
    const renderer = rendererRef.current;
    if (!canvas || !renderer || !project || totalTime <= 0) {
      setErrorMessage('Load a project with a positive duration to record WebM video.');
      return;
    }
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      setErrorMessage('MediaRecorder or canvas.captureStream() is not supported in this browser.');
      return;
    }

    const mimeType = pickSupportedWebmMime();
    const chunks: BlobPart[] = [];
    // The live preview renders at the on-screen size; record at the composition size.
    const recordDims = resolveProjectBaseDimensions(project.scene);
    const recordOptions = { width: recordDims.width, height: recordDims.height, suppressCheckerboard: true };
    renderer.renderFrame(currentTimeMs, recordOptions);
    const stream = canvas.captureStream(fps);
    streamRef.current = stream;

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 })
        : new MediaRecorder(stream);
    } catch (err) {
      cleanupRecording();
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start MediaRecorder.');
      return;
    }

    recorderRef.current = recorder;
    cancelledRef.current = false;
    setIsRecording(true);
    setProgress(0);
    setRecordTimeMs(0);
    onRecordingChange(true);

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      cleanupRecording();
      setIsRecording(false);
      onRecordingChange(false);
      setErrorMessage('MediaRecorder encountered an encoding error.');
    };

    recorder.onstop = () => {
      const wasCancelled = cancelledRef.current;
      cleanupRecording();
      setIsRecording(false);
      onRecordingChange(false);

      if (!wasCancelled && chunks.length > 0) {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        const outName = `${baseName}.webm`;
        triggerBlobDownload(blob, outName);
        const sizeMb = (blob.size / (1024 * 1024)).toFixed(2);
        setStatusMessage(`Exported ${outName} (${sizeMb} MB).`);
      }

      // Restore playhead preview at user's previous time
      renderer.renderFrame(currentTimeMs);
    };

    const startWallMs = performance.now();
    onSeek(0);
    renderer.renderFrame(0, recordOptions);
    recorder.start(250);

    const step = (now: number) => {
      if (cancelledRef.current) return;
      const elapsed = Math.min(totalTime, Math.max(0, now - startWallMs));
      renderer.renderFrame(elapsed, recordOptions);
      setRecordTimeMs(Math.round(elapsed));
      setProgress(Math.min(100, (elapsed / totalTime) * 100));

      if (elapsed >= totalTime) {
        onSeek(totalTime);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      rafIdRef.current = requestAnimationFrame(step);
    };

    rafIdRef.current = requestAnimationFrame(step);
  };

  const handleSaveXml = () => {
    if (isExporting) return;
    setErrorMessage('');
    if (!project) {
      setErrorMessage('Load a project before exporting XML.');
      return;
    }
    const xmlOutput = onSerializeXml ? onSerializeXml(project) : rawXml;
    if (!xmlOutput) {
      setErrorMessage('No XML source is available to export.');
      return;
    }
    const blob = new Blob([xmlOutput], { type: 'application/xml;charset=utf-8' });
    const outName = `${baseName}.xml`;
    triggerBlobDownload(blob, outName);
    setStatusMessage(`Saved XML project (${outName}).`);
  };

  const mp4ControlsDisabled = isExporting || !webCodecsSupported;
  const mp4SelectStyle = {
    width: '100%',
    background: 'var(--bg-root)',
    opacity: mp4ControlsDisabled ? 0.5 : 1,
    cursor: mp4ControlsDisabled ? 'not-allowed' : 'pointer',
  } as const;
  const mp4Percent = Math.min(100, Math.max(0, mp4Progress?.percent ?? 0));

  return (
    <div
      className="wm-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Export Project"
      onClick={() => {
        if (!isExporting) onClose();
      }}
    >
      <div
        className="wm-modal wm-modal-sm"
        style={{ width: 'min(540px, 100%)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wm-modal-header">
          <div className="wm-modal-title-group">
            <h3>Export</h3>
            <span className="wm-modal-sub wm-mono">
              {project
                ? `${project.scene.width}×${project.scene.height} · ${fps} fps · ${(totalTime / 1000).toFixed(2)}s`
                : 'No project loaded'}
            </span>
          </div>
          <button
            type="button"
            className="wm-icon-btn"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close export panel"
          >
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
          {/* Featured Primary Card: Export MP4 Video (Frame-Accurate WebCodecs) */}
          <div
            className="wm-export-card"
            style={{
              borderColor: 'rgba(20, 216, 163, 0.35)',
              background:
                'linear-gradient(180deg, rgba(20, 216, 163, 0.08) 0%, var(--bg-elevated) 55%)',
            }}
          >
            <div className="wm-export-card-top">
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '7px',
                    flexWrap: 'wrap',
                    marginBottom: '3px',
                  }}
                >
                  <h4 style={{ margin: 0 }}>Export MP4 Video</h4>
                  <span className="wm-status-badge status-linked">Frame-Accurate WebCodecs</span>
                </div>
                <p>
                  Offline native-resolution H.264 MP4 render (
                  <span className="wm-mono">
                    {selectedDims ? `${selectedDims.width}×${selectedDims.height}` : '—'}
                  </span>{' '}
                  · <span className="wm-mono">{resolvedFps} fps</span> ·{' '}
                  <span className="wm-mono">
                    {resolvedBitrateLabel} {resolvedRateControlShort}
                  </span>
                  ) with deterministic frame stepping and optional AAC audio.
                </p>
              </div>
              {isExportingMp4 ? (
                <button
                  type="button"
                  className="wm-btn wm-btn-danger"
                  onClick={handleCancelMp4Export}
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  className="wm-btn wm-btn-primary"
                  disabled={!project || totalTime <= 0 || isExporting || !webCodecsSupported}
                  onClick={() => void handleExportMp4()}
                >
                  Export MP4
                </button>
              )}
            </div>

            {/* Compact MP4 export settings */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '8px',
                alignItems: 'flex-end',
              }}
            >
              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  flex: '1.35 1 155px',
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  Resolution
                </span>
                <select
                  className="wm-speed-select"
                  style={mp4SelectStyle}
                  aria-label="MP4 resolution preset"
                  value={resolutionPreset}
                  disabled={mp4ControlsDisabled}
                  onChange={(e) => setResolutionPreset(e.target.value as ResolutionPreset)}
                >
                  {resolutionOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  flex: '0.9 1 105px',
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  FPS
                </span>
                <select
                  className="wm-speed-select"
                  style={mp4SelectStyle}
                  aria-label="MP4 frame rate"
                  value={fpsPreset}
                  disabled={mp4ControlsDisabled}
                  onChange={(e) => setFpsPreset(e.target.value as FpsPreset)}
                >
                  <option value="project">{project ? `Project (${fps} fps)` : 'Project FPS'}</option>
                  <option value="60">60 fps</option>
                  <option value="30">30 fps</option>
                  <option value="24">24 fps</option>
                </select>
              </label>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  flex: '1.1 1 130px',
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  Quality
                </span>
                <select
                  className="wm-speed-select"
                  style={mp4SelectStyle}
                  aria-label="MP4 quality bitrate"
                  value={qualityPreset}
                  disabled={mp4ControlsDisabled}
                  onChange={(e) => setQualityPreset(e.target.value as QualityPreset)}
                >
                  <option value="master">{QUALITY_PRESETS.master.label}</option>
                  <option value="ultra">{QUALITY_PRESETS.ultra.label}</option>
                  <option value="high">{QUALITY_PRESETS.high.label}</option>
                  <option value="standard">{QUALITY_PRESETS.standard.label}</option>
                  <option value="compact">{QUALITY_PRESETS.compact.label}</option>
                  <option value="custom">Custom Mbps…</option>
                </select>
              </label>

              {qualityPreset === 'custom' && (
                <label
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '3px',
                    flex: '0.75 1 88px',
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 600,
                      color: 'var(--text-secondary)',
                      letterSpacing: '0.02em',
                    }}
                  >
                    Mbps
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={150}
                    step={1}
                    aria-label="Custom MP4 bitrate in Mbps"
                    className="wm-speed-select wm-mono"
                    style={mp4SelectStyle}
                    value={customBitrateMbps}
                    disabled={mp4ControlsDisabled}
                    onChange={(e) => setCustomBitrateMbps(clampCustomMbps(Number(e.target.value)))}
                  />
                </label>
              )}

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  flex: '1 1 118px',
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  Bitrate Mode
                </span>
                <select
                  className="wm-speed-select"
                  style={mp4SelectStyle}
                  aria-label="MP4 bitrate control mode"
                  value={bitrateMode}
                  disabled={mp4ControlsDisabled}
                  onChange={(e) => setBitrateMode(e.target.value as Mp4BitrateMode)}
                >
                  <option value="variable">VBR (Variable)</option>
                  <option value="constant">CBR (Constant)</option>
                </select>
              </label>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '3px',
                  flex: '1.1 1 130px',
                  minWidth: 0,
                }}
              >
                <span
                  style={{
                    fontSize: '10.5px',
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  Encoder
                </span>
                <select
                  className="wm-speed-select"
                  style={mp4SelectStyle}
                  aria-label="MP4 encoder preference"
                  value={encoderPreset}
                  disabled={mp4ControlsDisabled}
                  onChange={(e) => setEncoderPreset(e.target.value as EncoderPreset)}
                >
                  <option value="prefer-hardware">Hardware (Fast)</option>
                  <option value="prefer-software">Software (Sharper)</option>
                </select>
              </label>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                }}
              >
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    fontSize: '11.5px',
                    color:
                      mp4ControlsDisabled || tiktokQualityBypass
                        ? 'var(--text-muted)'
                        : 'var(--text-secondary)',
                    cursor:
                      mp4ControlsDisabled || tiktokQualityBypass ? 'not-allowed' : 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeAudio || tiktokQualityBypass}
                    disabled={mp4ControlsDisabled || tiktokQualityBypass}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                    style={{
                      accentColor: 'var(--accent)',
                      width: '13px',
                      height: '13px',
                      margin: 0,
                      cursor:
                        mp4ControlsDisabled || tiktokQualityBypass ? 'not-allowed' : 'pointer',
                    }}
                  />
                  <span>
                    Include Audio (AAC)
                    {tiktokQualityBypass ? ' (required for bypass)' : ''}
                  </span>
                </label>

                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '7px',
                    fontSize: '11.5px',
                    color: mp4ControlsDisabled ? 'var(--text-muted)' : 'var(--text-secondary)',
                    cursor: mp4ControlsDisabled ? 'not-allowed' : 'pointer',
                    userSelect: 'none',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={tiktokQualityBypass}
                    disabled={mp4ControlsDisabled}
                    onChange={(e) => setTiktokQualityBypass(e.target.checked)}
                    style={{
                      accentColor: 'var(--accent)',
                      width: '13px',
                      height: '13px',
                      margin: 0,
                      cursor: mp4ControlsDisabled ? 'not-allowed' : 'pointer',
                    }}
                  />
                  <span>TikTok Quality Compress Bypass</span>
                </label>
              </div>

              {project && totalTime > 0 && (
                <span className="wm-mono" style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
                  {estimatedMp4Frames} frames · {(totalTime / 1000).toFixed(2)}s
                </span>
              )}
            </div>

            {!webCodecsSupported && (
              <div
                style={{
                  padding: '8px 10px',
                  borderRadius: '6px',
                  background: 'var(--amber-dim)',
                  border: '1px solid rgba(245, 158, 11, 0.32)',
                  color: '#fcd34d',
                  fontSize: '11.5px',
                  lineHeight: 1.4,
                }}
              >
                WebCodecs MP4 export requires <span className="wm-mono">VideoEncoder</span> support
                (available in Chromium/Chrome, Edge, and Safari 16.4+). Use the{' '}
                <strong>Record WebM Video (MediaRecorder fallback)</strong> card below instead.
              </div>
            )}

            {isExportingMp4 && (
              <div className="wm-progress-wrap">
                <div className="wm-progress-track">
                  <div className="wm-progress-fill" style={{ width: `${mp4Percent.toFixed(1)}%` }} />
                </div>
                <div className="wm-progress-meta wm-mono">
                  <span>{formatMp4PhaseLabel(mp4Progress)}</span>
                  <span>{formatElapsedTime(mp4Progress?.elapsedMs ?? 0)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Snapshot PNG */}
          <div className="wm-export-card">
            <div className="wm-export-card-top">
              <div>
                <h4>Snapshot PNG</h4>
                <p>
                  Download the current WebGL2 frame (<span className="wm-mono">Frame {currentFrame}</span>)
                  at native project resolution.
                </p>
              </div>
              <button
                type="button"
                className="wm-btn wm-btn-accent-outline"
                disabled={!project || isExporting}
                onClick={handleSnapshotPng}
              >
                Save PNG
              </button>
            </div>
          </div>

          {/* Record WebM Video (MediaRecorder fallback) */}
          <div className="wm-export-card">
            <div className="wm-export-card-top">
              <div>
                <h4>Record WebM Video (MediaRecorder fallback)</h4>
                <p>
                  Captures <span className="wm-mono">canvas.captureStream({fps})</span> from{' '}
                  <span className="wm-mono">0ms</span> to{' '}
                  <span className="wm-mono">{totalTime}ms</span> via MediaRecorder.
                </p>
              </div>
              {isRecording ? (
                <button
                  type="button"
                  className="wm-btn wm-btn-danger"
                  onClick={handleCancelRecording}
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  className="wm-btn wm-btn-cyan"
                  disabled={!project || totalTime <= 0 || isExporting}
                  onClick={handleRecordWebm}
                >
                  Record WebM
                </button>
              )}
            </div>

            {isRecording && (
              <div className="wm-progress-wrap">
                <div className="wm-progress-track">
                  <div className="wm-progress-fill" style={{ width: `${progress.toFixed(1)}%` }} />
                </div>
                <div className="wm-progress-meta wm-mono">
                  <span>Recording… {progress.toFixed(0)}%</span>
                  <span>
                    {(recordTimeMs / 1000).toFixed(2)}s / {(totalTime / 1000).toFixed(2)}s
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Save XML */}
          <div className="wm-export-card">
            <div className="wm-export-card-top">
              <div>
                <h4>Save Project XML</h4>
                <p>
                  {onSerializeXml
                    ? 'Serialize the current Alight Motion project to a clean XML file.'
                    : 'Export the loaded Alight Motion XML project document.'}
                </p>
              </div>
              <button
                type="button"
                className="wm-btn"
                disabled={!project || (!onSerializeXml && !rawXml) || isExporting}
                onClick={handleSaveXml}
              >
                Save XML
              </button>
            </div>
          </div>

          {statusMessage && <div className="wm-export-note">{statusMessage}</div>}
          {errorMessage && <div className="wm-export-err">{errorMessage}</div>}
        </div>
      </div>
    </div>
  );
}
