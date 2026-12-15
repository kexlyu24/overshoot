import type { IFboPool, IFboTarget } from '../internal.js';

const DEFAULT_MAX_TEXTURE_SIZE = 4096;
const MAX_IDLE_PER_BUCKET = 12;
// Idle targets not reused within this many frames are freed (sizes that change every frame never come back).
const MAX_IDLE_FRAMES = 2;

export class FboPool implements IFboPool {
  private readonly gl: WebGL2RenderingContext;
  private readonly maxTextureSize: number;
  private readonly freeBuckets = new Map<string, IFboTarget[]>();
  private readonly allTargets = new Set<IFboTarget>();
  /** Idle target -> frame number it was released on. */
  private readonly idleTargets = new Map<IFboTarget, number>();
  private frame = 0;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext, maxTextureSize?: number) {
    this.gl = gl;
    const hwLimit = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || DEFAULT_MAX_TEXTURE_SIZE;
    const requested = maxTextureSize !== undefined && maxTextureSize > 0
      ? Math.floor(maxTextureSize)
      : DEFAULT_MAX_TEXTURE_SIZE;
    this.maxTextureSize = Math.max(1, Math.min(requested, hwLimit));
  }

  acquire(width: number, height: number): IFboTarget {
    if (this.disposed) {
      throw new Error('FboPool has already been disposed.');
    }

    const w = this.clampDimension(width);
    const h = this.clampDimension(height);
    const key = `${w}x${h}`;

    const bucket = this.freeBuckets.get(key);
    if (bucket && bucket.length > 0) {
      const reused = bucket.pop()!;
      this.idleTargets.delete(reused);
      return reused;
    }

    const target = this.createTarget(w, h);
    this.allTargets.add(target);
    return target;
  }

  release(target: IFboTarget): void {
    if (this.disposed || !this.allTargets.has(target) || this.idleTargets.has(target)) {
      return;
    }

    const key = `${target.width}x${target.height}`;
    let bucket = this.freeBuckets.get(key);
    if (!bucket) {
      bucket = [];
      this.freeBuckets.set(key, bucket);
    }

    if (bucket.length >= MAX_IDLE_PER_BUCKET) {
      this.destroyTarget(target);
      this.allTargets.delete(target);
      return;
    }

    bucket.push(target);
    this.idleTargets.set(target, this.frame);
  }

  /**
   * Call once per rendered frame. Frees idle targets that were not reused recently, so FBO
   * sizes that change every frame (animated pre-comp scale, overdraw margins) don't pile up
   * GPU memory forever.
   */
  endFrame(): void {
    this.frame += 1;
    for (const [target, releasedOn] of this.idleTargets) {
      if (this.frame - releasedOn <= MAX_IDLE_FRAMES) continue;
      const key = `${target.width}x${target.height}`;
      const bucket = this.freeBuckets.get(key);
      if (bucket) {
        const idx = bucket.indexOf(target);
        if (idx >= 0) bucket.splice(idx, 1);
        if (bucket.length === 0) this.freeBuckets.delete(key);
      }
      this.idleTargets.delete(target);
      this.allTargets.delete(target);
      this.destroyTarget(target);
    }
  }

  clearUnused(): void {
    for (const bucket of this.freeBuckets.values()) {
      for (const target of bucket) {
        this.destroyTarget(target);
        this.allTargets.delete(target);
        this.idleTargets.delete(target);
      }
    }
    this.freeBuckets.clear();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const target of this.allTargets) {
      this.destroyTarget(target);
    }
    this.allTargets.clear();
    this.idleTargets.clear();
    this.freeBuckets.clear();
  }

  private clampDimension(value: number): number {
    if (!Number.isFinite(value) || value <= 1) return 1;
    return Math.min(Math.round(value), this.maxTextureSize);
  }

  private createTarget(width: number, height: number): IFboTarget {
    const gl = this.gl;
    const prevFbo = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevTex = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;

    const texture = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!texture || !fbo) {
      if (texture) gl.deleteTexture(texture);
      if (fbo) gl.deleteFramebuffer(fbo);
      throw new Error(`Failed to allocate FBO target (${width}x${height}).`);
    }

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
    gl.bindTexture(gl.TEXTURE_2D, prevTex);

    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(texture);
      throw new Error(`Incomplete WebGL2 framebuffer (${width}x${height}): status 0x${status.toString(16)}`);
    }

    return { fbo, texture, width, height };
  }

  private destroyTarget(target: IFboTarget): void {
    this.gl.deleteFramebuffer(target.fbo);
    this.gl.deleteTexture(target.texture);
  }
}
