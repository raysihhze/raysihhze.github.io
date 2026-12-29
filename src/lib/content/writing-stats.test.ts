import assert from 'node:assert/strict';
import test from 'node:test';
import type { BlogPost } from 'types/blog';
import { buildWritingRecords } from './writing-stats';

function makePost(overrides: { date: string; body: string; categories?: string[]; tags?: string[] }): BlogPost {
  return {
    id: 'test-post',
    body: overrides.body,
    data: {
      title: 'Test Post',
      date: new Date(overrides.date),
      categories: overrides.categories ?? ['笔记'],
      tags: overrides.tags ?? ['Astro'],
    },
  } as unknown as BlogPost;
}

test('buildWritingRecords computes words, milestones, level, and 52-week heatmap', () => {
  const posts = [
    makePost({
      date: '2026-12-28T23:10:00+08:00',
      body: '```python\nprint(1)\n```\n$$\nx = 1\n$$\n这是一段用于测试字数统计的中文正文内容。',
      categories: ['笔记'],
      tags: ['Python', 'Astro'],
    }),
    makePost({
      date: '2026-12-27T14:00:00+08:00',
      body: '第二篇工具文章。',
      categories: ['工具'],
      tags: ['工作流'],
    }),
  ];

  const summary = buildWritingRecords(posts, 'Asia/Shanghai', new Date('2026-12-28T23:30:00+08:00'));
  assert.equal(summary.totalPosts, 2);
  assert.equal(summary.activeDays, 2);
  assert.equal(summary.categoryCount, 2);
  assert.equal(summary.tagCount, 3);
  assert.equal(summary.daysSinceLastPost, 0);
  assert.equal(summary.heatmapWeeks.length, 52);
  assert.equal(summary.heatmapWeeks[0].length, 7);

  const byId = new Map(summary.milestones.map((m) => [m.id, m]));
  assert.equal(byId.get('first-post')?.unlocked, true);
  assert.equal(byId.get('night-owl')?.unlocked, true);
  assert.equal(byId.get('tech-rich')?.unlocked, true);
  assert.equal(byId.get('five-posts')?.unlocked, false);
});
