/**
 * Obsidian-style Live Preview extension for CodeMirror 6.
 *
 * Lines touched by the current selection show raw Markdown syntax for frictionless editing;
 * untouched lines render headings, emphasis, inline code, links, checkboxes, callouts,
 * blockquotes, horizontal rules, code blocks, math, and inline image previews in place.
 */

import { type Extension, type Range, StateEffect, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { resolveStagedImageUrl } from './image-store';

/** Dispatched when new local pasted images finish staging so inline image widgets refresh. */
export const refreshLivePreviewEffect = StateEffect.define<null>();

class BulletWidget extends WidgetType {
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-lp-bullet';
    span.textContent = '•';
    return span;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly pos: number,
  ) {
    super();
  }

  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'cm-lp-checkbox';
    input.setAttribute('aria-label', this.checked ? '已完成任务' : '未完成任务');
    input.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const next = this.checked ? ' ' : 'x';
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 1, insert: next },
      });
    });
    return input;
  }

  ignoreEvent() {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM() {
    const hr = document.createElement('hr');
    hr.className = 'cm-lp-hr';
    return hr;
  }
}

class ImagePreviewWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }

  eq(other: ImagePreviewWidget) {
    return other.src === this.src && other.alt === this.alt;
  }

  toDOM() {
    const figure = document.createElement('figure');
    figure.className = 'cm-lp-image-figure';
    const img = document.createElement('img');
    img.src = resolveStagedImageUrl(this.src) ?? this.src;
    img.alt = this.alt;
    img.loading = 'lazy';
    img.className = 'cm-lp-image';
    figure.append(img);
    if (this.alt && this.alt !== '图片') {
      const caption = document.createElement('figcaption');
      caption.className = 'cm-lp-image-caption';
      caption.textContent = this.alt;
      figure.append(caption);
    }
    return figure;
  }

  ignoreEvent() {
    return false;
  }
}

function getActiveLineNumbers(state: {
  doc: { lineAt: (pos: number) => { number: number } };
  selection: { ranges: readonly { from: number; to: number }[] };
}): Set<number> {
  const active = new Set<number>();
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endLine = state.doc.lineAt(range.to).number;
    for (let line = startLine; line <= endLine; line++) active.add(line);
  }
  return active;
}

