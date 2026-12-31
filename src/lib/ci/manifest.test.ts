import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCiManifest, CI_MANIFEST_PROTOCOL_VERSION } from './manifest';

const BASE_SITE = {
  title: "Chifan's Blog",
  url: 'https://example.com',
  repo: 'owner/blog',
  branch: 'main',
};

const BASE_CATEGORY_MAP = {
  笔记: 'note',
  工程: 'engineering',
  工具: 'tools',
  随笔: 'life',
};

test('builds manifest for normal posts with empty optional fields omitted', () => {
  const manifest = buildCiManifest({
    posts: [
      {
        id: 'note/hello',
        filePath: 'src/content/blog/note/hello.md',
        slug: 'hello',
        body: 'Public post body',
        data: {
          title: 'Hello',
          link: 'hello',
          date: new Date('2026-12-29T02:00:00.000Z'),
          updated: new Date('2026-12-30T03:00:00.000Z'),
          categories: ['笔记'],
          tags: ['Astro', ' CSS ', 'astro', ''],
          description: '  Intro post  ',
          colophon: ['handwritten', { id: 'ai-lead', note: 'edited' }, { icon: 'ri:star-line', label: '精选' }],
        },
      },
      {
        id: 'tools/empty-meta',
        filePath: 'src/content/blog/tools/empty-meta.md',
        slug: 'empty-meta',
        body: 'Body',
        data: {
          title: 'Empty Meta',
          date: '2026-12-28T00:00:00.000Z',
          categories: '工具',
          description: '   ',
          colophon: [],
        },
      },
    ],
    categoryMap: BASE_CATEGORY_MAP,
    site: BASE_SITE,
    commitSha: 'abc123',
    generatedAt: '2026-12-31T09:00:00.000Z',
  });

  assert.equal(manifest.protocolVersion, CI_MANIFEST_PROTOCOL_VERSION);
  assert.equal(manifest.commitSha, 'abc123');
  assert.equal(manifest.generatedAt, '2026-12-31T09:00:00.000Z');
  assert.deepEqual(manifest.site, BASE_SITE);
  assert.deepEqual(manifest.taxonomy.categoryMap, BASE_CATEGORY_MAP);
  assert.equal(manifest.posts.length, 2);

  const [first, second] = manifest.posts;
  assert.deepEqual(first, {
    repoPath: 'src/content/blog/note/hello.md',
    slug: 'hello',
    link: 'hello',
    url: '/post/hello',
    mdUrl: '/post/hello.md',
    title: 'Hello',
    date: '2026-12-29T02:00:00.000Z',
    updated: '2026-12-30T03:00:00.000Z',
    categories: ['笔记'],
    tags: ['Astro', 'CSS'],
    description: 'Intro post',
    colophon: ['handwritten', 'ai-lead', '精选'],
    sourcePublic: true,
  });

  assert.deepEqual(second, {
    repoPath: 'src/content/blog/tools/empty-meta.md',
    slug: 'empty-meta',
    link: 'empty-meta',
    url: '/post/empty-meta',
    mdUrl: '/post/empty-meta.md',
    title: 'Empty Meta',
    date: '2026-12-28T00:00:00.000Z',
    categories: ['工具'],
    tags: [],
    sourcePublic: true,
  });
  assert.equal('description' in second, false);
  assert.equal('colophon' in second, false);
  assert.equal('updated' in second, false);
});

test('marks password and encrypted-block posts non-public and never leaks body or password', () => {
  const secretPassword = 'top-secret-password';
  const secretBody = 'secret plaintext body';
  const encryptedBlock = ['intro', ':::encrypted{password="inner-secret"}', 'hidden text', ':::'].join('\n');

  const manifest = buildCiManifest({
    posts: [
      {
        id: 'life/locked',
        filePath: 'src/content/blog/life/locked.md',
        slug: 'locked',
        body: secretBody,
        data: {
          title: 'Locked',
          date: '2026-12-29T00:00:00.000Z',
          password: secretPassword,
        },
      },
      {
        id: 'life/partial-lock',
        filePath: 'src/content/blog/life/partial-lock.md',
        slug: 'partial-lock',
        body: encryptedBlock,
        data: {
          title: 'Partial Lock',
          date: '2026-12-29T00:00:00.000Z',
        },
      },
    ],
    categoryMap: BASE_CATEGORY_MAP,
    site: BASE_SITE,
    commitSha: null,
    generatedAt: '2026-12-31T09:00:00.000Z',
    isProd: false,
  });

  const serialized = JSON.stringify(manifest);
  assert.equal(serialized.includes(secretPassword), false);
  assert.equal(serialized.includes(secretBody), false);
  assert.equal(serialized.includes('inner-secret'), false);
  assert.equal(serialized.includes('hidden text'), false);

  for (const post of manifest.posts) {
    assert.equal(post.sourcePublic, false);
    assert.equal(post.mdUrl, null);
    assert.equal('body' in post, false);
    assert.equal('password' in post, false);
  }
});

