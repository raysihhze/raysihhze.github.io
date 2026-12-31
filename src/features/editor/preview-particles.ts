const MAX_BURST_PARTICLES = 620;
const MAX_LIVE_PARTICLES = 1800;
const ALPHA_THRESHOLD = 96;
const MAX_SCRATCH_WIDTH = 2048;
const MAX_SCRATCH_HEIGHT = 256;
const TWO_PI = Math.PI * 2;

const DARK_CORE_COLORS = ['#f8fafc', '#e2e8f0'] as const;
const DARK_PRISM_COLORS = ['#38bdf8', '#818cf8', '#f472b6', '#fbbf24'] as const;
const LIGHT_CORE_COLORS = ['#0f172a', '#334155'] as const;
const LIGHT_PRISM_COLORS = ['#0284c7', '#4f46e5', '#db2777', '#d97706'] as const;

export type ParticleBurstMode = 'coalesce' | 'dissolve';

export interface SpawnParticleOptions {
  mode?: ParticleBurstMode;
  viewportTopDoc?: number;
}

interface Particle {
  mode: ParticleBurstMode;
  tx: number;
  tyDoc: number;
  ox: number;
  oy: number;
  swirlX: number;
  swirlY: number;
  driftY: number;
  start: number;
  delay: number;
  duration: number;
  radius: number;
  color: string;
}

interface PixelSample {
  px: number;
  tx: number;
  tyDoc: number;
  segWidth: number;
}