function buildDecorations(doc: EditorView['state']['doc'], activeLines: Set<number>): DecorationSet {
  const items: Range<Decoration>[] = [];
  const totalLines = doc.lines;

  // Detect optional YAML frontmatter at line 1
  let frontmatterEnd = 0;
  if (totalLines >= 2 && doc.line(1).text.trim() === '---') {
    for (let i = 2; i <= totalLines; i++) {
      if (doc.line(i).text.trim() === '---') {
        frontmatterEnd = i;
        break;
      }
    }
  }

  let inCodeFence = false;
  let calloutKind: string | null = null;
  let inMathBlock = false;

  for (let lineNo = 1; lineNo <= totalLines; lineNo++) {
    const line = doc.line(lineNo);
    const text = line.text;
    const trimmed = text.trim();
    const isActive = activeLines.has(lineNo);

    if (frontmatterEnd > 0 && lineNo <= frontmatterEnd) {
      items.push(Decoration.line({ class: 'cm-lp-frontmatter' }).range(line.from));
      continue;
    }

    // Fenced code blocks
    if (/^\s*```/.test(text)) {
      inCodeFence = !inCodeFence;
      items.push(Decoration.line({ class: 'cm-lp-code-fence' }).range(line.from));
      continue;
    }
    if (inCodeFence) {
      items.push(Decoration.line({ class: 'cm-lp-code-line' }).range(line.from));
      continue;
    }

    // Block math $$
    if (/^\s*\$\$\s*$/.test(text)) {
      inMathBlock = !inMathBlock;
      items.push(Decoration.line({ class: 'cm-lp-math-delim' }).range(line.from));
      continue;
    }
    if (inMathBlock) {
      items.push(Decoration.line({ class: 'cm-lp-math-block' }).range(line.from));
      continue;
    }

    // Callouts :::info / :::note / :::warning / :::encrypted ... :::
    if (calloutKind !== null && /^:::\s*$/.test(trimmed)) {
      items.push(
        Decoration.line({ class: `cm-lp-callout cm-lp-callout-${calloutKind} cm-lp-callout-delim cm-lp-callout-end` }).range(
          line.from,
        ),
      );
      calloutKind = null;
      continue;
    }
    if (calloutKind === null) {
      const calloutOpen = /^:::(info|note|primary|tip|warning|danger|success|default|encrypted)(?:\s|\{|$)/i.exec(trimmed);
      if (calloutOpen) {
        calloutKind = calloutOpen[1].toLowerCase();
        items.push(
          Decoration.line({
            class: `cm-lp-callout cm-lp-callout-${calloutKind} cm-lp-callout-delim cm-lp-callout-start`,
          }).range(line.from),
        );
        continue;
      }
    }
    if (calloutKind !== null) {
      items.push(Decoration.line({ class: `cm-lp-callout cm-lp-callout-${calloutKind}` }).range(line.from));
    }

    // Horizontal rule
    if (!isActive && /^\s*([-*_])\1{2,}\s*$/.test(text)) {
      items.push(Decoration.replace({ widget: new HrWidget() }).range(line.from, line.to));
      continue;
    }

    // Headings # .. ######
    const heading = /^(#{1,6})\s+/.exec(text);
    if (heading) {
      const level = heading[1].length;
      items.push(Decoration.line({ class: `cm-lp-heading cm-lp-h${level}` }).range(line.from));
      if (!isActive) {
        items.push(Decoration.replace({}).range(line.from, line.from + heading[0].length));
      }
    }

    // Blockquote
    const quote = /^(\s*>\s?)/.exec(text);
    if (quote) {
      items.push(Decoration.line({ class: 'cm-lp-blockquote' }).range(line.from));
      if (!isActive) {
        items.push(Decoration.replace({}).range(line.from, line.from + quote[0].length));
      }
    }

    // Task checkbox list item: - [ ] / - [x]
    const task = /^(\s*[-*+]\s+)\[([ xX])\](\s+)/.exec(text);
    if (task) {
      const checked = task[2].toLowerCase() === 'x';
      const checkCharPos = line.from + task[1].length + 1;
      if (!isActive) {
        items.push(
          Decoration.replace({ widget: new CheckboxWidget(checked, checkCharPos) }).range(
            line.from + task[1].length - 2,
            line.from + task[1].length + 3,
          ),
        );
      }
      if (checked) {
        items.push(Decoration.line({ class: 'cm-lp-task-done' }).range(line.from));
      }
    } else {
      // Unordered list bullet
      const bullet = /^(\s*)([-*+])(\s+)/.exec(text);
      if (bullet && !isActive) {
        const start = line.from + bullet[1].length;
        items.push(Decoration.replace({ widget: new BulletWidget() }).range(start, start + 1));
      }
    }

    // Standalone image line: ![alt](url) — always show live image preview block below the line
    const standaloneImg = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/.exec(text);
    if (standaloneImg) {
      const [, alt, src] = standaloneImg;
      if (!isActive) {
        items.push(Decoration.replace({ widget: new ImagePreviewWidget(src, alt) }).range(line.from, line.to));
      } else {
        items.push(Decoration.widget({ widget: new ImagePreviewWidget(src, alt), side: 1, block: true }).range(line.to));
      }
      continue;
    }

    if (isActive) continue;

    // Inline code `...`
    const inlineCodeRanges: Array<[number, number]> = [];
    for (const m of text.matchAll(/`([^`\n]+)`/g)) {
      if (m.index === undefined) continue;
      const start = line.from + m.index;
      const end = start + m[0].length;
      inlineCodeRanges.push([start, end]);
      items.push(Decoration.replace({}).range(start, start + 1));
      items.push(Decoration.mark({ class: 'cm-lp-inline-code' }).range(start + 1, end - 1));
      items.push(Decoration.replace({}).range(end - 1, end));
    }

    const insideCode = (from: number, to: number) => inlineCodeRanges.some(([cFrom, cTo]) => from < cTo && to > cFrom);

    // Inline bold **text**
    for (const m of text.matchAll(/\*\*([^*\n]+)\*\*/g)) {
      if (m.index === undefined) continue;
      const start = line.from + m.index;
      const end = start + m[0].length;
      if (insideCode(start, end)) continue;
      items.push(Decoration.replace({}).range(start, start + 2));
      items.push(Decoration.mark({ class: 'cm-lp-bold' }).range(start + 2, end - 2));
      items.push(Decoration.replace({}).range(end - 2, end));
    }

    // Inline strikethrough ~~text~~
    for (const m of text.matchAll(/~~([^~\n]+)~~/g)) {
      if (m.index === undefined) continue;
      const start = line.from + m.index;
      const end = start + m[0].length;
      if (insideCode(start, end)) continue;
      items.push(Decoration.replace({}).range(start, start + 2));
      items.push(Decoration.mark({ class: 'cm-lp-strike' }).range(start + 2, end - 2));
      items.push(Decoration.replace({}).range(end - 2, end));
    }

    // Inline highlight ==text==
    for (const m of text.matchAll(/==([^=\n]+)==/g)) {
      if (m.index === undefined) continue;
      const start = line.from + m.index;
      const end = start + m[0].length;
      if (insideCode(start, end)) continue;
      items.push(Decoration.replace({}).range(start, start + 2));
      items.push(Decoration.mark({ class: 'cm-lp-highlight' }).range(start + 2, end - 2));
      items.push(Decoration.replace({}).range(end - 2, end));
    }

    // Inline links [label](url) (skip images ![...])
    for (const m of text.matchAll(/(?<!!)\[([^\]]+)\]\(([^)\s]+)\)/g)) {
      if (m.index === undefined) continue;
      const start = line.from + m.index;
      const labelEnd = start + 1 + m[1].length;
      const end = start + m[0].length;
      if (insideCode(start, end)) continue;
      items.push(Decoration.replace({}).range(start, start + 1));
      items.push(Decoration.mark({ class: 'cm-lp-link' }).range(start + 1, labelEnd));
      items.push(Decoration.replace({}).range(labelEnd, end));
    }

    // Inline math $...$
    for (const m of text.matchAll(/(?<!\$)\$([^$\n]+)\$(?!\$)/g)) {
      if (m.index === undefined) continue;
      const start = line.from + m.index;
      const end = start + m[0].length;
      if (insideCode(start, end)) continue;
      items.push(Decoration.replace({}).range(start, start + 1));
      items.push(Decoration.mark({ class: 'cm-lp-math-inline' }).range(start + 1, end - 1));
      items.push(Decoration.replace({}).range(end - 1, end));
    }
  }

  return Decoration.set(items, true);
}

export const livePreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildDecorations(state.doc, getActiveLineNumbers(state));
  },
  update(decorations, tr) {
    const refreshed = tr.effects.some((e) => e.is(refreshLivePreviewEffect));
    if (tr.docChanged || tr.selection || refreshed) {
      return buildDecorations(tr.state.doc, getActiveLineNumbers(tr.state));
    }
    return decorations;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function obsidianLivePreview(): Extension {
  return [livePreviewField];
}
