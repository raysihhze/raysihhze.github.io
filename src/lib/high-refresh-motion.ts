/**
 * Native high-refresh-rate (120Hz+) GPU-composited motion controllers:
 * 1. Linear-style pointer spotlight on cards (rAF-coalesced, zero layout reads during idle)
 * 2. 1px prismatic reading progress bar on post pages (transform: scaleX only)
 * 3. Subtle Hero title parallax on scroll (transform: translate3d + opacity only)
 */

import { readMotionLevel } from './motion-level';

const SPOTLIGHT_SELECTOR = '.spotlight-card, .post-item-card, .bento-cat-card, .category-toc-card';

let installed = false;
let activeCard: HTMLElement | null = null;
let pointerX = 0;
let pointerY = 0;
let spotFrame = 0;
let scrollFrame = 0;

function isReduced(): boolean {
  return (
    readMotionLevel() === 'reduced' ||
    document.documentElement.classList.contains('motion-off') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function flushSpotlight(): void {
  spotFrame = 0;
  if (!activeCard || !activeCard.isConnected || isReduced()) return;
  const rect = activeCard.getBoundingClientRect();
  activeCard.style.setProperty('--spot-x', `${(pointerX - rect.left).toFixed(1)}px`);
  activeCard.style.setProperty('--spot-y', `${(pointerY - rect.top).toFixed(1)}px`);
}

function ensureProgressBar(): HTMLDivElement | null {
  const isPost = Boolean(document.querySelector('article.prose[data-pagefind-body]'));
  let bar = document.querySelector<HTMLDivElement>('.reading-progress-bar');
  if (!isPost) {
    bar?.remove();
    return null;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'reading-progress-bar';
    bar.setAttribute('aria-hidden', 'true');
    document.body.append(bar);
  }
  return bar;
}

function flushScrollEffects(): void {
  scrollFrame = 0;
  const reduced = isReduced();
  const scrollY = window.scrollY;

  // 1. Reading progress bar (GPU scaleX only)
  const bar = ensureProgressBar();
  if (bar) {
    const scrollable = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, scrollY / scrollable));
    bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    bar.style.opacity = scrollY > 12 ? '1' : '0';
  }

  // 2. Hero subtle parallax fallback only when CSS scroll-driven animation-timeline isn't supported
  const supportsScrollTimeline = typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline: scroll()');
  if (!supportsScrollTimeline) {
    const hero = document.querySelector<HTMLElement>('.cover-hero');
    const copy = hero?.querySelector<HTMLElement>('.cover-copy');
    if (hero && copy) {
      if (reduced) {
        copy.style.transform = '';
        copy.style.opacity = '';
        return;
      }
      const heroHeight = hero.offsetHeight || 360;
      const progress = Math.min(1, Math.max(0, scrollY / heroHeight));
      copy.style.transform = progress > 0.001 ? `translate3d(0, ${(progress * 20).toFixed(1)}px, 0)` : '';
      copy.style.opacity = progress > 0.001 ? `${Math.max(0, 1 - progress * 1.15).toFixed(3)}` : '';
    }
  }
}

function scheduleScroll(): void {
  if (!scrollFrame) scrollFrame = requestAnimationFrame(flushScrollEffects);
}

export function setupHighRefreshMotion(): void {
  if (installed) {
    scheduleScroll();
    return;
  }
  installed = true;

  document.addEventListener(
    'pointermove',
    (event: PointerEvent) => {
      if (event.pointerType === 'touch' || isReduced()) return;
      const target = (event.target as Element | null)?.closest<HTMLElement>(SPOTLIGHT_SELECTOR) ?? null;
      if (activeCard && activeCard !== target) {
        activeCard.dataset.spotActive = 'false';
      }
      activeCard = target;
      if (!target) return;
      target.dataset.spotActive = 'true';
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (!spotFrame) spotFrame = requestAnimationFrame(flushSpotlight);
    },
    { passive: true },
  );

  document.addEventListener(
    'pointerout',
    (event: PointerEvent) => {
      if (!activeCard) return;
      const next = event.relatedTarget as Element | null;
      if (!next || !activeCard.contains(next)) {
        activeCard.dataset.spotActive = 'false';
        activeCard = null;
      }
    },
    { passive: true },
  );

  window.addEventListener('scroll', scheduleScroll, { passive: true });
  window.addEventListener('resize', scheduleScroll, { passive: true });
  document.addEventListener('astro:page-load', () => {
    activeCard = null;
    scheduleScroll();
  });
  document.addEventListener('astro:before-swap', () => {
    activeCard = null;
    if (spotFrame) {
      cancelAnimationFrame(spotFrame);
      spotFrame = 0;
    }
    if (scrollFrame) {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = 0;
    }
  });

  scheduleScroll();
}
