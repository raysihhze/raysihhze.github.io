import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createEditorSource } from './document';
import {
  getDraftSyncStatus,
  isUntouchedStarterSource,
  type PublishedPostInfo,
  partitionDocumentRecords,
  reconcileDrafts,
  resolveDraftRepoPath,
} from './document-records';
import type { EditorDraft } from './storage';

const publishedPosts: PublishedPostInfo[] = [
  {
    title: 'Python 笔记',
    link: 'python-notes',
    date: '2026-10-10T10:00:00.000Z',
    sourcePath: '/post/python-notes.md',
    repoPath: 'src/content/blog/note/python-notes.md',
  },
  {
    title: 'Hello Blog',
    link: 'hello-blog',
    date: '2026-09-01T08:00:00.000Z',
    sourcePath: '/post/hello-blog.md',
    repoPath: 'src/content/blog/note/hello-blog.md',
  },
];

const starterTemplate = createEditorSource();
const starterOtherDate = starterTemplate.replace(/^date:.*$/m, 'date: 2026-01-15 12:00:00');
const starterCrlf = starterOtherDate.replace(/\n/g, '\r\n');

test('isUntouchedStarterSource ignores date differences and line endings while flagging real edits', () => {
  assert.equal(isUntouchedStarterSource(starterTemplate), true);
  assert.equal(isUntouchedStarterSource(starterOtherDate), true);
  assert.equal(isUntouchedStarterSource(starterCrlf), true);
  assert.equal(isUntouchedStarterSource(`\uFEFF${starterCrlf}`), true);

  assert.equal(isUntouchedStarterSource(starterTemplate.replace('新的一篇', '我的文章')), false);
  assert.equal(isUntouchedStarterSource(`${starterTemplate}\n多了一行`), false);
});

test('resolveDraftRepoPath resolves explicit repoPath, then importedFrom, then frontmatter link', () => {
  assert.equal(
    resolveDraftRepoPath(
      {
        repoPath: '\\src\\content\\blog\\custom\\a.md',
        importedFrom: '/post/python-notes.md',
        source: '---\nlink: hello-blog\n---\nbody',
      },
      publishedPosts,
    ),
    'src/content/blog/custom/a.md',
  );

  assert.equal(
    resolveDraftRepoPath(
      {
        importedFrom: '/post/python-notes.md',
        source: '---\nlink: hello-blog\n---\nbody',
      },
      publishedPosts,
    ),
    'src/content/blog/note/python-notes.md',
  );

  assert.equal(
    resolveDraftRepoPath(
      {
        source: '---\ntitle: Hello\nlink: hello-blog\n---\nbody',
      },
      publishedPosts,
    ),
    'src/content/blog/note/hello-blog.md',
  );

  assert.equal(
    resolveDraftRepoPath(
      {
        source: '---\ntitle: Brand new\nlink: not-published-yet\n---\nbody',
      },
      publishedPosts,
    ),
    undefined,
  );
});

test('getDraftSyncStatus distinguishes repo-draft, synced, modified, and unpublished states', () => {
  assert.equal(
    getDraftSyncStatus({
      source: 'a',
      publishedSource: 'a',
      publishedAsDraft: true,
    }),
    'repo-draft',
  );
  assert.equal(
    getDraftSyncStatus({
      source: 'a',
      publishedSource: 'a',
      publishedAsDraft: false,
    }),
    'synced',
  );
  assert.equal(
    getDraftSyncStatus({
      source: 'a-edited',
      publishedSource: 'a',
      publishedAsDraft: false,
    }),
    'modified',
  );
  assert.equal(
    getDraftSyncStatus({
      source: 'a',
    }),
    'unpublished',
  );
});

test('reconcileDrafts cleans up the messy 5-record state (day1总结, duplicate python, 2× 新的一篇)', () => {
  const drafts: EditorDraft[] = [
    {
      id: 'day1',
      title: 'day1总结',
      source: '---\ntitle: day1总结\n---\n第一天学习记录',
      updated: 500,
    },
    {
      id: 'python-old-copy',
      title: 'Python 笔记',
      source: '---\ntitle: Python 笔记\nlink: python-notes\n---\n旧内容',
      importedFrom: '/post/python-notes.md',
      publishedSource: '---\ntitle: Python 笔记\nlink: python-notes\n---\n旧内容',
      updated: 200,
    },
    {
      id: 'python-edited',
      title: 'Python 笔记',
      source: '---\ntitle: Python 笔记\nlink: python-notes\n---\n新内容待同步',
      importedFrom: '/post/python-notes.md',
      publishedSource: '---\ntitle: Python 笔记\nlink: python-notes\n---\n旧内容',
      updated: 150,
    },
    {
      id: 'blank-old',
      title: '新的一篇',
      source: starterOtherDate,
      updated: 100,
    },
    {
      id: 'blank-active',
      title: '新的一篇',
      source: starterTemplate,
      updated: 600,
    },
  ];

  const result = reconcileDrafts(drafts, publishedPosts, 'blank-active');
  assert.equal(result.changed, true);
  assert.deepEqual(result.removedIds.sort(), ['blank-old', 'python-old-copy'].sort());
  assert.deepEqual(result.kept.map((item) => item.id).sort(), ['blank-active', 'day1', 'python-edited'].sort());

  const pythonKept = result.kept.find((item) => item.id === 'python-edited');
  assert.equal(pythonKept?.repoPath, 'src/content/blog/note/python-notes.md');
});

