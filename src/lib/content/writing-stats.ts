/**
 * Pure analytics & gamified milestone calculations for the Writing Records (/archives) page.
 */
import { formatInTimeZone } from 'date-fns-tz';
import readingTime from 'reading-time';
import type { BlogPost } from 'types/blog';

export interface WritingMilestone {
  id: string;
  title: string;
  description: string;
  icon: string;
  unlocked: boolean;
  current: number;
  target: number;
  progressText: string;
}

export interface HeatmapCell {
  date: string;
  count: number;
  tier: 0 | 1 | 2 | 3 | 4;
  future: boolean;
}

export interface BookEquivalence {
  targetLabel: string;
  targetWords: number;
  percent: number;
  remainingWords: number;
}

export interface WriterLevel {
  level: number;
  title: string;
  nextTitle: string | null;
  nextWords: number | null;
  percent: number;
}

export interface WritingRecordsSummary {
  totalPosts: number;
  totalWords: number;
  avgWords: number;
  longestPostWords: number;
  totalReadingMinutes: number;
  activeDays: number;
  categoryCount: number;
  tagCount: number;
  daysSinceLastPost: number | null;
  statusMessage: string;
  level: WriterLevel;
  bookProgress: BookEquivalence;
  heatmapWeeks: HeatmapCell[][];
  milestones: WritingMilestone[];
  unlockedCount: number;
}

const LEVEL_TIERS = [
  { level: 1, title: '执笔启程', minWords: 0 },
  { level: 2, title: '持续记录', minWords: 2000 },
  { level: 3, title: '专栏作者', minWords: 10000 },
  { level: 4, title: '体系著述', minWords: 40000 },
  { level: 5, title: '长期主义', minWords: 120000 },
] as const;

const BOOK_MILESTONES = [
  { label: '一篇深度长文', words: 5000 },
  { label: '一本技术小册', words: 20000 },
  { label: '一本《小王子》', words: 30000 },
  { label: '一本专业书籍', words: 100000 },
  { label: '一部《三体》', words: 300000 },
] as const;

function computeLevel(totalWords: number): WriterLevel {
  let idx = 0;
  for (let i = 0; i < LEVEL_TIERS.length; i++) {
    if (totalWords >= LEVEL_TIERS[i].minWords) idx = i;
  }
  const cur = LEVEL_TIERS[idx];
  const next = LEVEL_TIERS[idx + 1] ?? null;
  if (!next) {
    return { level: cur.level, title: cur.title, nextTitle: null, nextWords: null, percent: 100 };
  }
  const span = next.minWords - cur.minWords;
  const pct = Math.min(100, Math.max(0, Math.round(((totalWords - cur.minWords) / span) * 100)));
  return { level: cur.level, title: cur.title, nextTitle: next.title, nextWords: next.minWords, percent: pct };
}

function computeBookEquivalence(totalWords: number): BookEquivalence {
  const next = BOOK_MILESTONES.find((m) => totalWords < m.words) ?? BOOK_MILESTONES[BOOK_MILESTONES.length - 1];
  const percent = Math.min(100, Number(((totalWords / next.words) * 100).toFixed(1)));
  return {
    targetLabel: next.label,
    targetWords: next.words,
    percent,
    remainingWords: Math.max(0, next.words - totalWords),
  };
}

function buildDailyHeatmap(dayCounts: Map<string, number>, now: Date, timezone: string): HeatmapCell[][] {
  const todayStr = formatInTimeZone(now, timezone, 'yyyy-MM-dd');
  // Use UTC midnight anchored to today's local calendar date for drift-free day arithmetic
  const [y, m, d] = todayStr.split('-').map(Number);
  const todayUtc = new Date(Date.UTC(y, m - 1, d));
  const todayDow = todayUtc.getUTCDay(); // 0=Sun..6=Sat
  // End of current week (Saturday), span 52 weeks back to Sunday
  const endUtc = new Date(todayUtc.getTime() + (6 - todayDow) * 86400000);
  const totalDays = 52 * 7;
  const startUtc = new Date(endUtc.getTime() - (totalDays - 1) * 86400000);

  const weeks: HeatmapCell[][] = [];
  for (let w = 0; w < 52; w++) {
    const col: HeatmapCell[] = [];
    for (let day = 0; day < 7; day++) {
      const cur = new Date(startUtc.getTime() + (w * 7 + day) * 86400000);
      const iso = cur.toISOString().slice(0, 10);
      const future = iso > todayStr;
      const count = future ? 0 : (dayCounts.get(iso) ?? 0);
      const tier: 0 | 1 | 2 | 3 | 4 = count === 0 ? 0 : count === 1 ? 2 : count === 2 ? 3 : 4;
      col.push({ date: iso, count, tier, future });
    }
    weeks.push(col);
  }
  return weeks;
}

