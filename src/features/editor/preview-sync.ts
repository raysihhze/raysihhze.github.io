import { parseEditorDocument } from './document';

export interface PreviewSyncTarget {
  kind: 'cursor' | 'scroll';
  bodyLine: number;
  bodyLineCount: number;
  viewportRatio: number;
  scrollRatio: number;
  atBottom: boolean;
}

export interface PreviewLineAnchor {
  line: number;
  top: number;
  bottom: number;
}

export interface PreviewScrollMetrics {
  contentTop: number;
  contentBottom: number;
  viewportHeight: number;
  maxScroll: number;
}

export interface BodyLineContext {
  bodyLine: number;
  bodyLineCount: number;
  inFrontmatter: boolean;
}

export interface SavedTabSelection {
  index: number;
  label: string;
}

/** Resolve which tab index to keep active after a preview DOM re-render. */
export function resolveRestoredTabIndex(labels: readonly string[], saved?: SavedTabSelection): number {
  if (!saved || labels.length === 0) return 0;
  if (saved.label) {
    const matched = labels.indexOf(saved.label);
    if (matched >= 0) return matched;
  }
  return Math.max(0, Math.min(labels.length - 1, saved.index));
}

const SCROLL_TOP_PADDING = 12;
const MIN_CURSOR_BAND = 0.34;
const MAX_CURSOR_BAND = 0.54;
const BOTTOM_CURSOR_BAND = 0.46;

/** Map a document line number to a 1-based line inside the Markdown body (excluding frontmatter). */
export function computeBodyLineContext(source: string, docLineNumber: number, totalDocLines: number): BodyLineContext {
  const parsed = parseEditorDocument(source);
  const bodyStart = source.length - parsed.body.length;
  const frontmatterPrefix = source.slice(0, bodyStart).replace(/\r\n?/g, '\n');
  let frontmatterLines = 0;
  for (let i = 0; i < frontmatterPrefix.length; i++) {
    if (frontmatterPrefix.charCodeAt(i) === 10) frontmatterLines++;
  }
  const bodyLineCount = Math.max(1, totalDocLines - frontmatterLines);
  const inFrontmatter = frontmatterLines > 0 && docLineNumber <= frontmatterLines;
  const bodyLine = Math.max(1, Math.min(bodyLineCount, docLineNumber - frontmatterLines));
  return { bodyLine, bodyLineCount, inFrontmatter };
}

/** Validate untrusted postMessage sync payloads before scrolling the preview window. */
export function isPreviewSyncTarget(value: unknown): value is PreviewSyncTarget {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.kind === 'cursor' || candidate.kind === 'scroll') &&
    typeof candidate.bodyLine === 'number' &&
    Number.isFinite(candidate.bodyLine) &&
    typeof candidate.bodyLineCount === 'number' &&
    Number.isFinite(candidate.bodyLineCount) &&
    typeof candidate.viewportRatio === 'number' &&
    Number.isFinite(candidate.viewportRatio) &&
    typeof candidate.scrollRatio === 'number' &&
    Number.isFinite(candidate.scrollRatio) &&
    typeof candidate.atBottom === 'boolean'
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function buildMonotonicPoints(
  anchors: readonly PreviewLineAnchor[],
  bodyLineCount: number,
  contentTop: number,
  contentBottom: number,
): Array<{ line: number; y: number }> {
  const endLine = Math.max(1, bodyLineCount);
  const points: Array<{ line: number; y: number }> = [{ line: 1, y: contentTop }];
  for (const anchor of anchors) {
    if (!Number.isFinite(anchor.line) || !Number.isFinite(anchor.top)) continue;
    const prev = points[points.length - 1];
    if (anchor.line > prev.line && anchor.top >= prev.y) {
      points.push({ line: anchor.line, y: anchor.top });
    }
  }
  const last = points[points.length - 1];
  if (endLine > last.line) {
    points.push({ line: endLine, y: Math.max(last.y, contentBottom) });
  }
  return points;
}

/** Compute the target preview scrollTop from monotonic DOM line anchors and scroll metrics. */
export function computePreviewScrollTop(
  target: PreviewSyncTarget,
  anchors: readonly PreviewLineAnchor[],
  metrics: PreviewScrollMetrics,
): number {
  if (metrics.maxScroll <= 0) return 0;

  const endLine = Math.max(1, target.bodyLineCount);
  const points = buildMonotonicPoints(anchors, endLine, metrics.contentTop, metrics.contentBottom);

  const interpolateY = (line: number): number => {
    if (points.length < 2) {
      const ratio = endLine <= 1 ? 0 : clamp((line - 1) / (endLine - 1), 0, 1);
      return metrics.contentTop + ratio * (metrics.contentBottom - metrics.contentTop);
    }
    if (line <= points[0].line) return points[0].y;
    const last = points[points.length - 1];
    if (line >= last.line) return last.y;
    for (let i = 1; i < points.length; i++) {
      const next = points[i];
      if (line <= next.line) {
        const prev = points[i - 1];
        const span = next.line - prev.line;
        const t = span <= 0 ? 0 : (line - prev.line) / span;
        return prev.y + t * (next.y - prev.y);
      }
    }
    return last.y;
  };

  if (target.kind === 'scroll') {
    if (target.scrollRatio <= 0.005) return 0;
    if (target.atBottom || target.scrollRatio >= 0.995) return metrics.maxScroll;
    const anchorY = interpolateY(target.bodyLine);
    const padding = target.bodyLine > 1 ? SCROLL_TOP_PADDING : 0;
    return clamp(anchorY - padding, 0, metrics.maxScroll);
  }

  if (target.bodyLine <= 1 && target.scrollRatio <= 0.02) return 0;
  if (target.atBottom) {
    const targetY = Math.max(interpolateY(target.bodyLine), metrics.contentBottom);
    return clamp(targetY - BOTTOM_CURSOR_BAND * metrics.viewportHeight, 0, metrics.maxScroll);
  }
  const anchorY = interpolateY(target.bodyLine);
  const band = clamp(target.viewportRatio, MIN_CURSOR_BAND, MAX_CURSOR_BAND) * metrics.viewportHeight;
  return clamp(anchorY - band, 0, metrics.maxScroll);
}
