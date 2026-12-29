/**
 * Ci GPT-Luna-style 120Hz liquid phrase-wave SSE reveal & SummaryPanel baton-pass.
 *
 * Choreography:
 * 1. Quiet borderless inline "Ci 正在思考…" gently breathes while SummaryPanel waits collapsed.
 * 2. Prose flows left-to-right in overlapping natural phrases (`Intl.Segmenter`) with silky
 *    GPU-only opacity diffusion (zero blur, zero bounce, zero 1-char jitter). Completed blocks
 *    unwrap their temporary phrase spans back to pristine original Text nodes automatically.
 * 3. Headings sweep left-to-right without mutating textContent (TOC stays 100% intact).
 *    Rich blocks (code/Mermaid/KaTeX) glide in via CSS transitions so `prism-flow` borders stay
 *    continuously lit without animation conflicts.
 * 4. As Ci completes, it folds into subtle corner actions and SummaryPanel gracefully enters.
 */

import { computeCiStreamPacing, computePhraseDelayMs, isAtomicStreamBlock, segmentIntoPhrases } from './ci-stream-plan';
import { readMotionLevel } from './motion-level';

export const CI_STREAM_PREF_KEY = 'chifan:ci-stream';

const HEADING_RE = /^H[1-6]$/;
const INLINE_ATOMIC_TAGS = new Set(['CODE', 'IMG', 'SVG', 'KBD', 'BR', 'INPUT', 'MATH']);
const SKIP_WALK_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'PRE', 'SVG', 'BUTTON']);

interface TextUndoRecord {
  originalText: string;
  nodes: ChildNode[];
}

interface StreamToken {
  el: HTMLElement;
  text: string;
}

type StreamBlock =
  | { kind: 'heading'; element: HTMLElement }
  | { kind: 'atomic'; element: HTMLElement }
  | {
      kind: 'text';
      element: HTMLElement;
      containerFade: boolean;
      tokens: StreamToken[];
      inlineMarked: HTMLElement[];
      undoRecords: TextUndoRecord[];
      unwrapped: boolean;
    };

let activeCleanup: (() => void) | null = null;

function isStreamDisabledByPref(): boolean {
  try {
    return localStorage.getItem(CI_STREAM_PREF_KEY) === 'off';
  } catch {
    return false;
  }
}

function setStreamPref(enabled: boolean): void {
  try {
    localStorage.setItem(CI_STREAM_PREF_KEY, enabled ? 'on' : 'off');
  } catch {
    // ignore storage errors
  }
}

