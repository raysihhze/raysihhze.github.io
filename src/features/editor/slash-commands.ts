/**
 * Pure data and logic for the `/` slash command menu shared by `/editor` and the inline article editor.
 * Reuses `syntaxEntries` as the single source of truth while excluding metadata-only snippets.
 */

import { type SyntaxEntry, syntaxEntries } from './syntax';

export interface SlashCommandItem {
  id: string;
  label: string;
  category: string;
  description: string;
  source: string;
  aliases: string[];
  hint: string;
}

export interface SlashQueryMatch {
  from: number;
  to: number;
  query: string;
}

export interface SlashInsertionPlan {
  from: number;
  to: number;
  insert: string;
  cursor: number;
}

interface SlashMeta {
  aliases: string[];
  hint: string;
}

const EXCLUDED_SYNTAX_IDS = new Set(['frontmatter', 'encryptedpost']);

const SLASH_META: Record<string, SlashMeta> = {
  paragraph: { aliases: ['p', 'text', 'br', 'escape', 'dl', 'hh', 'zy', 'duanluo', 'huanhang', 'zhuanyi'], hint: '\\' },
  footnote: { aliases: ['fn', 'ref', 'zhu', 'jz', 'jiaozhu'], hint: '[^]' },
  heading: { aliases: ['h2', 'h1', 'h3', 'title', '#', 'bt', 'biaoti', 'xjbt'], hint: '##' },
  bold: { aliases: ['b', 'strong', 'ct', 'jc', 'cuti', 'jiacu'], hint: '** **' },
  italic: { aliases: ['i', 'em', 'xt', 'qx', 'xieti', 'qingxie'], hint: '* *' },
  strike: { aliases: ['s', 'del', 'scx', 'sc', 'shanchuxian', 'shanchu'], hint: '~~ ~~' },
  quote: { aliases: ['blockquote', 'cite', 'yy', 'yinyong'], hint: '>' },
  list: { aliases: ['ul', 'ol', 'bullet', 'lb', 'wxlb', 'yxlb', 'liebiao'], hint: '- / 1.' },
  task: { aliases: ['todo', 'checkbox', 'check', 'rw', 'rwqd', 'qd', 'renwu', 'qingdan'], hint: '- [ ]' },
  table: { aliases: ['grid', 'tbl', 'bg', 'biaoge'], hint: '| |' },
  divider: { aliases: ['hr', 'line', 'sep', 'fgx', 'fg', 'fengexian', 'fenge'], hint: '---' },
  link: { aliases: ['url', 'a', 'href', 'lj', 'wzlj', 'lianjie'], hint: '[]()' },
  image: { aliases: ['img', 'pic', 'photo', 'tp', 'tupian'], hint: '![]()' },
  embed: { aliases: ['og', 'card', 'twitter', 'codepen', 'kp', 'ljkp', 'qr', 'kapian', 'qianru'], hint: 'https://' },
  audio: { aliases: ['music', 'mp3', 'song', 'yp', 'yyue', 'yinpin', 'yinyue'], hint: '{% media audio %}' },
  playlist: { aliases: ['netease', 'musiclist', 'gd', 'ypgd', 'gedan'], hint: 'playlist' },
  video: { aliases: ['mp4', 'movie', 'sp', 'shipin'], hint: '{% media video %}' },
  friend: { aliases: ['links', 'blogroll', 'yl', 'ylkp', 'youlian'], hint: '{% links %}' },
  underline: { aliases: ['wavy', 'dot', 'ins', 'xhx', 'zzd', 'blx', 'xiahuaxian', 'zhuozhongdian'], hint: '++ ++' },
  highlight: { aliases: ['mark', 'hl', 'gl', 'gaoliang', 'bjb'], hint: '== ==' },
  subscript: { aliases: ['sub', 'sup', 'x2', 'sxb', 'xb', 'sb', 'shangxiabiao', 'xiabiao', 'shangbiao'], hint: '~ / ^' },
  color: { aliases: ['rainbow', 'pink', 'blue', 'colour', 'ys', 'ch', 'chwz', 'yanse', 'caihong'], hint: '{.blue}' },
  keyboard: { aliases: ['kbd', 'key', 'shortcut', 'aj', 'jp', 'jpaj', 'anjian', 'jianpan'], hint: '{.kbd}' },
  label: { aliases: ['badge', 'tag', 'pill', 'bq', 'wzbq', 'biaoqian'], hint: '{.label}' },
  attrs: { aliases: ['attr', 'class', 'id', 'anchor', 'sx', 'yssx', 'md', 'shuxing', 'yuansu', 'maodian'], hint: '{.cls #id}' },
  spoiler: { aliases: ['hide', 'blur', 'mask', 'yc', 'ycwz', 'jt', 'yincang', 'jutou'], hint: '!! !!' },
  ruby: { aliases: ['furigana', 'zy', 'py', 'zhuyin', 'pinyin'], hint: '{^}' },
  note: {
    aliases: [
      'info',
      'callout',
      'tip',
      'warning',
      'danger',
      'success',
      'alert',
      'tx',
      'txk',
      'ts',
      'tixing',
      'tixingkuai',
      'tishi',
    ],
    hint: ':::info',
  },
  collapse: { aliases: ['details', 'fold', 'toggle', 'accordion', 'zd', 'zdk', 'zhedie', 'zhediekuai'], hint: '+++' },
  tabs: { aliases: ['tab', 'switch', 'bqk', 'bqy', 'biaoqianka', 'biaoqianye'], hint: ';;;' },
  quiz: { aliases: ['choice', 'mcq', 'question', 'test', 'dx', 'dxt', 'xzt', 'danxuan', 'duoxuan', 'xuanzeti'], hint: '.quiz' },
  truefalse: { aliases: ['tf', 'boolean', 'judge', 'pd', 'pdt', 'panduan', 'panduanti'], hint: '.true' },
  fill: { aliases: ['gap', 'blank', 'cloze', 'tk', 'tkt', 'tiankong', 'tiankongti'], hint: '{.gap}' },
  encrypted: { aliases: ['lock', 'secret', 'password', 'pwd', 'jm', 'jmqk', 'mm', 'jiami', 'mima'], hint: ':::encrypted' },
  code: {
    aliases: ['fence', 'block', 'pre', 'js', 'ts', 'py', 'python', 'dm', 'dmk', 'hndm', 'daima', 'daimakuai'],
    hint: '```',
  },
  codemeta: {
    aliases: ['title', 'mark', 'cmd', 'command', 'terminal', 'dmbt', 'hbj', 'wjm', 'daimabiaoti', 'hangbiaoji'],
    hint: 'mark:1,3',
  },
  formula: { aliases: ['math', 'katex', 'latex', 'eq', 'gs', 'sx', 'sxgs', 'gongshi', 'shuxue'], hint: '$$' },
  mermaid: {
    aliases: ['diagram', 'flow', 'flowchart', 'chart', 'seq', 'lct', 'sxt', 'tb', 'liuchengtu', 'shixutu', 'tubiao'],
    hint: 'mermaid',
  },
  infographic: { aliases: ['antv', 'visual', 'xxt', 'xinxitu'], hint: 'infographic' },
};

