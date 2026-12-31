import assert from 'node:assert/strict';
import test from 'node:test';
import type { Root as HastRoot } from 'hast';
import { toHtml } from 'hast-util-to-html';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { remarkSoftBreaks } from './remark-soft-breaks';

async function render(md: string): Promise<string> {
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkSoftBreaks).use(remarkRehype);
  const tree = (await processor.run(processor.parse(md))) as HastRoot;
  return toHtml(tree);
}

test('single Enter inside a paragraph renders as a <br> line break like Obsidian', async () => {
  const html = await render('第一行\n第二行\n第三行');
  assert.equal(html, '<p>第一行<br>\n第二行<br>\n第三行</p>');
});

test('inline formatting adjacent to single Enter preserves line breaks cleanly', async () => {
  const html = await render('第一行 **加粗**\n第二行\n*斜体*');
  assert.equal(html, '<p>第一行 <strong>加粗</strong><br>\n第二行<br>\n<em>斜体</em></p>');
});

test('existing explicit backslash breaks do not double-insert <br>', async () => {
  const html = await render('第一行\\\n第二行');
  assert.equal(html, '<p>第一行<br>\n第二行</p>');
});

test('fenced code blocks, inline code, and separate paragraphs remain untouched', async () => {
  const html = await render('段落一\n\n段落二\n\n```js\nconst a = 1;\nconst b = 2;\n```');
  assert.match(html, /<p>段落一<\/p>\s*<p>段落二<\/p>/);
  assert.doesNotMatch(html, /<code[^>]*>[\s\S]*<br>/);
});
