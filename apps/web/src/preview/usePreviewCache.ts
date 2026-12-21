import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { serializeProject, timeFromFrameNumber, type AmProject } from '@web-motion/am-core';
import type { AmSceneRenderer, MediaAssetEntry } from '@web-motion/am-render';
import {
  RAM_PREVIEW_SCALES,
  RamPreviewStore,
  buildRamPreview,
  frameRanges,
  loadRamPreviewSettings,
  ramPreviewFrameAt,
  ramPreviewFrameCount,
  saveRamPreviewSettings,
  type RamPreviewBuildStatus,
  type RamPreviewDiskTarget,
  type RamPreviewSettings,
  type RamPreviewStatus,
} from './ramPreview.js';
import {
  DiskFrameCache,
  compositionCacheKey,
  decodeFrame,
  encodeFrame,
  openOpfsDiskBackend,
} from './diskCache.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;
/** How long the editor must sit still before background caching starts. */
const IDLE_DELAY_MS = 2500;
/** Frames decoded from disk ahead of the playhead during playback. */
const PREFETCH_FRAMES = 60;
/** Disk frames decoded concurrently per prefetch step. */
const PREFETCH_PARALLEL = 12;

export function sceneFphs(project: AmProject): number {
  return project.scene.fphs > 0 ? project.scene.fphs : Math.round((project.scene.fps || 60) * 100);
}

/**
 * True when a visible layer of the composition (or a pre-comp inside it) shows a linked video.
 * Caching such a frame needs an exact video seek (100–300 ms for HD/2K H.264), far slower than
 * playback, so playback must not hold on those frames.
 */
export function usesLinkedVideo(project: AmProject, media: readonly MediaAssetEntry[]): boolean {
  const videos = new Set(media.filter((m) => m.kind === 'video' && m.status === 'linked').map((m) => m.uri));
  if (!videos.size) return false;
  const walk = (proj: AmProject): boolean =>
    proj.layers.some((layer) => {
      if (layer.hidden || layer.tag === 'audio') return false;
      if (layer.nestedScene) return walk(layer.nestedScene);
      const uri = layer.fillVideo ?? layer.fillImage ?? layer.src;
      return Boolean(uri && videos.has(uri));
    });
  return walk(project);
}

/**
 * Visibility overrides that actually change what the composition shows: an override equal to the
 * layer's own `hidden` flag (e.g. hide then show again) renders the same frames as no override.
 */
export function effectiveVisibilityOverrides(
  proj: AmProject | null,
  overrides: Record<string, boolean>,
): Record<string, boolean> {
  if (!proj) return {};
  const base = new Map<string, boolean>();
  const walk = (scene: AmProject) => {
    for (const layer of scene.layers) {
      base.set(layer.id, Boolean(layer.hidden));
      if (layer.nestedScene) walk(layer.nestedScene);
    }
  };
  walk(proj);
  const out: Record<string, boolean> = {};
  for (const [id, hidden] of Object.entries(overrides)) {
    if (base.has(id) && base.get(id) !== hidden) out[id] = hidden;
  }
  return out;
}

export interface PreviewCacheDeps {
  rendererRef: MutableRefObject<AmSceneRenderer | null>;
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  activeProjectRef: MutableRefObject<AmProject | null>;
  currentTimeRef: MutableRefObject<number>;
  isPlayingRef: MutableRefObject<boolean>;
  isRecordingRef: MutableRefObject<boolean>;
  checkerboardRef: MutableRefObject<boolean>;
  hiddenOverridesRef: MutableRefObject<Record<string, boolean>>;
  /** Renders the playhead frame live (App's renderAtTime). */
  renderAtTimeRef: MutableRefObject<(timeMs: number, playing: boolean) => void>;
  project: AmProject | null;
  activeProject: AmProject | null;
  isPlaying: boolean;
  isRecording: boolean;
  exportOpen: boolean;
  editorVisible: boolean;
  currentTimeMs: number;
  hiddenOverrides: Record<string, boolean>;
  checkerboard: boolean;
  mediaAssets: MediaAssetEntry[];
  startPlaybackFromStart: () => void;
  stopPlayback: () => void;
  showToast: (message: string) => void;
}

