# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

**Overshoot** is a browser-based motion graphics editor and Alight Motion–compatible renderer (WebGL 2 compositor, effect runtime, keyframe evaluator, WebCodecs MP4 export). Most docs (`docs/`, `HANDOFF.md`, `CONTRIBUTING.md`) are in Indonesian; UI text is English.

## Workflow rule

Create a new branch from the latest `master` before starting each feature/fix (`git checkout -b feat/<name> master`; prefixes `feat/`, `fix/`, `docs/`, `chore/`). Add notable changes to `[Unreleased]` in `CHANGELOG.md`.

## Commands

Node.js 22.12+, npm workspaces. Run from repo root.

```sh
npm ci
npm run build       # am-core -> am-render -> web (order matters)
npm run typecheck   # tsc --noEmit in every workspace
npm test            # vitest run (whole repo, no vitest config)
npm run dev         # Vite at http://localhost:5173, includes local link proxy
npx vitest run packages/am-render/src/shaderCompiler.test.ts   # single file
npx vitest run -t "test name"                                  # single test
```

**Packages are consumed from `dist/`.** `apps/web` and the tests import `@web-motion/am-core` / `@web-motion/am-render` through their package `exports` (`./dist/index.js`). After editing anything in `packages/*`, run `npm run build` before testing; tests and the browser otherwise see stale code. For browser checks, restart Vite with `npm run dev --workspace=@web-motion/web -- --force` to drop the pre-bundle cache.

## Architecture

Three-layer monorepo, dependencies flow one way: `am-core` → `am-render` → `apps/web`.

- **`packages/am-core`**: pure TS, no DOM. Alight Motion XML ↔ typed scene model (`xml/parseProject.ts`, `xml/serializeProject.ts`, lossless round-trip), evaluators in `eval/` (keyframes, easing, 2.5D camera, parenting, repeat effects, retime/speed maps), and `editor/projectMutations.ts` + `editor/history.ts` for undo/redo. Mutations must be immutable (return new objects) so history stays deterministic. Public API is whatever `src/index.ts` exports.
- **`packages/am-render`**: `renderer.ts` (`WebGL2SceneRenderer`) composites an evaluated scene: layer bounds, Overdraw FBO pipeline, blend modes, clipping masks, edge decorations. `gl/shaderCompiler.ts` transpiles Alight Motion GLSL ES 1.00 effects to ES 3.00; `catalog.ts` holds the bundled effect/blend catalog; `script/jsSandbox.ts` runs JS effects and procedural live shapes; `raster/mediaManager.ts` and `audio/audioEngine.ts` own textures, video and Web Audio.
- **`apps/web`**: React 19 + Vite. `App.tsx` holds root editor state, project load/isolate/import lifecycle, shortcuts and renderer wiring. `components/` is the After Effects–style dock UI. `import/` resolves share links/QR codes and unpacks `.amproj`/`.zip` (fflate) with media auto-relink. `export/mp4Exporter.ts` does offline WebCodecs MP4 + mp4-muxer. `storage/projectLibraryDb.ts` is IndexedDB. `vite.config.ts` contains the dev link proxy (`/__local/link-preview`, `/__local/link-download`).
- **`workers/link-proxy`**: Cloudflare Worker CORS proxy used on static hosting via `VITE_LINK_PROXY_URL`.
- Deploy: `.github/workflows/pages.yml` builds and publishes `apps/web/dist` to GitHub Pages on push to `master`.

Deeper references: `docs/ARCHITECTURE.md`, `docs/RENDER_ENGINE.md`, `HANDOFF.md`, and reverse-engineering notes in `re/notes/00-ledger.md` (the source of truth for Alight Motion behavior).

## Invariants (previously broken, keep them)

- **Shader transpiler (Chrome/ANGLE):** sampler fields of the `AC_ImageInfo` struct must stay flattened to top-level uniforms, and `pow`/`smoothstep` must stay wrapped as `ac_safe_pow`/`ac_safe_smoothstep`. Otherwise effects like Exposure/Gamma, Offset, Luma Key go blank.
- **Layer bounds:** `shape` layers without a `size` property, `nullobj` and `embedScene` use a default **200×200** bounds like Alight Motion, not the comp size. Changing this breaks `acLayerToScreen`/`acScreenToLayer` (e.g. wide cyan/yellow bars on RGB Split).
- **Overdraw FBO pipeline** (`overdraw="true"` / `max-overdraw`) depends on symmetric integer pixel margins, `acTransform`, `acVtoRSpace` and exact `contentUv` crop. Run `shaderCompiler.test.ts` when touching it.
- **Export aspect ratio:** many XML files carry stale `exportWidth`/`exportHeight`. `resolveProjectBaseDimensions()` ignores export dims whose aspect differs from the scene canvas, and `updateSceneSettings()` keeps them in sync. Regression tests live in `mp4Exporter.test.ts` and `projectMutations.test.ts`.
- **Project isolation:** opening a project (file, link, library, new comp) must clear GPU textures, video elements, object URLs and audio buffers (`MediaManager.clear()`, `AmAudioEngine.clear()`). Cross-project merging happens only through `importProjectAsEmbedScene()`.
- **Never commit** `apk/`, `tools/`, `re/` decompiled/extracted output, or copyrighted sample media. They are local, gitignored material.
