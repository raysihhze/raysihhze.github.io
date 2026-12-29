/**
 * Pure phrase segmentation & organic pacing helpers for GPT Luna-style liquid SSE streaming.
 * Groups prose into natural reading phrases (2-6 CJK chars / 1-2 Latin words) so text flows
 * in a continuous left-to-right alpha gradient wave rather than 1-char jitter or rigid slabs.
 */

export interface CiStreamPacing {
  thinkingMs: number;
  basePhraseMs: number;
  headingMs: number;
  atomicMs: number;
  blockGapMs: number;
  maxStreamBlocks: number;
  maxTotalStreamMs: number;
}

const ATOMIC_TAGS = new Set(['PRE', 'TABLE', 'FIGURE', 'HR', 'IFRAME', 'VIDEO', 'AUDIO', 'IMG', 'SVG']);
const ATOMIC_CLASSES = [
  'code-block-wrapper',
  'mermaid-wrapper',
  'infographic-wrapper',
  'katex-display',
  'markdown-image-wrapper',
  'markdown-image-row',
  'link-embed',
  'shoka-quiz',
  'shoka-tabs',
  'encrypted-block',
];

const TRAILING_ATTACH_RE = /^[\s，。！？、；：,.;:!?)）\]】》"'”’—–-]+$/;
const CLAUSE_END_RE = /[，、；：,;:]$/;
const SENTENCE_END_RE = /[。！？.!?]$/;
const FALLBACK_TOKEN_RE = /\s+|[A-Za-z0-9_./:-]+|[\u4e00-\u9fff]{1,2}|[^\s]/g;

let cachedSegmenter: Intl.Segmenter | null | undefined;

function getWordSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    cachedSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  } else {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

export function isAtomicStreamBlock(tagName: string, classList: readonly string[]): boolean {
  if (ATOMIC_TAGS.has(tagName.toUpperCase())) return true;
  return ATOMIC_CLASSES.some((cls) => classList.includes(cls));
}

/**
 * Splits a text node into natural reading phrases while guaranteeing lossless round-trip
 * (`segmentIntoPhrases(text).join('') === text`).
 */
export function segmentIntoPhrases(text: string): string[] {
  if (!text) return [];
  if (!text.trim()) return [text];

  const segmenter = getWordSegmenter();
  const rawParts: string[] = segmenter
    ? [...segmenter.segment(text)].map((part) => part.segment)
    : (text.match(FALLBACK_TOKEN_RE) ?? [text]);

  const phrases: string[] = [];
  let buf = '';
  let bufVisibleLen = 0;

  const flush = () => {
    if (!buf) return;
    phrases.push(buf);
    buf = '';
    bufVisibleLen = 0;
  };

  for (const part of rawParts) {
    if (!part) continue;

    // Keep whitespace and closing punctuation attached to the preceding phrase so symbols never pop in alone.
    if (TRAILING_ATTACH_RE.test(part)) {
      buf += part;
      const trimmed = part.trim();
      if (trimmed && (SENTENCE_END_RE.test(trimmed) || CLAUSE_END_RE.test(trimmed)) && bufVisibleLen >= 2) {
        flush();
      }
      continue;
    }

    const partVisibleLen = part.trim().length;
    const isLongWord = /^[A-Za-z0-9_./:-]{4,}$/.test(part);

    // Flush once the current buffer is already a comfortable natural reading phrase (~3-5 visible chars).
    if (bufVisibleLen >= 4 || (bufVisibleLen >= 2 && (isLongWord || bufVisibleLen + partVisibleLen > 6))) {
      flush();
    }

    buf += part;
    bufVisibleLen += partVisibleLen;
  }

  flush();
  return phrases;
}

export function computeCiStreamPacing(totalPhrases: number, totalBlocks: number): CiStreamPacing {
  const safePhrases = Math.max(1, totalPhrases);
  const safeBlocks = Math.max(1, totalBlocks);
  const maxStreamBlocks = Math.min(safeBlocks, 22);

  // Target ~1.5s-2.25s silky liquid glide across the initial article fold.
  const targetStreamMs = Math.min(2200, Math.max(1100, safePhrases * 24));
  const basePhraseMs = Math.min(28, Math.max(16, Math.round(targetStreamMs / safePhrases)));

  return {
    thinkingMs: 560,
    basePhraseMs,
    headingMs: 135,
    atomicMs: 130,
    blockGapMs: 42,
    maxStreamBlocks,
    maxTotalStreamMs: 2550,
  };
}

/**
 * Computes organic per-phrase emission delay with natural punctuation breath and subtle wave variation
 * so streaming feels alive rather than metronomic.
 */
export function computePhraseDelayMs(phrase: string, baseMs: number, index: number): number {
  const trimmed = phrase.trim();
  const wave = 1 + Math.sin(index * 1.65) * 0.14;

  if (!trimmed) return Math.max(12, Math.round(baseMs * 0.6));
  if (SENTENCE_END_RE.test(trimmed)) return Math.round(baseMs * 1.9 * wave);
  if (CLAUSE_END_RE.test(trimmed)) return Math.round(baseMs * 1.32 * wave);
  if (trimmed.length <= 2) return Math.round(baseMs * 0.78 * wave);
  return Math.round(baseMs * wave);
}
