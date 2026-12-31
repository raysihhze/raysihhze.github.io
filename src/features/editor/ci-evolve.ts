/**
 * Pure source extraction and frontmatter/body merge helpers for `/editor`「Ci · 编辑进化」.
 *
 * Designed so applying any subset of Ci suggestions produces ONE merged source string,
 * letting CodeMirror apply it in a single transaction that `Ctrl+Z` reverts in one step.
 */

import type { CiEvolveResult } from '../ci';
import { parseEditorDocument, updateEditorProperty } from './document';

export interface EvolveApplySelection {
  applyBody: boolean;
  applyTitle: boolean;
  applyDescription: boolean;
  applyCategories: boolean;
  applyTags: boolean;
}

const FRONTMATTER_PATTERN = /^(?:\uFEFF)?---\r?\n((?:[\s\S]*?\r?\n)?)---(?:\r?\n|$)/;

/** Normalize a YAML string or nested string list into a trimmed, deduplicated string array. */
export function normalizeEvolveList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value.flat(Infinity)) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

/** Extract the Markdown body without YAML frontmatter for Ci's `evolve` action. */
export function extractEvolveBody(source: string): string {
  return parseEditorDocument(source).body;
}

/** Return true when `result` carries a non-empty body rewrite eligible for application. */
export function hasApplicableEvolveBody(source: string, result: CiEvolveResult): boolean {
  if (result.mode !== 'full' || typeof result.body !== 'string' || !result.body.trim()) return false;
  return (
    normalizeLineEndings(result.body, '\n').replace(/^\n+/, '') !==
    normalizeLineEndings(extractEvolveBody(source), '\n').replace(/^\n+/, '')
  );
}

function detectEol(source: string, frontmatterMatch: RegExpExecArray | null): '\r\n' | '\n' {
  if (frontmatterMatch) return frontmatterMatch[0].includes('\r\n') ? '\r\n' : '\n';
  return source.includes('\r\n') ? '\r\n' : '\n';
}

function normalizeLineEndings(text: string, eol: '\r\n' | '\n'): string {
  return text.replace(/\r\n?|\n/g, eol);
}

function applyMetadataFields(source: string, result: CiEvolveResult, selection: EvolveApplySelection): string {
  const { metadata } = result;
  let next = source;
  let touched = false;
  const hadFrontmatter = FRONTMATTER_PATTERN.test(source);
  const originalEol = detectEol(source, FRONTMATTER_PATTERN.exec(source));

  if (selection.applyTitle && typeof metadata.title === 'string' && metadata.title.trim()) {
    next = updateEditorProperty(next, 'title', metadata.title.trim());
    touched = true;
  }
  if (selection.applyDescription && typeof metadata.description === 'string' && metadata.description.trim()) {
    next = updateEditorProperty(next, 'description', metadata.description.trim());
    touched = true;
  }
  if (selection.applyCategories) {
    const categories = normalizeEvolveList(metadata.categories);
    if (categories.length > 0) {
      next = updateEditorProperty(next, 'categories', categories);
      touched = true;
    }
  }
  if (selection.applyTags) {
    const tags = normalizeEvolveList(metadata.tags);
    if (tags.length > 0) {
      next = updateEditorProperty(next, 'tags', tags);
      touched = true;
    }
  }

  // `updateEditorProperty` defaults newly created frontmatter to LF when the input had none;
  // match the original CRLF line endings without modifying the untouched body bytes.
  if (touched && !hadFrontmatter && originalEol === '\r\n') {
    const match = FRONTMATTER_PATTERN.exec(next);
    if (match && !match[0].includes('\r\n')) {
      next = `${match[0].replace(/\n/g, '\r\n')}${next.slice(match[0].length)}`;
    }
  }

  return next;
}

/**
 * Merge selected parts of a `CiEvolveResult` into `source`, returning a single updated document string.
 *
 * - Preserves untouched frontmatter fields (`date`, `link`, `draft`, `colophon`, `sticky`, `cover`, comments).
 * - Preserves original BOM and line endings (LF vs CRLF).
 * - Never wipes the body when `mode === 'metadata'` or `result.body` is empty/whitespace.
 */
export function applyEvolveSelection(source: string, result: CiEvolveResult, selection: EvolveApplySelection): string {
  const shouldApplyBody =
    selection.applyBody && result.mode === 'full' && typeof result.body === 'string' && result.body.trim().length > 0;

  let next = applyMetadataFields(source, result, selection);

  if (!shouldApplyBody) return next;

  const frontmatterMatch = FRONTMATTER_PATTERN.exec(next);
  const eol = detectEol(source, FRONTMATTER_PATTERN.exec(source));
  const cleanBody = normalizeLineEndings(result.body as string, eol).replace(/^(?:\r?\n)+/, '');

  if (!frontmatterMatch) {
    const bom = next.startsWith('\uFEFF') ? '\uFEFF' : '';
    return `${bom}${cleanBody}`;
  }

  const rawHeader = frontmatterMatch[0];
  const headerWithEol = rawHeader.endsWith('\n') ? rawHeader : `${rawHeader}${eol}`;
  next = `${headerWithEol}${eol}${cleanBody}`;
  return next;
}
