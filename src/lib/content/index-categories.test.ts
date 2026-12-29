import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildCategoryPathWithMap,
  categoryAtPath,
  postsInCategoryPath,
  resolveCategoryNameByLink,
  resolveCategorySlug,
} from './index-categories';

test('category paths include descendants but distinguish branches with the same leaf name', () => {
  const posts = [
    { data: { categories: [['Notes', 'Web', 'React']] } },
    { data: { categories: [['Work', 'Web']] } },
    { data: { categories: ['Tools'] } },
    { data: {} },
  ];
  assert.equal(postsInCategoryPath(posts, ['Notes']).length, 1);
  assert.equal(postsInCategoryPath(posts, ['Notes', 'Web']).length, 1);
  assert.equal(postsInCategoryPath(posts, ['Tools']).length, 1);
  assert.equal(postsInCategoryPath(posts, ['Web']).length, 0);
  assert.equal(postsInCategoryPath(posts, []).length, 0);
  assert.equal(posts.length, 4);
});
test('category routing resolves the full ancestry when different branches share names', () => {
  const firstWeb = { name: 'Web', children: [{ name: 'React' }] };
  const secondWeb = { name: 'Web', children: [{ name: 'CSS' }] };
  const tree = [
    { name: 'Notes', children: [firstWeb] },
    { name: 'Work', children: [secondWeb] },
  ];
  assert.equal(categoryAtPath(tree, ['Notes', 'Web']), firstWeb);
  assert.equal(categoryAtPath(tree, ['Work', 'Web']), secondWeb);
  assert.equal(categoryAtPath(tree, ['Work', 'Web', 'CSS']), secondWeb.children[0]);
  assert.equal(categoryAtPath(tree, ['Work', 'Web', 'React']), null);
  assert.equal(categoryAtPath(tree, ['Web']), null);
  assert.equal(categoryAtPath(tree, []), null);
});
test('unmapped categories fall back to their own slug instead of colliding with /categories/', () => {
  const map = { 笔记: 'note', 技术: 'tech' };
  const slugToName = new Map(Object.entries(map).map(([name, slug]) => [slug, name]));
  assert.equal(resolveCategorySlug('笔记', map), 'note');
  assert.equal(resolveCategorySlug('深度学习', map), '深度学习');
  assert.equal(resolveCategorySlug('AI/Agent', map), 'AI-Agent');
  assert.equal(buildCategoryPathWithMap(['笔记'], map), '/categories/note');
  assert.equal(buildCategoryPathWithMap(['深度学习'], map), `/categories/${encodeURIComponent('深度学习')}`);
  assert.equal(buildCategoryPathWithMap(['技术', '深度学习'], map), `/categories/tech/${encodeURIComponent('深度学习')}`);
  assert.equal(buildCategoryPathWithMap(['   '], map), '');
  assert.equal(resolveCategoryNameByLink('/categories/note', slugToName), '笔记');
  assert.equal(resolveCategoryNameByLink('/categories/tech/深度学习', slugToName), '深度学习');
  assert.equal(resolveCategoryNameByLink(`/categories/${encodeURIComponent('深度学习')}`, slugToName), '深度学习');
  assert.equal(resolveCategoryNameByLink('/categories/100%25干货', slugToName), '100%干货');
  assert.equal(resolveCategoryNameByLink('/categories/100%干货', slugToName), '100%干货');
});