function toSlashCommandItem(entry: SyntaxEntry): SlashCommandItem {
  const meta = SLASH_META[entry.id];
  return {
    id: entry.id,
    label: entry.label,
    category: entry.category,
    description: entry.description,
    source: entry.source,
    aliases: meta ? [...meta.aliases] : [],
    hint: meta ? meta.hint : '',
  };
}

/** Ordered catalog of insertable slash commands derived from `syntaxEntries`. */
export const slashCommands: readonly SlashCommandItem[] = syntaxEntries
  .filter((entry) => !EXCLUDED_SYNTAX_IDS.has(entry.id))
  .map(toSlashCommandItem);

const FRONTMATTER_PATTERN = /^(?:\uFEFF)?---\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/;
const SLASH_TRIGGER_PATTERN = /(?:^|\s)(\/([^\s/]*))$/;
const FENCE_OPEN_PATTERN = /^\s*(`{3,}|~{3,})/;

function getFrontmatterRange(docText: string): { end: number; hasTrailingNewline: boolean } {
  const match = FRONTMATTER_PATTERN.exec(docText);
  if (!match) return { end: 0, hasTrailingNewline: false };
  return { end: match[0].length, hasTrailingNewline: match[0].endsWith('\n') };
}

function isInsideOpenCodeFence(docText: string, lineStart: number, scanStart: number): boolean {
  if (lineStart <= scanStart) return false;
  const beforeLine = docText.slice(scanStart, lineStart);
  let fenceChar: '`' | '~' | null = null;
  let fenceLength = 0;

  for (const rawLine of beforeLine.split(/\r?\n/)) {
    if (fenceChar === null) {
      const open = FENCE_OPEN_PATTERN.exec(rawLine);
      if (open) {
        fenceChar = open[1][0] as '`' | '~';
        fenceLength = open[1].length;
      }
      continue;
    }
    const closePattern = new RegExp(`^\\s*${fenceChar}{${fenceLength},}\\s*$`);
    if (closePattern.test(rawLine)) {
      fenceChar = null;
      fenceLength = 0;
    }
  }

  return fenceChar !== null;
}

