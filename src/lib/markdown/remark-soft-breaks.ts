/**
 * Obsidian / GitHub-style soft line breaks for Markdown paragraphs.
 * Turns single-Enter newlines (`\n`) inside MDAST `text` nodes into hard `<br>` breaks
 * without touching code blocks, inline code, math, raw HTML, or existing explicit `\` breaks.
 */

import type { Break, PhrasingContent, Root, Text } from 'mdast';
import { visit } from 'unist-util-visit';

const SOFT_BREAK_RE = /\r?\n[ \t]*/g;

export function remarkSoftBreaks() {
  return (tree: Root) => {
    visit(tree, 'text', (node: Text, index, parent) => {
      if (index === undefined || !parent || !('children' in parent)) return;
      if (!node.value.includes('\n')) return;

      const parts = node.value.split(SOFT_BREAK_RE);
      if (parts.length <= 1) return;

      const replacement: PhrasingContent[] = [];
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (part) replacement.push({ type: 'text', value: part });
        if (i < parts.length - 1) replacement.push({ type: 'break' } satisfies Break);
      }

      parent.children.splice(index, 1, ...replacement);
      return index + replacement.length;
    });
  };
}