export function buildWritingRecords(posts: BlogPost[], timezone: string, now = new Date()): WritingRecordsSummary {
  let totalWords = 0;
  let totalReadingMinutes = 0;
  let longestPostWords = 0;
  let hasNightOwl = false;
  let hasTechRich = false;

  const dayCounts = new Map<string, number>();
  const categories = new Set<string>();
  const tags = new Set<string>();

  for (const post of posts) {
    const body = post.body ?? '';
    const rt = readingTime(body);
    const words = rt.words;
    totalWords += words;
    totalReadingMinutes += Math.ceil(rt.minutes);
    if (words > longestPostWords) longestPostWords = words;

    const dayKey = formatInTimeZone(post.data.date, timezone, 'yyyy-MM-dd');
    dayCounts.set(dayKey, (dayCounts.get(dayKey) ?? 0) + 1);

    const hour = Number(formatInTimeZone(post.data.date, timezone, 'HH'));
    if (hour >= 22 || hour < 4) hasNightOwl = true;

    if (/```[\s\S]+?```/.test(body) && (/\$\$[\s\S]+?\$\$/.test(body) || /```mermaid/.test(body))) {
      hasTechRich = true;
    }

    const rawCats = post.data.categories ?? [];
    for (const c of rawCats) {
      if (Array.isArray(c)) {
        for (const item of c) categories.add(String(item));
      } else if (c) {
        categories.add(String(c));
      }
    }
    for (const tag of post.data.tags ?? []) {
      tags.add(tag);
    }
  }

  const totalPosts = posts.length;
  const avgWords = totalPosts > 0 ? Math.round(totalWords / totalPosts) : 0;
  const activeDays = dayCounts.size;

  let daysSinceLastPost: number | null = null;
  if (posts.length > 0) {
    const latestStr = formatInTimeZone(posts[0].data.date, timezone, 'yyyy-MM-dd');
    const todayStr = formatInTimeZone(now, timezone, 'yyyy-MM-dd');
    const [ly, lm, ld] = latestStr.split('-').map(Number);
    const [ty, tm, td] = todayStr.split('-').map(Number);
    const diff = Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(ly, lm - 1, ld)) / 86400000);
    daysSinceLastPost = Math.max(0, diff);
  }

  const statusMessage =
    daysSinceLastPost === null
      ? '写下第一篇笔记，点亮记录墙'
      : daysSinceLastPost === 0
        ? '今日已更新 · 保持手感'
        : daysSinceLastPost <= 3
          ? `${daysSinceLastPost} 天前更新 · 状态正好`
          : daysSinceLastPost <= 14
            ? `已 ${daysSinceLastPost} 天未动笔 · 记点新收获`
            : `距上次记录已 ${daysSinceLastPost} 天 · 重新点亮一格`;

  const milestones: WritingMilestone[] = [
    {
      id: 'first-post',
      title: '破冰第一篇',
      description: '发布第 1 篇文章，开启长期记录',
      icon: 'ri:flag-2-line',
      unlocked: totalPosts >= 1,
      current: Math.min(totalPosts, 1),
      target: 1,
      progressText: `${Math.min(totalPosts, 1)} / 1`,
    },
    {
      id: 'night-owl',
      title: '深夜代码人',
      description: '在 22:00 – 04:00 之间发布文章',
      icon: 'ri:moon-clear-line',
      unlocked: hasNightOwl,
      current: hasNightOwl ? 1 : 0,
      target: 1,
      progressText: hasNightOwl ? '已达成' : '待触发',
    },
    {
      id: 'tech-rich',
      title: '硬核表达者',
      description: '在文章中结合代码块与公式或流程图',
      icon: 'ri:code-s-slash-line',
      unlocked: hasTechRich,
      current: hasTechRich ? 1 : 0,
      target: 1,
      progressText: hasTechRich ? '已达成' : '待触发',
    },
    {
      id: 'five-posts',
      title: '五篇起跑线',
      description: '累计发布 5 篇技术笔记',
      icon: 'ri:stack-line',
      unlocked: totalPosts >= 5,
      current: Math.min(totalPosts, 5),
      target: 5,
      progressText: `${Math.min(totalPosts, 5)} / 5`,
    },
    {
      id: 'ten-k-words',
      title: '万字俱乐部',
      description: '全站累计输出突破 10,000 字',
      icon: 'ri:quill-pen-line',
      unlocked: totalWords >= 10000,
      current: Math.min(totalWords, 10000),
      target: 10000,
      progressText: `${totalWords.toLocaleString()} / 10,000 字`,
    },
    {
      id: 'multi-domain',
      title: '多域探索者',
      description: '文章覆盖 3 个以上不同分类',
      icon: 'ri:compass-3-line',
      unlocked: categories.size >= 3,
      current: Math.min(categories.size, 3),
      target: 3,
      progressText: `${Math.min(categories.size, 3)} / 3`,
    },
  ];

  return {
    totalPosts,
    totalWords,
    avgWords,
    longestPostWords,
    totalReadingMinutes,
    activeDays,
    categoryCount: categories.size,
    tagCount: tags.size,
    daysSinceLastPost,
    statusMessage,
    level: computeLevel(totalWords),
    bookProgress: computeBookEquivalence(totalWords),
    heatmapWeeks: buildDailyHeatmap(dayCounts, now, timezone),
    milestones,
    unlockedCount: milestones.filter((m) => m.unlocked).length,
  };
}
