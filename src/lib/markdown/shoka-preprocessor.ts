/**
 * Shoka syntax preprocessor
 *
 * Transforms Shoka-specific syntax in raw Markdown BEFORE the remark parser
 * processes it. This is necessary because some Shoka syntax conflicts with
 * standard Markdown/GFM parsing:
 *
 * - `+++style Title` would be parsed as thematicBreak
 * - `~sub~` would be parsed as GFM strikethrough (~~ is delete)
 * - `{% links %}...{% endlinks %}` YAML content would be parsed as lists
 * - `:::style` is fine (remark sees it as paragraph text) but nested content
 *   with lists would be problematic
 *
 * This preprocessor converts block-level Shoka syntax into HTML before
 * remark parsing. Inline syntax (++ins++, ==mark==, !!spoiler!!, {^ruby})
 * is handled by remark plugins since those don't conflict with Markdown.
 */
import YAML from 'js-yaml';
import {
  escapeHtml,
  type FriendLinkData,
  type MediaItem,
  renderAudioMedia,
  renderFriendLinks,
  renderVideoMedia,
} from './shoka-renderers';
import { SHOKA_RUBY_PATTERN } from './shoka-ruby-pattern';

interface ContainerOptions {
  enableContainers?: boolean;
  enableHexoTags?: boolean;
}

/** Maximum nesting depth for recursive container processing */
const MAX_CONTAINER_DEPTH = 10;
const NOTE_TYPES = '(?:default|primary|info|success|warning|danger)';

interface ContainerResult {
  lines: string[];
  lineMap: number[];
}

/**
 * Process container syntax (:::, +++, ;;;) and Hexo tags in raw markdown text.
 * Returns both transformed lines and a 1-based `lineMap` mapping each output line
 * back to its original 1-based source line number.
 */
