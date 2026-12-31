export interface TextRange {
  from: number;
  to: number;
  text: string;
}

export type InsertedTextRange = TextRange;

export const MAX_PARTICLE_CHARS = 36;
export const MAX_SOFT_FADE_CHARS = 180;

export type PreviewRevealMode = 'none' | 'particles' | 'soft-fade';
export type PreviewDeleteMode = 'none' | 'particles';

export interface PreviewInkDiffResult {
  mode: PreviewRevealMode;
  range: TextRange | null;
}

export interface PreviewDeleteDiffResult {
  mode: PreviewDeleteMode;
  range: TextRange | null;
}

export interface PreviewInkDiff {
  inserted: PreviewInkDiffResult;
  deleted: PreviewDeleteDiffResult;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function splitsSurrogateAt(value: string, index: number): boolean {
  return (
    index > 0 && index < value.length && isHighSurrogate(value.charCodeAt(index - 1)) && isLowSurrogate(value.charCodeAt(index))
  );
}

function computeCommonBounds(prev: string, next: string): { prefixLen: number; suffixLen: number } {
  const minLen = Math.min(prev.length, next.length);
  let prefixLen = 0;
  while (prefixLen < minLen && prev.charCodeAt(prefixLen) === next.charCodeAt(prefixLen)) {
    prefixLen += 1;
  }
  if (splitsSurrogateAt(prev, prefixLen) || splitsSurrogateAt(next, prefixLen)) {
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
  if (suffixLen > 0 && (splitsSurrogateAt(prev, prev.length - suffixLen) || splitsSurrogateAt(next, next.length - suffixLen))) {
    suffixLen -= 1;
  }

  return { prefixLen, suffixLen };
}

/**
 * Computes both inserted (`next`) and deleted (`prev`) text slices so the preview can
 * coalesce newly typed strokes and dissolve removed strokes symmetrically.
 */
export function diffPreviewInk(prev: string, next: string): PreviewInkDiff {
  const noneInserted: PreviewInkDiffResult = { mode: 'none', range: null };
  const noneDeleted: PreviewDeleteDiffResult = { mode: 'none', range: null };
  if (!prev || prev === next) return { inserted: noneInserted, deleted: noneDeleted };

  const { prefixLen, suffixLen } = computeCommonBounds(prev, next);

  const delFrom = prefixLen;
  const delTo = prev.length - suffixLen;
  const delText = delFrom < delTo ? prev.slice(delFrom, delTo) : '';
  const delVisible = delText.replace(/\s+/g, '').length;

  const insFrom = prefixLen;
  const insTo = next.length - suffixLen;
  const insText = insFrom < insTo ? next.slice(insFrom, insTo) : '';
  const insVisible = insText.replace(/\s+/g, '').length;

  const isLargeReplace =
    prev.length >= 24 &&
    prefixLen + suffixLen < prev.length * 0.25 &&
    (insText.length > MAX_PARTICLE_CHARS || delText.length > MAX_PARTICLE_CHARS);

  const suppressAll = isLargeReplace || insVisible > MAX_SOFT_FADE_CHARS;

  let inserted: PreviewInkDiffResult = noneInserted;
  if (!suppressAll && insVisible > 0) {
    const range: TextRange = { from: insFrom, to: insTo, text: insText };
    inserted = {
      mode: insVisible <= MAX_PARTICLE_CHARS ? 'particles' : 'soft-fade',
      range,
    };
  }

  let deleted: PreviewDeleteDiffResult = noneDeleted;
  if (!suppressAll && delVisible > 0 && delVisible <= MAX_PARTICLE_CHARS) {
    deleted = {
      mode: 'particles',
      range: { from: delFrom, to: delTo, text: delText },
    };
  }

  return { inserted, deleted };
}

/**
 * Finds the inserted (or small replaced) substring inside `next` relative to `prev`.
 * Returns `null` for initial load, no-op diffs, pure deletions, whitespace-only edits,
 * and full-document replacements.
 */
export function findInsertedTextRange(prev: string, next: string): InsertedTextRange | null {
  if (!prev || prev === next) return null;
  const { prefixLen, suffixLen } = computeCommonBounds(prev, next);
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
  return diffPreviewInk(prev, next).inserted;
}