function isMotionReduced(): boolean {
  return (
    readMotionLevel() === 'reduced' ||
    document.documentElement.classList.contains('motion-off') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isInlineAtomic(el: HTMLElement): boolean {
  const tag = el.tagName.toUpperCase();
  return INLINE_ATOMIC_TAGS.has(tag) || el.classList.contains('katex') || el.classList.contains('katex-html');
}

function prepareTextBlock(element: HTMLElement): Extract<StreamBlock, { kind: 'text' }> | null {
  const tokens: StreamToken[] = [];
  const inlineMarked: HTMLElement[] = [];
  const undoRecords: TextUndoRecord[] = [];

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.nodeValue ?? '';
      if (!value.trim()) return;
      const phrases = segmentIntoPhrases(value);
      const frag = document.createDocumentFragment();
      const createdNodes: ChildNode[] = [];
      let hasSpan = false;

      for (const phrase of phrases) {
        if (!phrase.trim()) {
          const ws = document.createTextNode(phrase);
          frag.appendChild(ws);
          createdNodes.push(ws);
          continue;
        }
        const span = document.createElement('span');
        span.className = 'ci-tok';
        span.textContent = phrase;
        frag.appendChild(span);
        createdNodes.push(span);
        hasSpan = true;
        tokens.push({ el: span, text: phrase });
      }

      if (hasSpan && node.parentNode) {
        node.parentNode.replaceChild(frag, node);
        undoRecords.push({ originalText: value, nodes: createdNodes });
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (SKIP_WALK_TAGS.has(tag) || el.classList.contains('note-icon-mount') || el.classList.contains('anchor-link')) {
      return;
    }

    if (isInlineAtomic(el)) {
      el.classList.add('ci-tok');
      inlineMarked.push(el);
      tokens.push({ el, text: el.textContent ?? '' });
      return;
    }

    for (const child of [...el.childNodes]) {
      walk(child);
    }
  };

  for (const child of [...element.childNodes]) {
    walk(child);
  }

  if (!tokens.length) return null;

  const tag = element.tagName.toUpperCase();
  const containerFade =
    tag === 'LI' || tag === 'BLOCKQUOTE' || element.classList.contains('note-block') || element.classList.contains('note');
  return {
    kind: 'text',
    element,
    containerFade,
    tokens,
    inlineMarked,
    undoRecords,
    unwrapped: false,
  };
}

function unwrapTextBlock(block: Extract<StreamBlock, { kind: 'text' }>): void {
  if (block.unwrapped) return;
  block.unwrapped = true;

  for (const el of block.inlineMarked) {
    el.classList.remove('ci-tok', 'is-in');
  }

  for (const record of block.undoRecords) {
    const [first, ...rest] = record.nodes;
    const parent = first?.parentNode;
    if (!parent) continue;

    // Remove only the exact nodes created for this Text node, never touching sibling elements.
    for (const extra of rest) extra.remove();
    parent.replaceChild(document.createTextNode(record.originalText), first);
  }
}

function clearResidualReveals(contentRoot: HTMLElement): void {
  for (const el of contentRoot.querySelectorAll<HTMLElement>('[data-reveal]')) {
    el.removeAttribute('data-reveal');
    el.style.removeProperty('--reveal-i');
  }
}

function collectBlocks(contentRoot: HTMLElement): StreamBlock[] {
  clearResidualReveals(contentRoot);
  const blocks: StreamBlock[] = [];

  const pushElement = (element: HTMLElement) => {
    const tag = element.tagName.toUpperCase();

    if (tag === 'UL' || tag === 'OL') {
      const items = [...element.children].filter((child): child is HTMLElement => child instanceof HTMLElement);
      if (items.length) {
        for (const li of items) pushElement(li);
        return;
      }
    }

    if (HEADING_RE.test(tag)) {
      blocks.push({ kind: 'heading', element });
      return;
    }

    if (isAtomicStreamBlock(tag, [...element.classList])) {
      blocks.push({ kind: 'atomic', element });
      return;
    }

    const prepared = prepareTextBlock(element);
    if (prepared) {
      blocks.push(prepared);
    } else {
      blocks.push({ kind: 'atomic', element });
    }
  };

  for (const child of [...contentRoot.childNodes]) {
    if (child instanceof HTMLElement) {
      pushElement(child);
    } else if (child.nodeType === Node.TEXT_NODE && (child.nodeValue ?? '').trim()) {
      // Guard against unknown markdown directives or raw bare text nodes leaking ahead of the stream.
      const wrapper = document.createElement('p');
      child.parentNode?.replaceChild(wrapper, child);
      wrapper.appendChild(child);
      pushElement(wrapper);
    }
  }

  return blocks;
}

export function setupCiStream(): void {
  activeCleanup?.();
  activeCleanup = null;

  const barHost = document.getElementById('ci-stream-bar');
  const summaryStage = document.getElementById('ci-summary-stage');
  const article = document.querySelector<HTMLElement>('article.prose[data-pagefind-body]');
  const contentRoot = article?.querySelector<HTMLElement>('.custom-content');
  if (!barHost || !article || !contentRoot) return;

  const statusText = barHost.querySelector<HTMLElement>('[data-ci-status]');
  const skipBtn = barHost.querySelector<HTMLButtonElement>('[data-ci-skip]');
  const replayBtn = barHost.querySelector<HTMLButtonElement>('[data-ci-replay]');
  const toggleBtn = barHost.querySelector<HTMLButtonElement>('[data-ci-toggle]');

  let running = false;
  let cancelled = false;
  let rafId = 0;
  let timerId = 0;
  let batonTimerId = 0;
  let currentBlocks: StreamBlock[] = [];
  const cleanupTimers = new Set<number>();

  const scheduleCleanup = (fn: () => void, delayMs: number) => {
    const id = window.setTimeout(() => {
      cleanupTimers.delete(id);
      fn();
    }, delayMs);
    cleanupTimers.add(id);
    return id;
  };

  const clearTimers = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (timerId) {
      window.clearTimeout(timerId);
      timerId = 0;
    }
    if (batonTimerId) {
      window.clearTimeout(batonTimerId);
      batonTimerId = 0;
    }
    for (const id of cleanupTimers) window.clearTimeout(id);
    cleanupTimers.clear();
  };

  const syncToggleLabel = () => {
    const enabled = !isStreamDisabledByPref();
    if (toggleBtn) {
      toggleBtn.textContent = enabled ? '关闭流式' : '开启流式';
      toggleBtn.setAttribute('aria-pressed', String(enabled));
    }
  };

  const resolveVisualTarget = (el: HTMLElement): HTMLElement =>
    el.closest<HTMLElement>('.code-block-wrapper, .mermaid-wrapper, .infographic-wrapper') ?? el;

  const restoreAllBlocks = () => {
    clearTimers();
    for (const block of currentBlocks) {
      if (block.kind === 'text') unwrapTextBlock(block);
      const visual = resolveVisualTarget(block.element);
      block.element.classList.remove(
        'ci-stream-hidden',
        'ci-heading-sweep',
        'ci-container-enter',
        'ci-atomic-wait',
        'ci-atomic-transition',
      );
      if (visual !== block.element) {
        visual.classList.remove('ci-stream-hidden', 'ci-atomic-wait', 'ci-atomic-transition');
      }
    }
    clearResidualReveals(contentRoot);
    delete article.dataset.ciStreaming;
    running = false;
  };

  /** Baton-pass ("你方唱罢我登场"): fold Ci quietly, then gracefully fade-in SummaryPanel. */
  const handoffToSummary = (animateEntrance: boolean) => {
    if (batonTimerId) {
      window.clearTimeout(batonTimerId);
      batonTimerId = 0;
    }
    barHost.dataset.state = 'idle';
    if (!summaryStage) return;
    if (!animateEntrance) {
      summaryStage.dataset.stage = 'static';
      return;
    }
    batonTimerId = window.setTimeout(() => {
      summaryStage.dataset.stage = 'entered';
    }, 110);
  };

  const revealHeading = (el: HTMLElement) => {
    el.classList.remove('ci-stream-hidden');
    el.classList.add('ci-heading-sweep');
    scheduleCleanup(() => {
      el.classList.remove('ci-heading-sweep');
    }, 340);
  };

  const revealAtomic = (el: HTMLElement) => {
    const target = resolveVisualTarget(el);
    target.classList.add('ci-atomic-wait', 'ci-atomic-transition');
    el.classList.remove('ci-stream-hidden');
    if (target !== el) target.classList.remove('ci-stream-hidden');
    // Force layout once so CSS transition starts cleanly from opacity: 0 without touching `animation: prism-flow`.
    void target.offsetHeight;
    target.classList.remove('ci-atomic-wait');
    scheduleCleanup(() => {
      target.classList.remove('ci-atomic-transition');
    }, 420);
  };

  const revealBlockInstant = (block: StreamBlock) => {
    if (block.kind === 'text') {
      unwrapTextBlock(block);
    }
    const target = resolveVisualTarget(block.element);
    block.element.classList.remove('ci-stream-hidden');
    if (target !== block.element) target.classList.remove('ci-stream-hidden');
  };

  const finishImmediately = (animateSummary = false) => {
    cancelled = true;
    restoreAllBlocks();
    handoffToSummary(animateSummary);
  };

  const startStream = () => {
    if (article.hidden) return;
    restoreAllBlocks();
    cancelled = false;

    const blocks = collectBlocks(contentRoot);
    currentBlocks = blocks;
    if (!blocks.length) {
      handoffToSummary(false);
      return;
    }

    const totalPhrases = blocks.reduce((sum, block) => sum + (block.kind === 'text' ? block.tokens.length : 1), 0);
    const pacing = computeCiStreamPacing(totalPhrases, blocks.length);

    if (summaryStage) summaryStage.dataset.stage = 'waiting';
    for (const block of blocks) {
      block.element.classList.add('ci-stream-hidden');
    }

    article.dataset.ciStreaming = 'active';
    barHost.dataset.state = 'thinking';
    if (statusText) statusText.textContent = 'Ci 正在思考…';
    running = true;

    timerId = window.setTimeout(() => {
      if (cancelled || article.hidden) return;
      barHost.dataset.state = 'streaming';
      if (statusText) statusText.textContent = 'Ci 正在输出…';

      let blockIdx = 0;
      let tokenIdx = 0;
      let globalTokenCounter = 0;
      let blockOpened = false;
      const streamStartAt = performance.now();
      let nextEmitAt = streamStartAt;

      const completeAll = () => {
        for (let i = blockIdx; i < blocks.length; i++) {
          const blk = blocks[i];
          if (blk.kind === 'text' && i === blockIdx && blockOpened) {
            for (let t = tokenIdx; t < blk.tokens.length; t++) {
              blk.tokens[t].el.classList.add('is-in');
            }
            const ref = blk;
            scheduleCleanup(() => unwrapTextBlock(ref), 420);
          } else {
            revealBlockInstant(blk);
          }
        }
        delete article.dataset.ciStreaming;
        running = false;
        barHost.dataset.state = 'done';
        batonTimerId = window.setTimeout(() => {
          handoffToSummary(true);
        }, 280);
      };

      const tick = (now: number) => {
        if (cancelled || article.hidden) return;

        if (blockIdx >= blocks.length || blockIdx >= pacing.maxStreamBlocks || now - streamStartAt >= pacing.maxTotalStreamMs) {
          completeAll();
          return;
        }

        // Catch up cleanly across frames while keeping organic rhythm on 60Hz/120Hz/144Hz monitors.
        while (now >= nextEmitAt) {
          if (blockIdx >= blocks.length || blockIdx >= pacing.maxStreamBlocks) {
            completeAll();
            return;
          }

          const block = blocks[blockIdx];
          if (block.kind === 'heading') {
            revealHeading(block.element);
            blockIdx += 1;
            blockOpened = false;
            nextEmitAt += pacing.headingMs;
            continue;
          }

          if (block.kind === 'atomic') {
            revealAtomic(block.element);
            blockIdx += 1;
            blockOpened = false;
            nextEmitAt += pacing.atomicMs;
            continue;
          }

          // Text block: open container on first token, then flow natural phrases left-to-right.
          if (!blockOpened) {
            block.element.classList.remove('ci-stream-hidden');
            // Commit initial opacity: 0 for inner `.ci-tok` spans before activating the first phrase's transition.
            void block.element.offsetHeight;
            if (block.containerFade) {
              block.element.classList.add('ci-container-enter');
              const el = block.element;
              scheduleCleanup(() => el.classList.remove('ci-container-enter'), 260);
            }
            blockOpened = true;
            tokenIdx = 0;
          }

          if (tokenIdx < block.tokens.length) {
            const token = block.tokens[tokenIdx];
            token.el.classList.add('is-in');
            const stepDelay = computePhraseDelayMs(token.text, pacing.basePhraseMs, globalTokenCounter);
            tokenIdx += 1;
            globalTokenCounter += 1;
            nextEmitAt += stepDelay;
          }

          if (tokenIdx >= block.tokens.length) {
            const finishedBlock = block;
            scheduleCleanup(() => unwrapTextBlock(finishedBlock), 420);
            blockIdx += 1;
            tokenIdx = 0;
            blockOpened = false;
            nextEmitAt += pacing.blockGapMs;
          }
        }

        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
    }, pacing.thinkingMs);
  };

  const onSkip = () => finishImmediately(true);
  const onReplay = () => {
    setStreamPref(true);
    syncToggleLabel();
    startStream();
  };
  const onToggle = () => {
    const nextEnabled = isStreamDisabledByPref();
    setStreamPref(nextEnabled);
    syncToggleLabel();
    if (!nextEnabled && running) {
      finishImmediately(true);
    } else if (nextEnabled && !running) {
      startStream();
    }
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (running && event.key === 'Escape') finishImmediately(true);
  };
  const onScroll = () => {
    if (running && window.scrollY > 420) finishImmediately(true);
  };

  const articleObserver = new MutationObserver(() => {
    if (article.hidden) {
      if (running) finishImmediately(false);
      barHost.hidden = true;
    } else {
      barHost.hidden = false;
    }
  });
  articleObserver.observe(article, { attributes: true, attributeFilter: ['hidden'] });

  skipBtn?.addEventListener('click', onSkip);
  replayBtn?.addEventListener('click', onReplay);
  toggleBtn?.addEventListener('click', onToggle);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('scroll', onScroll, { passive: true });

  syncToggleLabel();

  const shouldAutoPlay = !isStreamDisabledByPref() && !isMotionReduced() && !window.location.hash && !article.hidden;

  if (shouldAutoPlay) {
    startStream();
  } else {
    clearResidualReveals(contentRoot);
    delete article.dataset.ciStreaming;
    handoffToSummary(false);
  }

  const cleanup = () => {
    restoreAllBlocks();
    articleObserver.disconnect();
    skipBtn?.removeEventListener('click', onSkip);
    replayBtn?.removeEventListener('click', onReplay);
    toggleBtn?.removeEventListener('click', onToggle);
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScroll);
  };

  activeCleanup = cleanup;
  document.addEventListener('astro:before-swap', cleanup, { once: true });
}