function processContainersWithLineMap(
  lines: string[],
  opts: ContainerOptions = {},
  _depth = 0,
  lineOffset = 1,
): ContainerResult {
  // Guard against excessive nesting (malicious or accidental)
  if (_depth >= MAX_CONTAINER_DEPTH) {
    return { lines: [...lines], lineMap: lines.map((_, idx) => lineOffset + idx) };
  }
  const containers = opts.enableContainers !== false;
  const hexoTags = opts.enableHexoTags !== false;
  const output: string[] = [];
  const lineMap: number[] = [];
  let i = 0;

  const pushLine = (value: string, sourceLine: number) => {
    if (value.includes('\n')) {
      for (const part of value.split('\n')) {
        output.push(part);
        lineMap.push(sourceLine);
      }
      return;
    }
    output.push(value);
    lineMap.push(sourceLine);
  };

  const pushResult = (result: ContainerResult) => {
    for (let k = 0; k < result.lines.length; k++) {
      output.push(result.lines[k]);
      lineMap.push(result.lineMap[k]);
    }
  };

  // Track tab groups for grouping consecutive ;;; with same id
  let pendingTabId: string | null = null;
  let pendingTabs: { name: string; lines: string[]; startLine: number; innerStartLine: number; endLine: number }[] = [];

  function flushTabs() {
    if (pendingTabs.length === 0 || !pendingTabId) return;
    const groupId = pendingTabId;
    const firstStart = pendingTabs[0].startLine;
    const lastEnd = pendingTabs[pendingTabs.length - 1].endLine;

    pushLine('', firstStart);
    pushLine(`<div class="tab-group" data-tab-group="${escapeHtml(groupId)}">`, firstStart);
    pushLine(`<div class="tab-headers" role="tablist">`, firstStart);
    for (let t = 0; t < pendingTabs.length; t++) {
      const isActive = t === 0;
      pushLine(
        `<button class="tab-header" role="tab" aria-selected="${isActive}" data-tab-index="${t}" data-tab-group="${escapeHtml(groupId)}">${escapeHtml(pendingTabs[t].name)}</button>`,
        pendingTabs[t].startLine,
      );
    }
    pushLine('</div>', firstStart);
    for (let t = 0; t < pendingTabs.length; t++) {
      const isActive = t === 0;
      const tab = pendingTabs[t];
      pushLine(`<div class="tab-panel${isActive ? ' active' : ''}" role="tabpanel" data-tab-index="${t}">`, tab.startLine);
      pushLine('', tab.startLine);
      // Recursively process inner content while preserving exact raw source line numbers
      pushResult(processContainersWithLineMap(tab.lines, opts, _depth + 1, tab.innerStartLine));
      pushLine('', tab.endLine);
      pushLine('</div>', tab.endLine);
    }
    pushLine('</div>', lastEnd);
    pushLine('', lastEnd);

    pendingTabs = [];
    pendingTabId = null;
  }

  // Track code fences to avoid processing container syntax inside them
  let inCodeFence = false;
  let codeFenceChar = '';
  let codeFenceLen = 0;

  while (i < lines.length) {
    const line = lines[i];
    const currentSourceLine = lineOffset + i;

    // Detect code fence boundaries (``` or ~~~ with 3+ chars)
    const fenceMatch = line.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const matchChar = fenceMatch[1][0];
      const matchLen = fenceMatch[1].length;
      if (!inCodeFence) {
        inCodeFence = true;
        codeFenceChar = matchChar;
        codeFenceLen = matchLen;
        flushTabs();
        pushLine(line, currentSourceLine);
        i++;
        continue;
      }
      // Closing fence: same char, at least same length, only whitespace after
      if (matchChar === codeFenceChar && matchLen >= codeFenceLen && /^(`{3,}|~{3,})\s*$/.test(line)) {
        inCodeFence = false;
        codeFenceChar = '';
        codeFenceLen = 0;
        pushLine(line, currentSourceLine);
        i++;
        continue;
      }
    }

    // Inside code fence → pass through unchanged
    if (inCodeFence) {
      pushLine(line, currentSourceLine);
      i++;
      continue;
    }

    // ::: note block
    const noteMatch = containers && line.match(new RegExp(`^:::(${NOTE_TYPES})(?:\\s+(no-icon))?\\s*$`));
    if (noteMatch) {
      flushTabs();
      const style = noteMatch[1];
      const noIcon = noteMatch[2] === 'no-icon';
      const startLine = currentSourceLine;
      const innerStartLine = currentSourceLine + 1;
      const innerLines: string[] = [];
      i++;
      let depth = 1;
      let endLine = startLine;
      while (i < lines.length && depth > 0) {
        endLine = lineOffset + i;
        if (/^:::\s*$/.test(lines[i])) {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        } else if (new RegExp(`^:::${NOTE_TYPES}(?:\\s+(no-icon))?\\s*$`).test(lines[i])) {
          depth++;
        }
        innerLines.push(lines[i]);
        i++;
      }
      const noIconClass = noIcon ? ' no-icon' : '';
      pushLine('', startLine);
      pushLine(`<div class="note-block note-${style}${noIconClass}">`, startLine);
      pushLine('', startLine);
      pushResult(processContainersWithLineMap(innerLines, opts, _depth + 1, innerStartLine));
      pushLine('', endLine);
      pushLine('</div>', endLine);
      pushLine('', endLine);
      continue;
    }

    // +++ collapse block
    const collapseMatch = containers && line.match(/^\+\+\+(\w+)\s+(.+)$/);
    if (collapseMatch) {
      flushTabs();
      const style = collapseMatch[1];
      const title = collapseMatch[2];
      const startLine = currentSourceLine;
      const innerStartLine = currentSourceLine + 1;
      const innerLines: string[] = [];
      i++;
      let depth = 1;
      let endLine = startLine;
      while (i < lines.length && depth > 0) {
        endLine = lineOffset + i;
        if (/^\+\+\+\s*$/.test(lines[i])) {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        } else if (/^\+\+\+\w+\s+.+$/.test(lines[i])) {
          depth++;
        }
        innerLines.push(lines[i]);
        i++;
      }
      pushLine('', startLine);
      pushLine(`<details class="collapse-block collapse-${style}">`, startLine);
      pushLine(`<summary>${escapeHtml(title)}</summary>`, startLine);
      pushLine(`<div class="collapse-content">`, startLine);
      pushLine('', startLine);
      pushResult(processContainersWithLineMap(innerLines, opts, _depth + 1, innerStartLine));
      pushLine('', endLine);
      pushLine('</div>', endLine);
      pushLine('</details>', endLine);
      pushLine('', endLine);
      continue;
    }

    // ;;; tab panel
    const tabMatch = containers && line.match(/^;;;(\S+)\s+(.+)$/);
    if (tabMatch) {
      const tabId = tabMatch[1];
      const tabName = tabMatch[2];
      const startLine = currentSourceLine;
      const innerStartLine = currentSourceLine + 1;
      const innerLines: string[] = [];
      i++;
      let depth = 1;
      let endLine = startLine;
      while (i < lines.length && depth > 0) {
        endLine = lineOffset + i;
        if (/^;;;\s*$/.test(lines[i])) {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        } else if (/^;;;\S+\s+.+$/.test(lines[i])) {
          depth++;
        }
        innerLines.push(lines[i]);
        i++;
      }

      if (pendingTabId === tabId) {
        pendingTabs.push({ name: tabName, lines: innerLines, startLine, innerStartLine, endLine });
      } else {
        flushTabs();
        pendingTabId = tabId;
        pendingTabs = [{ name: tabName, lines: innerLines, startLine, innerStartLine, endLine }];
      }
      continue;
    }

    // {% links %} ... {% endlinks %}
    if (hexoTags && line.trim() === '{% links %}') {
      flushTabs();
      const startLine = currentSourceLine;
      const yamlLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '{% endlinks %}') {
        yamlLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip endlinks

      try {
        const data = YAML.load(yamlLines.join('\n')) as FriendLinkData[];
        if (Array.isArray(data)) {
          pushLine('', startLine);
          pushLine(renderFriendLinks(data), startLine);
          pushLine('', startLine);
        }
      } catch {
        pushLine(`<!-- Failed to parse links YAML -->`, startLine);
      }
      continue;
    }

    // {% media audio/video %} ... {% endmedia %}
    const mediaMatch = hexoTags && line.trim().match(/^{% media (audio|video) %}$/);
    if (mediaMatch) {
      flushTabs();
      const startLine = currentSourceLine;
      const mediaType = mediaMatch[1];
      const yamlLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '{% endmedia %}') {
        yamlLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip endmedia

      try {
        const data = YAML.load(yamlLines.join('\n')) as MediaItem[];
        if (Array.isArray(data)) {
          if (mediaType === 'audio') {
            pushLine('', startLine);
            pushLine(renderAudioMedia(data), startLine);
            pushLine('', startLine);
          } else {
            pushLine('', startLine);
            pushLine(renderVideoMedia(data), startLine);
            pushLine('', startLine);
          }
        }
      } catch {
        pushLine(`<!-- Failed to parse media YAML -->`, startLine);
      }
      continue;
    }

    // Don't flush pending tabs on empty lines — consecutive ;;; blocks
    // are separated by blank lines but should still group together.
    if (pendingTabId && line.trim() === '') {
      i++;
      continue;
    }
    flushTabs();
    pushLine(line, currentSourceLine);
    i++;
  }

  flushTabs();
  return { lines: output, lineMap };
}

/**
 * Process escaped Shoka delimiters (\++, \==, \!!) by inserting HTML comments
 * to break token pairing. Must run before remark parsing since `\` escapes
 * are consumed by the Markdown parser before remark plugins see the text.
 *
 * `\++` or `\+\+` → `+<!-- -->+` (breaks ++ token matching, renders as ++)
 */
function processEscapedDelimiters(text: string): string {
  // Per-character escapes (\+\+, \=\=, \!\!) must run before delimiter escapes
  // (\++, \==, \!!) to avoid partial matches leaving a dangling backslash
  text = text.replace(/\\([+=!])\\\1/g, '$1<!-- -->$1');
  text = text.replace(/\\([+=!])\1(?!\1)/g, '$1<!-- -->$1');
  return text;
}

/**
 * Process inline ~sub~ and ^sup^ syntax, skipping protected regions.
 * Must be done before GFM parsing to avoid ~text~ being treated as strikethrough.
 */
function processInlineSuperSub(text: string): string {
  return processOutsideProtectedRegions(
    text,
    (segment) => {
      // Replace ~sub~ (single tilde, not ~~) with <sub> — escape content to prevent XSS
      segment = segment.replace(/(?<![~\\])~([^~\s]+)~(?!~)/g, (_, content) => `<sub>${escapeHtml(content)}</sub>`);
      // Replace ^sup^ with <sup> — escape content to prevent XSS
      segment = segment.replace(/(?<![\\^])\^([^^\s]+)\^/g, (_, content) => `<sup>${escapeHtml(content)}</sup>`);
      return segment;
    },
    { protectRuby: true },
  );
}

/**
 * Split text into protected and unprotected segments, applying `fn` only to unprotected parts.
 * Protected regions: code fences (```/~~~), inline code (`...`), math ($$...$$, $...$), optionally Ruby.
 */
function processOutsideProtectedRegions(text: string, fn: (segment: string) => string, { protectRuby = false } = {}): string {
  // Ruby must reach remarkShokaRuby intact: its carets are not superscript delimiters.
  const protectedRegex = new RegExp(
    `${/(^`{3,}.*\n[\s\S]*?^`{3,}\s*$|^~{3,}.*\n[\s\S]*?^~{3,}\s*$|`[^`\n]+`|\$\$[\s\S]*?\$\$|\$[^$\n]+?\$)/.source}${protectRuby ? `|${SHOKA_RUBY_PATTERN.source}` : ''}`,
    'gm',
  );
  let lastIndex = 0;
  const parts: string[] = [];

  for (let match = protectedRegex.exec(text); match !== null; match = protectedRegex.exec(text)) {
    if (match.index > lastIndex) {
      parts.push(fn(text.slice(lastIndex, match.index)));
    }
    parts.push(match[0]);
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    parts.push(fn(text.slice(lastIndex)));
  }

  return parts.length > 0 ? parts.join('') : fn(text);
}

/**
 * Main preprocessor function returning both the transformed text and a 1-based line map
 * mapping each transformed line back to its original 1-based source line number.
 */
export function preprocessShokaSyntaxWithLineMap(
  source: string,
  options?: {
    enableContainers?: boolean;
    enableHexoTags?: boolean;
    enableSuperSub?: boolean;
  },
): { text: string; lineMap: number[] } {
  const rawLines = source.split(/\r?\n/);
  let result = source;
  let lineMap: number[] = rawLines.map((_, idx) => idx + 1);

  // Process block-level containers and Hexo tags
  if (options?.enableContainers !== false || options?.enableHexoTags !== false) {
    const processed = processContainersWithLineMap(rawLines, {
      enableContainers: options?.enableContainers,
      enableHexoTags: options?.enableHexoTags,
    });
    result = processed.lines.join('\n');
    lineMap = processed.lineMap;
  }

  // Process escaped delimiters before remark parsing consumes backslashes
  result = processOutsideProtectedRegions(result, processEscapedDelimiters);

  // Process inline sub/sup before GFM strikethrough conflicts
  if (options?.enableSuperSub !== false) {
    result = processInlineSuperSub(result);
  }

  return { text: result, lineMap };
}

/**
 * Main preprocessor function.
 * Transforms raw Markdown source text before remark parsing.
 */
export function preprocessShokaSyntax(
  source: string,
  options?: {
    enableContainers?: boolean;
    enableHexoTags?: boolean;
    enableSuperSub?: boolean;
  },
): string {
  return preprocessShokaSyntaxWithLineMap(source, options).text;
}