/**
 * Detects an active `/query` token right before `cursorPos`.
 * Returns `null` inside YAML frontmatter, inside an open fenced code block, or for paths/URLs.
 */
export function detectSlashQuery(docText: string, cursorPos: number): SlashQueryMatch | null {
  if (cursorPos <= 0 || cursorPos > docText.length) return null;

  const frontmatter = getFrontmatterRange(docText);
  if (frontmatter.end > 0) {
    if (cursorPos < frontmatter.end || (!frontmatter.hasTrailingNewline && cursorPos === frontmatter.end)) {
      return null;
    }
  }

  const lineStart = docText.lastIndexOf('\n', cursorPos - 1) + 1;
  if (isInsideOpenCodeFence(docText, lineStart, frontmatter.end)) return null;

  const beforeCursor = docText.slice(lineStart, cursorPos);
  const match = SLASH_TRIGGER_PATTERN.exec(beforeCursor);
  if (!match) return null;

  const token = match[1];
  const query = match[2];
  return {
    from: cursorPos - token.length,
    to: cursorPos,
    query,
  };
}

function scoreSlashCommand(item: SlashCommandItem, query: string): number {
  const id = item.id.toLowerCase();
  const label = item.label.toLowerCase();
  const aliases = item.aliases.map((alias) => alias.toLowerCase());

  if (id === query || label === query || aliases.includes(query)) return 0;
  if (id.startsWith(query) || label.startsWith(query) || aliases.some((alias) => alias.startsWith(query))) return 1;
  if (id.includes(query) || label.includes(query) || aliases.some((alias) => alias.includes(query))) return 2;
  if (item.hint.toLowerCase().includes(query)) return 3;
  if (item.category.toLowerCase().includes(query) || item.description.toLowerCase().includes(query)) return 4;
  return Number.POSITIVE_INFINITY;
}

/** Filters and ranks slash commands by Chinese label, English keyword, pinyin alias, hint, or description. */
export function filterSlashCommands(query: string): SlashCommandItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...slashCommands];

  return slashCommands
    .map((item, index) => ({ item, index, score: scoreSlashCommand(item, normalized) }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.item);
}

/**
 * Computes the replacement text and resulting cursor offset when applying a slash command template.
 * Keeps multi-line blocks cleanly separated from surrounding inline text.
 */
export function computeSlashInsertion(docText: string, from: number, to: number, template: string): SlashInsertionPlan {
  const normalized = template.replace(/\r\n/g, '\n');
  const isMultiline = normalized.includes('\n');
  const after = docText.slice(to);

  const prefix = isMultiline && from > 0 && docText[from - 1] !== '\n' && !normalized.startsWith('\n') ? '\n' : '';
  const suffix = isMultiline && !normalized.endsWith('\n') && after.length > 0 && after[0] !== '\n' ? '\n' : '';
  const insert = `${prefix}${normalized}${suffix}`;
  const cursor = from + prefix.length + normalized.length;

  return { from, to, insert, cursor };
}
