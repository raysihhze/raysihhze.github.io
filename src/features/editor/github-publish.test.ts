import assert from 'node:assert/strict';
import test from 'node:test';
import { parseEditorDocument } from './document';
import { formatBlogTimestamp, preparePostForPublish, slugifyPostLink } from './github-publish';
import { extractReferencedImagePaths, rewriteStagedImageUrls } from './image-store';

test('formatBlogTimestamp formats Asia/Shanghai timestamp cleanly', () => {
  const fixed = new Date('2026-12-29T01:15:30.000Z');
  assert.equal(formatBlogTimestamp(fixed, 'Asia/Shanghai'), '2026-12-29 09:15:30');
});

test('preparePostForPublish generates link, resolves category path, clears draft on publish, and stamps updated on update', () => {
  const now = new Date('2026-12-29T01:20:00.000Z');
  const starter = `---\ntitle: Astro Live Preview\ndate: 2026-12-28 12:00:00\ncategories:\n  - 工程\ndraft: true\n---\n\nHello\n`;
  const created = preparePostForPublish(starter, {
    isUpdate: false,
    categoryMap: { 工程: 'engineering', 笔记: 'note' },
    now,
  });

  assert.equal(created.link, 'astro-live-preview');
  assert.equal(created.repoPath, 'src/content/blog/engineering/astro-live-preview.md');
  const createdDoc = parseEditorDocument(created.source);
  assert.equal(createdDoc.data.link, 'astro-live-preview');
  assert.equal(createdDoc.data.draft, undefined);
  assert.equal(createdDoc.data.updated, undefined);

  const updated = preparePostForPublish(created.source, {
    isUpdate: true,
    existingRepoPath: 'src/content/blog/engineering/astro-live-preview.md',
    now,
  });
  const updatedDoc = parseEditorDocument(updated.source);
  assert.equal(updatedDoc.data.updated, '2026-12-29 09:20:00');
  assert.equal(updated.repoPath, 'src/content/blog/engineering/astro-live-preview.md');
});

test('slugifyPostLink falls back to timestamp slug for non-ASCII titles', () => {
  const slug = slugifyPostLink('中文技术随笔', new Date('2026-12-29T01:20:00.000Z'));
  assert.equal(slug, 'post-202612290920');
});

test('extractReferencedImagePaths and rewriteStagedImageUrls map only staged post images', () => {
  const md = 'Intro\n![a](/img/posts/demo/a.webp)\n![b](/img/avatar.webp)\n![c](/img/posts/demo/b.png)';
  assert.deepEqual(extractReferencedImagePaths(md), ['/img/posts/demo/a.webp', '/img/posts/demo/b.png']);
  const rewritten = rewriteStagedImageUrls(md, { '/img/posts/demo/a.webp': 'blob:mock-a' });
  assert.match(rewritten, /blob:mock-a/);
  assert.match(rewritten, /\/img\/avatar\.webp/);
});