type BuildMode = 'ram' | 'idle';

/**
 * After Effects-style preview caching for the editor: explicit RAM Preview, a per-composition RAM
 * cache, a disk cache (OPFS) that survives reloads, disk prefetch during playback, and background
 * caching while the editor is idle.
 */
export function usePreviewCache(deps: PreviewCacheDeps) {
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const [settings, setSettings] = useState<RamPreviewSettings>(loadRamPreviewSettings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [status, setStatus] = useState<RamPreviewStatus | null>(null);
  const [diskSupported, setDiskSupported] = useState<boolean | null>(null);
  const [diskReady, setDiskReady] = useState(false);
  const [diskRevision, setDiskRevision] = useState(0);
  const [envKey, setEnvKey] = useState('');

  const storeRef = useRef<RamPreviewStore<AmProject> | null>(null);
  const diskRef = useRef<DiskFrameCache | null>(null);
  const buildRef = useRef<{ controller: AbortController; mode: BuildMode; done: Promise<void> } | null>(null);
  /** Set when caching while playing has to stop (RAM full, render error): the rest plays live. */
  const playLiveRef = useRef(false);
  const activeDiskRef = useRef<{ proj: AmProject; key: string; frames: ReadonlySet<number> } | null>(null);
  const diskKeyMemo = useRef(new WeakMap<AmProject, { env: string; key: Promise<string> }>());
  /** Disk keys written this session -> resource revision and key inputs they were written under. */
  const sessionDiskKeys = useRef(new Map<string, { resources: number; env: string; proj: AmProject }>());
  const envKeyRef = useRef('');

  const getStore = useCallback((): RamPreviewStore<AmProject> => {
    if (!storeRef.current) storeRef.current = new RamPreviewStore<AmProject>(settingsRef.current.budgetMb * MB);
    return storeRef.current;
  }, []);

  const refreshStatus = useCallback(() => {
    const proj = depsRef.current.activeProjectRef.current;
    if (!proj) {
      setStatus(null);
      return;
    }
    const fphs = sceneFphs(proj);
    const cache = storeRef.current?.get(proj);
    const disk = activeDiskRef.current?.proj === proj ? activeDiskRef.current : null;
    const ramFrames = cache ? Array.from(cache.frameNumbers()) : [];
    const diskOnly = disk ? Array.from(disk.frames).filter((frame) => !cache?.has(frame)) : [];
    setStatus({
      building: buildRef.current?.mode ?? false,
      cachedFrames: ramFrames.length,
      diskFrames: disk?.frames.size ?? 0,
      totalFrames: ramPreviewFrameCount(proj.scene.totalTime, fphs),
      usedBytes: storeRef.current?.totalBytes ?? 0,
      budgetBytes: settingsRef.current.budgetMb * MB,
      diskUsedBytes: diskRef.current?.usedBytes ?? 0,
      ranges: frameRanges(ramFrames, fphs),
      diskRanges: frameRanges(diskOnly, fphs),
    });
  }, []);

  /** Everything besides the composition itself that goes into its disk key. */
  const diskEnv = useCallback((proj: AmProject | null) => {
    const d = depsRef.current;
    const media = (d.rendererRef.current?.getMediaAssets() ?? [])
      .map((e) => [e.uri, e.status, e.kind, e.width, e.height, e.durationMs ?? '', e.fileName ?? ''].join('|'))
      .sort()
      .join('\n');
    const hidden = effectiveVisibilityOverrides(proj, d.hiddenOverridesRef.current);
    const resolution = settingsRef.current.resolution;
    const checkerboard = d.checkerboardRef.current;
    return { resolution, checkerboard, hidden, media, signature: JSON.stringify([resolution, checkerboard, hidden, media]) };
  }, []);

  /** Drops cached frames when the render environment (visibility, checkerboard, media, fonts, resolution) changed. */
  const checkEnv = useCallback(
    (renderer: AmSceneRenderer) => {
      const revision = renderer.getContentRevision();
      const key = `${revision}:${settingsRef.current.resolution}`;
      if (key === envKeyRef.current) return;
      envKeyRef.current = key;
      storeRef.current?.sync(key);
      // A resource changed that the disk key can't see (a font finished loading, a file relinked under
      // the same name): frames written this session before it would come back wrong after a reload.
      const resources = renderer.getResourceRevision();
      for (const [diskKey, written] of sessionDiskKeys.current) {
        if (written.resources === resources || written.env !== diskEnv(written.proj).signature) continue;
        sessionDiskKeys.current.delete(diskKey);
        void diskRef.current?.deleteKey(diskKey).catch(() => {});
      }
      setEnvKey(key);
    },
    [diskEnv],
  );

  const diskKeyFor = useCallback((proj: AmProject): Promise<string> => {
    const { resolution, checkerboard, hidden, media, signature: env } = diskEnv(proj);
    const memo = diskKeyMemo.current.get(proj);
    if (memo && memo.env === env) return memo.key;
    const key = compositionCacheKey({
      compositionXml: serializeProject(proj),
      resolution,
      checkerboard,
      hiddenLayers: hidden,
      mediaSignature: media,
    });
    diskKeyMemo.current.set(proj, { env, key });
    return key;
  }, [diskEnv]);

  const abortBuild = useCallback(() => {
    buildRef.current?.controller.abort();
  }, []);

  /** Called by the editor before every interactive render: it takes the canvas back from any build. */
  const beforeRender = useCallback(
    (renderer: AmSceneRenderer) => {
      abortBuild();
      checkEnv(renderer);
    },
    [abortBuild, checkEnv],
  );

  const cachedFrame = useCallback((proj: AmProject, frame: number): ImageBitmap | undefined => {
    return storeRef.current?.get(proj)?.get(frame);
  }, []);

  const runBuild = useCallback(
    async (mode: BuildMode) => {
      const running = buildRef.current;
      if (running) {
        if (mode === 'idle') return;
        running.controller.abort();
        // Pressing RAM Preview again while it builds cancels it, like After Effects.
        if (running.mode === 'ram') return;
        // An idle build yields to the explicit preview.
        await running.done;
      }
      const d = depsRef.current;
      const renderer = d.rendererRef.current;
      const proj = d.activeProjectRef.current;
      const canvas = d.canvasRef.current;
      if (!renderer || !proj || !canvas || d.isRecordingRef.current || d.exportOpen) return;
      if (proj.scene.totalTime <= 0 || (mode === 'idle' && d.isPlayingRef.current)) return;
      if (mode === 'ram') d.stopPlayback();

      const controller = new AbortController();
      let finish = () => {};
      const done = new Promise<void>((resolve) => {
        finish = resolve;
      });
      buildRef.current = { controller, mode, done };
      const s = settingsRef.current;
      let snapshot: ImageBitmap | null = null;
      let status: RamPreviewBuildStatus = 'aborted';
      let totalFrames = 0;

      try {
        checkEnv(renderer);
        const store = getStore();
        store.setBudget(s.budgetMb * MB);
        const fphs = sceneFphs(proj);
        const scale = RAM_PREVIEW_SCALES[s.resolution];
        const frameBytes =
          Math.max(1, Math.round(proj.scene.width * scale)) * Math.max(1, Math.round(proj.scene.height * scale)) * 4;
        const cache = store.acquire(proj, ramPreviewFrameCount(proj.scene.totalTime, fphs) * frameBytes);
        const revision = renderer.getContentRevision();
        const resources = renderer.getResourceRevision();
        const env = diskEnv(proj).signature;

        const disk = s.diskEnabled ? diskRef.current : null;
        let target: RamPreviewDiskTarget<ImageBitmap> | undefined;
        if (disk) {
          const key = await diskKeyFor(proj);
          const frames = await disk.open(key);
          activeDiskRef.current = { proj, key, frames };
          target = {
            has: (frame) => frames.has(frame),
            load: async (frame) => {
              const data = await disk.read(key, frame);
              return data ? decodeFrame(data) : null;
            },
            save: async (frame, image) => {
              const ok = await disk.write(key, frame, await encodeFrame(image));
              if (ok) sessionDiskKeys.current.set(key, { resources, env, proj });
              return ok;
            },
          };
        }
        if (controller.signal.aborted) return;
        // Background caching renders into the editor's canvas, so put the editor's frame back after every capture.
        if (mode === 'idle') snapshot = await createImageBitmap(canvas, { premultiplyAlpha: 'premultiply' });
        refreshStatus();

        let lastUiUpdate = 0;
        const result = await buildRamPreview({
          renderer,
          canvas,
          cache,
          sceneWidth: proj.scene.width,
          sceneHeight: proj.scene.height,
          totalTimeMs: proj.scene.totalTime,
          fphs,
          scale,
          isStale: () => renderer.getProject() !== proj || renderer.getContentRevision() !== revision,
          signal: controller.signal,
          startFrame: mode === 'idle' ? ramPreviewFrameAt(d.currentTimeRef.current, fphs) : 0,
          disk: target,
          fillRamFromDisk: mode === 'ram',
          // Someone is waiting to play: skip the slow encode-to-disk when idle caching will persist
          // these RAM frames to disk later anyway.
          saveToDisk: mode === 'idle' || !s.idleCache,
          persistRamFrames: mode === 'idle',
          afterCapture: snapshot ? () => renderer.presentImage(snapshot!) : undefined,
          onProgress: () => {
            const now = performance.now();
            if (now - lastUiUpdate > 150) {
              lastUiUpdate = now;
              refreshStatus();
            }
          },
        });
        status = result.status;
        totalFrames = result.totalFrames;
      } catch (err) {
        if (mode === 'ram') {
          depsRef.current.showToast(`RAM preview failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        snapshot?.close();
        if (buildRef.current?.controller === controller) buildRef.current = null;
        void diskRef.current?.flush().catch(() => {});
        finish();
        refreshStatus();
      }

      const after = depsRef.current;
      if (mode === 'ram' && (status === 'complete' || status === 'full')) {
        if (status === 'full') {
          after.showToast(
            `RAM cache full: ${storeRef.current?.get(proj)?.frameCount ?? 0}/${totalFrames} frames cached. Lower the resolution, raise the limit, or turn on the disk cache.`,
          );
        }
        after.startPlaybackFromStart();
        return;
      }
      if (mode === 'ram' && status === 'stale') after.showToast('RAM preview stopped: the composition changed.');
      if (controller.signal.aborted) return;
      // If Play cancelled the build, the playback loop renders from here on.
      if (!after.isPlayingRef.current && after.activeProjectRef.current) {
        after.renderAtTimeRef.current(after.currentTimeRef.current, false);
      }
    },
    [checkEnv, diskEnv, diskKeyFor, getStore, refreshStatus],
  );

  const startRamPreview = useCallback(() => runBuild('ram'), [runBuild]);
  const isBuilding = useCallback(() => buildRef.current !== null, []);
  const isCachingForPlayback = useCallback(() => buildRef.current?.mode === 'ram', []);
  /**
   * Playback asks this for every frame it reaches. `ready`: the frame is in RAM. `wait`: RAM Preview
   * is on and the frame is still being cached, so hold the playhead. `live`: render it live.
   */
  const playbackFrame = useCallback((proj: AmProject, frame: number): 'ready' | 'wait' | 'live' => {
    if (storeRef.current?.get(proj)?.has(frame)) return 'ready';
    return settingsRef.current.cacheOnPlay && !playLiveRef.current ? 'wait' : 'live';
  }, []);

  const purgeRam = useCallback(() => {
    abortBuild();
    storeRef.current?.clear();
    refreshStatus();
  }, [abortBuild, refreshStatus]);

  const purgeDisk = useCallback(async () => {
    abortBuild();
    sessionDiskKeys.current.clear();
    activeDiskRef.current = null;
    await diskRef.current?.clear().catch(() => {});
    setDiskRevision((n) => n + 1);
    refreshStatus();
  }, [abortBuild, refreshStatus]);

  const changeSettings = useCallback(
    (patch: Partial<RamPreviewSettings>) => {
      const next = { ...settingsRef.current, ...patch };
      settingsRef.current = next;
      setSettings(next);
      saveRamPreviewSettings(next);
      abortBuild();
      if (patch.budgetMb !== undefined) storeRef.current?.setBudget(next.budgetMb * MB);
      if (patch.resolution !== undefined) {
        // Every cached frame has the wrong size now; the next render re-syncs the key.
        storeRef.current?.clear();
        envKeyRef.current = '';
      }
      refreshStatus();
    },
    [abortBuild, refreshStatus],
  );

  // Open (or resize) the disk cache.
  useEffect(() => {
    if (!settings.diskEnabled) return;
    const budget = settings.diskBudgetGb * GB;
    if (diskRef.current) {
      void diskRef.current.setBudget(budget).then(refreshStatus);
      return;
    }
    let cancelled = false;
    void openOpfsDiskBackend().then((backend) => {
      if (cancelled) return;
      setDiskSupported(Boolean(backend));
      if (!backend || diskRef.current) return;
      diskRef.current = new DiskFrameCache(backend, budget);
      setDiskReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [settings.diskEnabled, settings.diskBudgetGb, refreshStatus]);

  // Find the active composition's frames on disk.
  useEffect(() => {
    activeDiskRef.current = null;
    const proj = deps.activeProject;
    const disk = diskRef.current;
    if (!proj || !disk || !diskReady || !settings.diskEnabled || !depsRef.current.rendererRef.current) {
      refreshStatus();
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const key = await diskKeyFor(proj);
        const frames = await disk.open(key);
        if (!cancelled) activeDiskRef.current = { proj, key, frames };
      } catch {
        // Disk cache unavailable for this composition; RAM caching still works.
      }
      if (!cancelled) refreshStatus();
    })();
    return () => {
      cancelled = true;
    };
  }, [
    deps.activeProject,
    deps.hiddenOverrides,
    deps.checkerboard,
    deps.mediaAssets,
    envKey,
    diskReady,
    diskRevision,
    settings.diskEnabled,
    settings.resolution,
    diskKeyFor,
    refreshStatus,
  ]);

  // Free RAM held for compositions that no longer exist (edited, closed).
  useEffect(() => {
    const store = storeRef.current;
    if (!store) return;
    if (!deps.project) {
      abortBuild();
      store.clear();
    } else {
      const alive = new Set<AmProject>();
      const walk = (scene: AmProject) => {
        alive.add(scene);
        for (const layer of scene.layers) if (layer.nestedScene) walk(layer.nestedScene);
      };
      walk(deps.project);
      store.prune((comp) => alive.has(comp));
    }
    refreshStatus();
  }, [deps.project, abortBuild, refreshStatus]);

  // The exporter and WebM recorder drive the same canvas.
  useEffect(() => {
    if (deps.exportOpen || deps.isRecording) abortBuild();
  }, [deps.exportOpen, deps.isRecording, abortBuild]);

  // Stream disk frames into RAM ahead of the playhead while playing.
  useEffect(() => {
    if (!deps.isPlaying || !deps.activeProject) return;
    let cancelled = false;
    void (async () => {
      let lastUiUpdate = 0;
      let lastStepMs = 100;
      while (!cancelled) {
        const d = depsRef.current;
        const proj = d.activeProjectRef.current;
        const active = activeDiskRef.current;
        const disk = diskRef.current;
        const store = storeRef.current ?? (active ? getStore() : null);
        if (!proj || !active || active.proj !== proj || !disk || !store || !settingsRef.current.diskEnabled) {
          await new Promise((resolve) => setTimeout(resolve, 120));
          continue;
        }
        const fphs = sceneFphs(proj);
        const total = ramPreviewFrameCount(proj.scene.totalTime, fphs);
        const head = ramPreviewFrameAt(d.currentTimeRef.current, fphs);
        const cache = store.acquire(proj);
        // Start far enough ahead that the playhead hasn't passed these frames by the time they're decoded.
        const lead = Math.min(
          PREFETCH_FRAMES - PREFETCH_PARALLEL,
          Math.ceil((lastStepMs / 1000) * (fphs / 100) * 1.5) + 1,
        );
        const wanted: number[] = [];
        for (let i = lead; i < PREFETCH_FRAMES && wanted.length < PREFETCH_PARALLEL; i++) {
          const frame = (head + i) % total;
          if (!cache.has(frame) && active.frames.has(frame)) wanted.push(frame);
        }
        const stepStart = performance.now();
        // Decode several frames at once: each await waits behind a playback frame on the main thread.
        const decoded = await Promise.all(
          wanted.map(async (frame) => {
            const data = await disk.read(active.key, frame).catch(() => null);
            return { frame, image: data ? await decodeFrame(data).catch(() => null) : null };
          }),
        );
        let loaded = 0;
        // The cache may have been dropped (edit, purge) while decoding
        const stillValid = !cancelled && store.get(proj) === cache && storeRef.current === store;
        for (const { frame, image } of decoded) {
          if (!image) continue;
          if (!stillValid || cache.has(frame)) {
            image.close();
            continue;
          }
          const bytes = image.width * image.height * 4;
          if (!cache.fits(image) && !cache.evictForPlayback(bytes, head, total, PREFETCH_FRAMES)) {
            image.close();
            continue;
          }
          cache.put(frame, image);
          loaded++;
        }
        if (wanted.length) lastStepMs = performance.now() - stepStart;
        const now = performance.now();
        if (loaded && now - lastUiUpdate > 500) {
          lastUiUpdate = now;
          refreshStatus();
        }
        await new Promise((resolve) => setTimeout(resolve, loaded ? 0 : 30));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deps.isPlaying, deps.activeProject, getStore, refreshStatus]);

  // RAM Preview on: cache the frames playback is about to reach, exactly like a RAM preview build,
  // while it plays. Playback holds on a frame until it is cached (see playbackFrame).
  useEffect(() => {
    if (!deps.isPlaying || !deps.activeProject || !settings.cacheOnPlay) return;
    const renderer0 = depsRef.current.rendererRef.current;
    // Video comps play live in real time; idle caching and Numpad 0 still cache them exactly.
    playLiveRef.current = Boolean(renderer0 && usesLinkedVideo(deps.activeProject, renderer0.getMediaAssets()));
    if (playLiveRef.current) return;
    let cancelled = false;
    const stale = (renderer: AmSceneRenderer, proj: AmProject, revision: number) =>
      cancelled || renderer.getProject() !== proj || renderer.getContentRevision() !== revision;
    void (async () => {
      let lastUiUpdate = 0;
      let unshown = false;
      while (!cancelled && !playLiveRef.current) {
        const d = depsRef.current;
        const renderer = d.rendererRef.current;
        const proj = d.activeProjectRef.current;
        const canvas = d.canvasRef.current;
        if (!renderer || !proj || !canvas || d.isRecordingRef.current) break;
        try {
          checkEnv(renderer);
          const fphs = sceneFphs(proj);
          const total = ramPreviewFrameCount(proj.scene.totalTime, fphs);
          const scale = RAM_PREVIEW_SCALES[settingsRef.current.resolution];
          const width = Math.max(1, Math.round(proj.scene.width * scale));
          const height = Math.max(1, Math.round(proj.scene.height * scale));
          const store = getStore();
          const cache = store.acquire(proj, total * width * height * 4);
          const head = ramPreviewFrameAt(d.currentTimeRef.current, fphs);
          let target = -1;
          for (let i = 0; i < total && target < 0; i++) {
            if (!cache.has((head + i) % total)) target = (head + i) % total;
          }
          if (target < 0) {
            if (unshown) refreshStatus();
            unshown = false;
            await new Promise((resolve) => setTimeout(resolve, 50));
            continue;
          }
          const revision = renderer.getContentRevision();
          let image: ImageBitmap | null = null;
          const active = activeDiskRef.current;
          if (active?.proj === proj && active.frames.has(target) && diskRef.current) {
            const data = await diskRef.current.read(active.key, target).catch(() => null);
            image = data ? await decodeFrame(data).catch(() => null) : null;
          }
          if (!image) {
            const timeMs = Math.min(proj.scene.totalTime, timeFromFrameNumber(target, fphs));
            // Exact per-frame video seeks, like a RAM preview build
            await renderer.prepareFrame(timeMs);
            if (stale(renderer, proj, revision)) continue;
            renderer.renderFrame(timeMs, { width, height });
            const pending = createImageBitmap(canvas, { premultiplyAlpha: 'premultiply' });
            // This frame may be ahead of the playhead: put back the frame playback is showing.
            const shown = cache.get(ramPreviewFrameAt(d.currentTimeRef.current, fphs));
            if (shown) renderer.presentImage(shown);
            image = await pending;
          }
          if (stale(renderer, proj, revision) || store.get(proj) !== cache || cache.has(target)) {
            image.close();
            continue;
          }
          if (!cache.put(target, image)) {
            playLiveRef.current = true;
            d.showToast(
              `RAM cache full: ${cache.frameCount}/${total} frames cached, the rest plays live. Lower the resolution or raise the limit.`,
            );
          }
          unshown = true;
          const now = performance.now();
          if (now - lastUiUpdate > 150) {
            lastUiUpdate = now;
            unshown = false;
            refreshStatus();
          }
        } catch {
          // Never leave playback holding on a frame that can't be cached.
          playLiveRef.current = true;
        }
      }
      refreshStatus();
    })();
    return () => {
      cancelled = true;
    };
  }, [deps.isPlaying, deps.activeProject, settings.cacheOnPlay, checkEnv, getStore, refreshStatus]);

  // Cache in the background once the editor sits still.
  useEffect(() => {
    if (!settings.idleCache || !deps.activeProject || deps.isPlaying || deps.isRecording) return;
    if (deps.exportOpen || !deps.editorVisible) return;
    const timer = window.setTimeout(() => {
      void runBuild('idle');
    }, IDLE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [
    settings.idleCache,
    deps.activeProject,
    deps.isPlaying,
    deps.isRecording,
    deps.exportOpen,
    deps.editorVisible,
    deps.currentTimeMs,
    envKey,
    runBuild,
  ]);

  useEffect(
    () => () => {
      abortBuild();
      storeRef.current?.clear();
      void diskRef.current?.flush().catch(() => {});
    },
    [abortBuild],
  );

  return {
    status,
    settings,
    diskSupported,
    beforeRender,
    cachedFrame,
    startRamPreview,
    playbackFrame,
    abortBuild,
    isBuilding,
    isCachingForPlayback,
    purgeRam,
    purgeDisk,
    changeSettings,
  };
}