interface LineSegment {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PreviewParticleEngine {
  spawnForElement: (el: HTMLElement, dark: boolean, options?: SpawnParticleOptions) => boolean;
  clear: () => void;
  destroy: () => void;
}

function pickColor(dark: boolean): string {
  const core = dark ? DARK_CORE_COLORS : LIGHT_CORE_COLORS;
  const prism = dark ? DARK_PRISM_COLORS : LIGHT_PRISM_COLORS;
  if (Math.random() < 0.72) {
    return core[Math.floor(Math.random() * core.length)] ?? core[0];
  }
  return prism[Math.floor(Math.random() * prism.length)] ?? prism[0];
}

function isRectVisible(top: number, height: number, viewportTop: number, viewportHeight: number): boolean {
  const bottom = top + height;
  return bottom >= viewportTop - 60 && top <= viewportTop + viewportHeight + 60;
}

function collectLineSegments(el: HTMLElement, fallbackText: string, fontSize: number): LineSegment[] {
  const rects = el.getClientRects();
  if (rects.length === 0) return [];
  if (rects.length === 1) {
    const rect = rects[0];
    if (!rect || rect.width < 1 || rect.height < 1) return [];
    return [{ text: fallbackText, left: rect.left, top: rect.top, width: rect.width, height: rect.height }];
  }

  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const segments: LineSegment[] = [];
  const lineTolerance = Math.max(4, fontSize * 0.45);
  let active: { text: string; left: number; right: number; top: number; bottom: number } | null = null;

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? '';
    let i = 0;
    while (i < value.length) {
      const code = value.codePointAt(i) ?? 0;
      const step = code > 0xffff ? 2 : 1;
      const ch = value.slice(i, i + step);
      range.setStart(node, i);
      range.setEnd(node, i + step);
      const charRects = range.getClientRects();
      const rect = charRects[0];
      if (rect && rect.width >= 0.25 && rect.height >= 1) {
        if (active && Math.abs(rect.top - active.top) <= lineTolerance) {
          active.text += ch;
          active.left = Math.min(active.left, rect.left);
          active.right = Math.max(active.right, rect.right);
          active.top = Math.min(active.top, rect.top);
          active.bottom = Math.max(active.bottom, rect.bottom);
        } else {
          if (active) {
            segments.push({
              text: active.text,
              left: active.left,
              top: active.top,
              width: active.right - active.left,
              height: active.bottom - active.top,
            });
          }
          active = { text: ch, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
        }
      } else if (active && /\s/.test(ch)) {
        active.text += ch;
      }
      i += step;
    }
  }
  if (active) {
    segments.push({
      text: active.text,
      left: active.left,
      top: active.top,
      width: active.right - active.left,
      height: active.bottom - active.top,
    });
  }
  range.detach();
  return segments.filter((seg) => seg.width >= 1 && seg.height >= 1 && seg.text.trim().length > 0);
}

/**
 * Self-pausing 120Hz canvas particle engine that pixel-samples newly inserted DOM glyphs
 * and coalesces micro-particles into document-locked character strokes.
 */
export function createPreviewParticleEngine(canvas: HTMLCanvasElement): PreviewParticleEngine {
  const ctx = canvas.getContext('2d');
  const scratch = document.createElement('canvas');
  const scratchCtx = scratch.getContext('2d', { willReadFrequently: true });
  const particles: Particle[] = [];

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = 0;
  let destroyed = false;

  const resize = () => {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  const stopLoop = () => {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  const draw = (now: number) => {
    rafId = 0;
    if (destroyed || !ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const scrollY = window.scrollY;
    let write = 0;

    for (let i = 0; i < particles.length; i += 1) {
      const p = particles[i];
      if (!p) continue;
      const elapsed = now - p.start - p.delay;

      let x: number;
      let y: number;
      let alpha: number;
      let radius = p.radius;

      if (p.mode === 'dissolve') {
        if (elapsed < 0) {
          x = p.tx;
          y = p.tyDoc - scrollY;
          alpha = 0.94;
        } else {
          const t = Math.min(1, elapsed / p.duration);
          if (t >= 1) continue;
          const scatter = 1 - (1 - t) ** 3;
          const curl = Math.sin(t * Math.PI);
          const lift = t * t;
          x = p.tx + p.ox * scatter + p.swirlX * curl;
          y = p.tyDoc - scrollY + p.oy * scatter + p.driftY * lift + p.swirlY * curl;
          alpha = t < 0.1 ? 0.94 : 0.94 * (1 - (t - 0.1) / 0.9) ** 1.55;
          radius = p.radius * (1 - 0.45 * t);
        }
      } else if (elapsed < 0) {
        x = p.tx + p.ox + p.swirlX;
        y = p.tyDoc - scrollY + p.oy + p.swirlY;
        alpha = 0.18;
      } else {
        const t = Math.min(1, elapsed / p.duration);
        if (t >= 1) continue;
        const ease = 1 - (1 - t) ** 4;
        const remaining = 1 - ease;
        const swirlDecay = (1 - t) ** 2;
        x = p.tx + p.ox * remaining + p.swirlX * swirlDecay;
        y = p.tyDoc - scrollY + p.oy * remaining + p.swirlY * swirlDecay;
        if (t < 0.16) {
          alpha = 0.18 + (0.92 - 0.18) * (t / 0.16);
        } else if (t <= 0.68) {
          alpha = 0.92;
        } else {
          alpha = 0.92 * (1 - (t - 0.68) / 0.32);
        }
      }

      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TWO_PI);
      ctx.fill();

      particles[write] = p;
      write += 1;
    }

    particles.length = write;
    ctx.globalAlpha = 1;

    if (particles.length > 0) {
      rafId = window.requestAnimationFrame(draw);
    }
  };

  const ensureLoop = () => {
    if (!rafId && !destroyed && particles.length > 0) {
      rafId = window.requestAnimationFrame(draw);
    }
  };

  const sampleSegment = (
    seg: LineSegment,
    font: string,
    letterSpacing: string,
    step: number,
    scrollY: number,
    out: PixelSample[],
  ) => {
    if (!scratchCtx) return;
    const padX = 2;
    const padY = 2;
    const sampleW = Math.min(MAX_SCRATCH_WIDTH, Math.ceil(seg.width) + padX * 2);
    const sampleH = Math.min(MAX_SCRATCH_HEIGHT, Math.ceil(seg.height) + padY * 2);
    if (sampleW <= padX * 2 || sampleH <= padY * 2) return;

    if (scratch.width < sampleW) scratch.width = sampleW;
    if (scratch.height < sampleH) scratch.height = sampleH;
    scratchCtx.clearRect(0, 0, sampleW, sampleH);
    scratchCtx.font = font;
    if ('letterSpacing' in scratchCtx && letterSpacing && letterSpacing !== 'normal') {
      scratchCtx.letterSpacing = letterSpacing;
    }
    scratchCtx.fillStyle = '#ffffff';

    const metrics = scratchCtx.measureText(seg.text);
    const hasFontMetrics = metrics.fontBoundingBoxAscent !== undefined && metrics.fontBoundingBoxDescent !== undefined;
    if (hasFontMetrics) {
      const boxHeight = metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent;
      const offsetY = (seg.height - boxHeight) * 0.5;
      scratchCtx.textBaseline = 'alphabetic';
      scratchCtx.fillText(seg.text, padX, padY + offsetY + metrics.fontBoundingBoxAscent);
    } else {
      scratchCtx.textBaseline = 'top';
      scratchCtx.fillText(seg.text, padX, padY);
    }

    const imageData = scratchCtx.getImageData(0, 0, sampleW, sampleH).data;
    for (let y = 0; y < sampleH; y += step) {
      const rowOffset = y * sampleW;
      for (let x = 0; x < sampleW; x += step) {
        if ((imageData[(rowOffset + x) * 4 + 3] ?? 0) > ALPHA_THRESHOLD) {
          const px = x - padX;
          const py = y - padY;
          out.push({
            px,
            tx: seg.left + px,
            tyDoc: seg.top + scrollY + py,
            segWidth: seg.width,
          });
        }
      }
    }
  };

  resize();
  window.addEventListener('resize', resize, { passive: true });

  return {
    spawnForElement(el, dark, options) {
      if (destroyed || !ctx || !scratchCtx) return false;
      const mode: ParticleBurstMode = options?.mode ?? 'coalesce';
      const text = el.textContent ?? '';
      const totalChars = text.replace(/\s+/g, '').length;
      if (totalChars === 0) return false;

      const style = window.getComputedStyle(el);
      const fontSize = Number.parseFloat(style.fontSize) || 16;
      const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const segments = collectLineSegments(el, text, fontSize);
      if (segments.length === 0) return false;

      const scrollY = window.scrollY;
      const viewTop = options?.viewportTopDoc ?? scrollY;
      const step = totalChars > 14 ? 3 : 2;
      const samples: PixelSample[] = [];

      for (const seg of segments) {
        if (!isRectVisible(seg.top + scrollY, seg.height, viewTop, height)) continue;
        sampleSegment(seg, font, style.letterSpacing, step, scrollY, samples);
      }
      if (samples.length === 0) return false;

      const count = Math.min(samples.length, MAX_BURST_PARTICLES);
      const overflow = particles.length + count - MAX_LIVE_PARTICLES;
      if (overflow > 0) particles.splice(0, overflow);

      const now = performance.now();
      const stride = samples.length / count;

      for (let i = 0; i < count; i += 1) {
        const sample = samples[Math.floor(i * stride)];
        if (!sample) continue;
        const angle = Math.random() * TWO_PI;
        const isDissolve = mode === 'dissolve';
        const dist = isDissolve ? 10 + Math.random() * 16 : 8 + Math.random() * 14;
        const swirlMag = (Math.random() < 0.5 ? -1 : 1) * (isDissolve ? 3.5 + Math.random() * 5 : 3 + Math.random() * 4.5);
        const horizontalRatio = Math.min(1, Math.max(0, sample.px) / Math.max(1, sample.segWidth));
        const delay = isDissolve
          ? (1 - horizontalRatio) * 36 + Math.random() * 18
          : Math.min(55, horizontalRatio * 45) + Math.random() * 16;
        particles.push({
          mode,
          tx: sample.tx,
          tyDoc: sample.tyDoc,
          ox: Math.cos(angle) * dist,
          oy: Math.sin(angle) * dist,
          swirlX: -Math.sin(angle) * swirlMag,
          swirlY: Math.cos(angle) * swirlMag,
          driftY: isDissolve ? -(7 + Math.random() * 13) : 0,
          start: now,
          delay,
          duration: isDissolve ? 300 + Math.random() * 90 : 270 + Math.random() * 75,
          radius: 0.85 + Math.random() * (isDissolve ? 0.72 : 0.7),
          color: pickColor(dark),
        });
      }

      ensureLoop();
      return true;
    },

    clear() {
      particles.length = 0;
      stopLoop();
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
      }
    },

    destroy() {
      destroyed = true;
      stopLoop();
      particles.length = 0;
      window.removeEventListener('resize', resize);
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
      }
    },
  };
}
