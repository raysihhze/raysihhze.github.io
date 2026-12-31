export interface InsertedTextRange {
  from: number;
  to: number;
  text: string;
}

export const MAX_PARTICLE_CHARS = 36;
export const MAX_SOFT_FADE_CHARS = 180;

export type PreviewRevealMode = 'none' | 'particles' | 'soft-fade';

export interface PreviewInkDiffResult {
  mode: PreviewRevealMode;
  range: InsertedTextRange | null;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/**
 * Finds the inserted (or small replaced) substring inside `next` relative to `prev`.
 * Returns `null` for initial load, no-op diffs, pure deletions, whitespace-only edits,
 * and full-document replacements.
 */
export function findInsertedTextRange(prev: string, next: string): InsertedTextRange | null {
  if (!prev || prev === next) return null;

  const minLen = Math.min(prev.length, next.length);
  let prefixLen = 0;
  while (prefixLen < minLen && prev.charCodeAt(prefixLen) === next.charCodeAt(prefixLen)) {
    prefixLen += 1;
  }
  if (
    prefixLen > 0 &&
    prefixLen < next.length &&
    isHighSurrogate(next.charCodeAt(prefixLen - 1)) &&
    isLowSurrogate(next.charCodeAt(prefixLen))
  ) {
    prefixLen -= 1;
  }

  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prev.charCodeAt(prev.length - 1 - suffixLen) === next.charCodeAt(next.length - 1 - suffixLen)
  ) {
    suffixLen += 1;
  }
  if (
    suffixLen > 0 &&
    next.length - suffixLen > 0 &&
    next.length - suffixLen < next.length &&
    isHighSurrogate(next.charCodeAt(next.length - suffixLen - 1)) &&
    isLowSurrogate(next.charCodeAt(next.length - suffixLen))
  ) {
    suffixLen -= 1;
  }

  const from = prefixLen;
  const to = next.length - suffixLen;
  if (from >= to) return null;

  const text = next.slice(from, to);
  if (text.trim().length === 0) return null;

  if (prev.length >= 24 && prefixLen + suffixLen < prev.length * 0.25 && text.length > MAX_PARTICLE_CHARS) {
    return null;
  }

  return { from, to, text };
}

/**
 * Classifies how newly visible preview text should materialize based on edit size.
 */
export function classifyPreviewReveal(prev: string, next: string): PreviewInkDiffResult {
  const range = findInsertedTextRange(prev, next);
  if (!range) return { mode: 'none', range: null };

  const visibleCount = range.text.replace(/\s+/g, '').length;
  if (visibleCount === 0) return { mode: 'none', range: null };
  if (visibleCount <= MAX_PARTICLE_CHARS) return { mode: 'particles', range };
  if (visibleCount <= MAX_SOFT_FADE_CHARS) return { mode: 'soft-fade', range };
  return { mode: 'none', range: null };
}
