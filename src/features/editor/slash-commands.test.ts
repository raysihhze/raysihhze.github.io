import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSlashInsertion, detectSlashQuery, filterSlashCommands, slashCommands } from './slash-commands';

test('slashCommands excludes metadata-only entries', () => {
  const ids = new Set(slashCommands.map((item) => item.id));
  assert.equal(ids.has('frontmatter'), false);
  assert.equal(ids.has('encryptedpost'), false);
  assert.equal(ids.has('note'), true);
  assert.equal(ids.has('mermaid'), true);
});

test('detectSlashQuery triggers at line start and after whitespace', () => {
  assert.deepEqual(detectSlashQuery('/', 1), { from: 0, to: 1, query: '' });
  assert.deepEqual(detectSlashQuery('/mer', 4), { from: 0, to: 4, query: 'mer' });
  assert.deepEqual(detectSlashQuery('hello /note', 11), { from: 6, to: 11, query: 'note' });
  assert.deepEqual(detectSlashQuery('first\n  /task', 13), { from: 8, to: 13, query: 'task' });
});

test('detectSlashQuery rejects URLs, paths, trailing spaces, frontmatter, and open code fences', () => {
  assert.equal(detectSlashQuery('https://a.com/b', 15), null);
  assert.equal(detectSlashQuery('src/foo', 7), null);
  assert.equal(detectSlashQuery('/note ', 6), null);
  assert.equal(detectSlashQuery('/a/b', 4), null);

  const withFrontmatter = '---\ntitle: demo /note\n---\n\n/ok';
  assert.equal(detectSlashQuery(withFrontmatter, withFrontmatter.indexOf('/note') + 5), null);
  assert.deepEqual(detectSlashQuery(withFrontmatter, withFrontmatter.length), {
    from: withFrontmatter.length - 3,
    to: withFrontmatter.length,
    query: 'ok',
  });

  const withBacktickFence = '```js\n/code\n```\n/after';
  assert.equal(detectSlashQuery(withBacktickFence, withBacktickFence.indexOf('/code') + 5), null);
  assert.deepEqual(detectSlashQuery(withBacktickFence, withBacktickFence.length), {
    from: withBacktickFence.length - 6,
    to: withBacktickFence.length,
    query: 'after',
  });

  const withTildeFence = '~~~\n/hidden\n~~~';
  assert.equal(detectSlashQuery(withTildeFence, withTildeFence.indexOf('/hidden') + 7), null);
});

test('filterSlashCommands matches Chinese, English, and pinyin aliases with exact/prefix ranking', () => {
  assert.equal(filterSlashCommands('').length, slashCommands.length);
  assert.equal(filterSlashCommands('提醒')[0]?.id, 'note');
  assert.equal(filterSlashCommands('公式')[0]?.id, 'formula');
  assert.equal(filterSlashCommands('mermaid')[0]?.id, 'mermaid');
  assert.equal(filterSlashCommands('todo')[0]?.id, 'task');
  assert.equal(filterSlashCommands('lct')[0]?.id, 'mermaid');
  assert.equal(filterSlashCommands('bg')[0]?.id, 'table');
  assert.equal(filterSlashCommands('txk')[0]?.id, 'note');
  assert.equal(filterSlashCommands('sxgs')[0]?.id, 'formula');
  assert.equal(filterSlashCommands('dmk')[0]?.id, 'code');
  assert.equal(filterSlashCommands('zdk')[0]?.id, 'collapse');
  assert.equal(filterSlashCommands('bqk')[0]?.id, 'tabs');
  assert.equal(filterSlashCommands('rwqd')[0]?.id, 'task');
  assert.equal(filterSlashCommands('fgx')[0]?.id, 'divider');
  assert.equal(filterSlashCommands('jmqk')[0]?.id, 'encrypted');
  assert.equal(filterSlashCommands('shuxue')[0]?.id, 'formula');
  assert.equal(filterSlashCommands('tixing')[0]?.id, 'note');
  assert.equal(filterSlashCommands('xt')[0]?.id, 'italic');
  assert.equal(filterSlashCommands('xzt')[0]?.id, 'quiz');
  assert.deepEqual(filterSlashCommands('definitely-no-such-syntax-xyz'), []);
});

test('computeSlashInsertion separates multi-line blocks cleanly and returns a valid cursor position', () => {
  const inlineDoc = 'say /bold now';
  const inlinePlan = computeSlashInsertion(inlineDoc, 4, 9, '**重点文字**');
  assert.equal(inlinePlan.insert, '**重点文字**');
  assert.equal(inlinePlan.cursor, 4 + '**重点文字**'.length);

  const blockDoc = 'intro /note';
  const blockTemplate = ':::info\n内容\n:::';
  const blockPlan = computeSlashInsertion(blockDoc, 6, 11, blockTemplate);
  assert.equal(blockPlan.insert, `\n${blockTemplate}`);
  assert.equal(blockPlan.cursor, 6 + 1 + blockTemplate.length);

  const middleDoc = 'intro /note next';
  const middlePlan = computeSlashInsertion(middleDoc, 6, 11, blockTemplate);
  assert.equal(middlePlan.insert, `\n${blockTemplate}\n`);
  assert.equal(middlePlan.cursor, 6 + 1 + blockTemplate.length);
});