test('normalizes Windows backslash, absolute, leading-slash, and missing file paths', () => {
  const manifest = buildCiManifest({
    posts: [
      {
        id: 'note/win',
        filePath: 'C:\\repo\\blog\\src\\content\\blog\\note\\win.md',
        slug: 'win',
        data: { title: 'Win', date: '2026-12-29T00:00:00.000Z' },
      },
      {
        id: 'note/leading',
        filePath: '/src/content/blog/note/leading.md',
        slug: 'leading',
        data: { title: 'Leading', date: '2026-12-29T00:00:00.000Z' },
      },
      {
        id: 'note/relative',
        filePath: './note/relative.md',
        slug: 'relative',
        data: { title: 'Relative', date: '2026-12-29T00:00:00.000Z' },
      },
      {
        id: 'note/fallback',
        slug: 'fallback',
        data: { title: 'Fallback', date: '2026-12-29T00:00:00.000Z' },
      },
    ],
    categoryMap: BASE_CATEGORY_MAP,
    site: BASE_SITE,
    commitSha: null,
    generatedAt: '2026-12-31T09:00:00.000Z',
  });

  assert.deepEqual(
    manifest.posts.map((post) => post.repoPath),
    [
      'src/content/blog/note/win.md',
      'src/content/blog/note/leading.md',
      'src/content/blog/note/relative.md',
      'src/content/blog/note/fallback.md',
    ],
  );
});

test('aggregates category counts including unmapped categories and nested arrays, and sorts tags', () => {
  const manifest = buildCiManifest({
    posts: [
      {
        id: 'note/python',
        filePath: 'src/content/blog/note/python.md',
        slug: 'python',
        data: {
          title: 'Python',
          date: '2026-12-29T00:00:00.000Z',
          categories: ['技术'],
          tags: ['beta', 'alpha'],
        },
      },
      {
        id: 'note/nested',
        filePath: 'src/content/blog/note/nested.md',
        slug: 'nested',
        data: {
          title: 'Nested',
          date: '2026-12-29T00:00:00.000Z',
          categories: [['笔记', 'AI/Agent'], ['笔记']],
          tags: ['Alpha', 'gamma'],
        },
      },
      {
        id: 'engineering/perf',
        filePath: 'src/content/blog/engineering/perf.md',
        slug: 'perf',
        data: {
          title: 'Perf',
          date: '2026-12-29T00:00:00.000Z',
          categories: ['工程'],
          tags: ['beta', 'BETA'],
        },
      },
    ],
    categoryMap: BASE_CATEGORY_MAP,
    site: BASE_SITE,
    commitSha: null,
    generatedAt: '2026-12-31T09:00:00.000Z',
  });

  assert.deepEqual(manifest.taxonomy.categories, [
    { name: '笔记', slug: 'note', count: 1 },
    { name: '工程', slug: 'engineering', count: 1 },
    { name: '工具', slug: 'tools', count: 0 },
    { name: '随笔', slug: 'life', count: 0 },
    { name: '技术', slug: '技术', count: 1 },
    { name: 'AI/Agent', slug: 'AI-Agent', count: 1 },
  ]);

  assert.deepEqual(manifest.taxonomy.tags, [
    { name: 'alpha', count: 2 },
    { name: 'beta', count: 2 },
    { name: 'gamma', count: 1 },
  ]);
  assert.deepEqual(manifest.posts[1].categories, ['笔记', 'AI/Agent']);
});
