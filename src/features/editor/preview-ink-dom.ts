import type { PreviewUiState } from './preview-enhance';
import { resolveRestoredTabIndex } from './preview-sync';

const HIDDEN_PREVIEW_SELECTOR = [
  'script',
  'style',
  'svg',
  'math',
  '.katex',
  '[hidden]',
  '.tab-panel:not(.active)',
  'pre.mermaid',
  '.code-block-wrapper-toolbar-mount',
  '.mermaid-wrapper-toolbar-mount',
  '.infographic-wrapper-toolbar-mount',
  '.quiz-mount',
  '.audio-player-mount',
  '.video-player-mount',
  '.note-icon-mount',
  '.encrypted-block-mount',
  '.friend-links-grid',
  'li.quiz',
  '[data-editor-og-url]',
  '.markdown-image-error',
  '.link-preview-image-error',
].join(', ');

function isInsideHiddenPreviewRegion(node: Node, root: ParentNode): boolean {
  const directParent = node.parentElement;
  if (directParent instanceof HTMLDetailsElement && !directParent.open) return true;
  let current: Element | null = directParent;
  while (current && current !== root) {
    if (current.matches(HIDDEN_PREVIEW_SELECTOR)) {
      return true;
    }
    const parent = current.parentElement;
    if (parent instanceof HTMLDetailsElement && !parent.open && current.tagName !== 'SUMMARY') {
      return true;
    }
    current = parent;
  }
  return false;
}

/** Collects visible text nodes inside a preview root while skipping chrome mounts and hidden tabs/collapses. */
export function collectVisibleTextNodes(root: ParentNode): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || isInsideHiddenPreviewRegion(node, root)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
  }
  return nodes;
}

/**
 * Extracts the exact visible preview text from incoming sanitized HTML in an inert
 * `<template>` with saved tab/collapse states applied, so deleted characters can be
 * sampled from the still-mounted previous DOM before React replaces it.
 */
export function extractVisiblePreviewText(html: string, state: PreviewUiState): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  const fragment = template.content;

  fragment.querySelectorAll<HTMLElement>('.tab-group').forEach((group, groupIndex) => {
    const headers = Array.from(group.querySelectorAll<HTMLElement>(':scope > .tab-headers > .tab-header'));
    const panels = Array.from(group.querySelectorAll<HTMLElement>(':scope > .tab-panel'));
    const labels = headers.map((header) => header.textContent?.trim() ?? '');
    const stateKey = `${group.dataset.tabGroup ?? ''}:${groupIndex}`;
    const activeIndex = resolveRestoredTabIndex(labels, state.tabs.get(stateKey));
    panels.forEach((panel, current) => {
      panel.classList.toggle('active', current === activeIndex);
      panel.hidden = current !== activeIndex;
    });
  });

  fragment.querySelectorAll<HTMLDetailsElement>('details.collapse-block').forEach((details, collapseIndex) => {
    const savedOpen = state.collapses.get(`collapse:${collapseIndex}`);
    if (savedOpen !== undefined) details.open = savedOpen;
  });

  return collectVisibleTextNodes(fragment)
    .map((textNode) => textNode.nodeValue ?? '')
    .join('');
}

/** Wraps a UTF-16 offset range across collected text nodes in temporary span elements. */
export function wrapTextRange(nodes: Text[], from: number, to: number, className: string): HTMLSpanElement[] {
  const spans: HTMLSpanElement[] = [];
  let offset = 0;
  for (const node of nodes) {
    const length = node.nodeValue?.length ?? 0;
    const nodeStart = offset;
    const nodeEnd = offset + length;
    offset = nodeEnd;
    if (nodeEnd <= from || nodeStart >= to) continue;
    const localStart = Math.max(0, from - nodeStart);
    const localEnd = Math.min(length, to - nodeStart);
    if (localStart >= localEnd) continue;
    if (localEnd < length) node.splitText(localEnd);
    const target = localStart > 0 ? node.splitText(localStart) : node;
    const span = document.createElement('span');
    span.className = className;
    span.dataset.inkReveal = 'true';
    target.parentNode?.insertBefore(span, target);
    span.appendChild(target);
    spans.push(span);
  }
  return spans;
}

/** Restores wrapped text nodes in place and merges split siblings back together. */
export function unwrapRevealSpans(spans: HTMLSpanElement[]): void {
  const parents = new Set<Node>();
  for (const span of spans) {
    if (!span.isConnected || !span.parentNode) continue;
    const parent = span.parentNode;
    while (span.firstChild) {
      parent.insertBefore(span.firstChild, span);
    }
    parent.removeChild(span);
    parents.add(parent);
  }
  for (const parent of parents) {
    parent.normalize();
  }
}