test('reconcileDrafts prefers activeId over modified status when deduplicating same repoPath', () => {
  const drafts: EditorDraft[] = [
    {
      id: 'py-active-synced',
      title: 'Python 笔记',
      source: 'same',
      publishedSource: 'same',
      repoPath: 'src/content/blog/note/python-notes.md',
      updated: 10,
    },
    {
      id: 'py-other-modified',
      title: 'Python 笔记',
      source: 'edited',
      publishedSource: 'same',
      repoPath: 'src/content/blog/note/python-notes.md',
      updated: 999,
    },
  ];

  const result = reconcileDrafts(drafts, publishedPosts, 'py-active-synced');
  assert.deepEqual(result.removedIds, ['py-other-modified']);
  assert.deepEqual(
    result.kept.map((d) => d.id),
    ['py-active-synced'],
  );
});

test('reconcileDrafts reports changed=false when drafts are already clean', () => {
  const drafts: EditorDraft[] = [
    {
      id: 'custom',
      title: '草稿',
      source: '---\ntitle: 草稿\n---\n内容',
      updated: 100,
    },
    {
      id: 'linked',
      title: 'Hello Blog',
      source: '---\ntitle: Hello Blog\nlink: hello-blog\n---\n内容',
      repoPath: 'src/content/blog/note/hello-blog.md',
      updated: 200,
    },
  ];

  const result = reconcileDrafts(drafts, publishedPosts);
  assert.equal(result.changed, false);
  assert.deepEqual(result.removedIds, []);
  assert.equal(result.kept.length, 2);
});

test('partitionDocumentRecords splits draftBox, publishedList (including just-published), and syncedLocalIds', () => {
  const justPublishedTime = Date.parse('2026-12-31T06:00:00.000Z');
  const drafts: EditorDraft[] = [
    {
      id: 'day1',
      title: 'day1总结',
      source: '---\ntitle: day1总结\n---\n进行中',
      updated: Date.parse('2026-12-30T10:00:00.000Z'),
    },
    {
      id: 'repo-draft-item',
      title: '隐藏草稿',
      source: '---\ntitle: 隐藏草稿\nlink: hidden-draft\ndraft: true\n---\n内容',
      repoPath: 'src/content/blog/note/hidden-draft.md',
      publishedSource: '---\ntitle: 隐藏草稿\nlink: hidden-draft\ndraft: true\n---\n内容',
      publishedAsDraft: true,
      updated: Date.parse('2026-12-29T10:00:00.000Z'),
    },
    {
      id: 'python-local',
      title: 'Python 笔记',
      source: '---\ntitle: Python 笔记\nlink: python-notes\n---\n本地新修改',
      repoPath: 'src/content/blog/note/python-notes.md',
      publishedSource: '---\ntitle: Python 笔记\nlink: python-notes\n---\n线上原版',
      updated: Date.parse('2026-12-31T05:00:00.000Z'),
    },
    {
      id: 'hello-synced',
      title: 'Hello Blog',
      source: '---\ntitle: Hello Blog\nlink: hello-blog\n---\n线上一致',
      repoPath: 'src/content/blog/note/hello-blog.md',
      publishedSource: '---\ntitle: Hello Blog\nlink: hello-blog\n---\n线上一致',
      updated: Date.parse('2026-12-28T10:00:00.000Z'),
    },
    {
      id: 'just-published',
      title: '刚刚发布',
      source: '---\ntitle: 刚刚发布\nlink: fresh-post\ndate: 2026-12-31 14:00:00\n---\n正文',
      repoPath: 'src/content/blog/note/fresh-post.md',
      publishedSource: '---\ntitle: 刚刚发布\nlink: fresh-post\ndate: 2026-12-31 14:00:00\n---\n正文',
      publishedAt: justPublishedTime,
      publishedAsDraft: false,
      updated: justPublishedTime,
    },
    {
      id: 'blank-ignored',
      title: '新的一篇',
      source: starterTemplate,
      updated: Date.parse('2026-12-31T07:00:00.000Z'),
    },
  ];

  const { draftBox, publishedList, syncedLocalIds } = partitionDocumentRecords(drafts, publishedPosts, 'just-published');

  assert.deepEqual(
    draftBox.map((item) => [item.id, item.status]),
    [
      ['python-local', 'modified'],
      ['day1', 'unpublished'],
      ['repo-draft-item', 'repo-draft'],
    ],
  );

  // `just-published` is active, so only non-active synced caches are offered for cleanup.
  assert.deepEqual(syncedLocalIds, ['hello-synced']);

  // `just-published` bubbles to the top, `python-local` upgrades build-time post to modified, `repo-draft` stays out.
  assert.deepEqual(
    publishedList.map((item) => [item.repoPath, item.status, item.localDraftId]),
    [
      ['src/content/blog/note/fresh-post.md', 'just-published', 'just-published'],
      ['src/content/blog/note/python-notes.md', 'modified', 'python-local'],
      ['src/content/blog/note/hello-blog.md', 'synced', 'hello-synced'],
    ],
  );
});
