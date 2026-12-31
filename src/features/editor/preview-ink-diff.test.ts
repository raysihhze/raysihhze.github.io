import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPreviewReveal,
  diffPreviewInk,
  findInsertedTextRange,
  MAX_PARTICLE_CHARS,
  MAX_SOFT_FADE_CHARS,
} from './preview-ink-diff';

test('initial load and identical text never animate', () => {
  assert.equal(findInsertedTextRange('', 'Hello world'), null);
  assert.deepEqual(classifyPreviewReveal('', '第一段正文'), { mode: 'none', range: null });
  assert.deepEqual(classifyPreviewReveal('相同内容', '相同内容'), { mode: 'none', range: null });
  assert.deepEqual(diffPreviewInk('', '第一段正文'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'none', range: null },
  });
  assert.deepEqual(diffPreviewInk('相同内容', '相同内容'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'none', range: null },
  });
});

test('appending Chinese or English text triggers particles on the exact tail range', () => {
  assert.deepEqual(classifyPreviewReveal('你好', '你好世界'), {
    mode: 'particles',
    range: { from: 2, to: 4, text: '世界' },
  });
  assert.deepEqual(classifyPreviewReveal('hello ', 'hello world'), {
    mode: 'particles',
    range: { from: 6, to: 11, text: 'world' },
  });
});

test('inserting text in the middle isolates the inserted slice', () => {
  assert.deepEqual(classifyPreviewReveal('前言结论', '前言和主体结论'), {
    mode: 'particles',
    range: { from: 2, to: 5, text: '和主体' },
  });
  assert.deepEqual(classifyPreviewReveal('ab cd', 'ab xy cd'), {
    mode: 'particles',
    range: { from: 3, to: 6, text: 'xy ' },
  });
});

test('IME replacement materializes the committed Chinese text and dissolves the pinyin', () => {
  assert.deepEqual(classifyPreviewReveal('多agent跑 ssi', '多agent跑 实施'), {
    mode: 'particles',
    range: { from: 8, to: 10, text: '实施' },
  });
  assert.deepEqual(diffPreviewInk('输入 ssi 试试', '输入 实施 试试'), {
    inserted: { mode: 'particles', range: { from: 3, to: 5, text: '实施' } },
    deleted: { mode: 'particles', range: { from: 3, to: 6, text: 'ssi' } },
  });
});

test('deletions trigger dissolve particles on the removed slice without triggering reveal', () => {
  assert.deepEqual(diffPreviewInk('你好世界', '你好'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'particles', range: { from: 2, to: 4, text: '世界' } },
  });
  assert.deepEqual(diffPreviewInk('测试 hello', '测试 helo'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'particles', range: { from: 6, to: 7, text: 'l' } },
  });
  assert.deepEqual(diffPreviewInk('前言和主体结论', '前言结论'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'particles', range: { from: 2, to: 5, text: '和主体' } },
  });
  assert.deepEqual(diffPreviewInk('foo mid baz', 'foo baz'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'particles', range: { from: 4, to: 8, text: 'mid ' } },
  });
  assert.deepEqual(diffPreviewInk('abc', ''), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'particles', range: { from: 0, to: 3, text: 'abc' } },
  });
});

test('whitespace-only edits and oversized deletions are suppressed', () => {
  assert.deepEqual(diffPreviewInk('段落一', '段落一   \n\t'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'none', range: null },
  });
  assert.deepEqual(diffPreviewInk('段落一   \n\t', '段落一'), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'none', range: null },
  });

  const atLimit = '删'.repeat(MAX_PARTICLE_CHARS);
  assert.equal(diffPreviewInk(`前缀${atLimit}`, '前缀').deleted.mode, 'particles');

  const overLimit = '删'.repeat(MAX_PARTICLE_CHARS + 1);
  assert.deepEqual(diffPreviewInk(`前缀${overLimit}`, '前缀').deleted, { mode: 'none', range: null });
});

test('particle and soft-fade thresholds classify medium pastes cleanly', () => {
  const atParticleLimit = '字'.repeat(MAX_PARTICLE_CHARS);
  assert.equal(classifyPreviewReveal('前缀', `前缀${atParticleLimit}`).mode, 'particles');

  const medium = '文'.repeat(80);
  assert.deepEqual(classifyPreviewReveal('开头段落', `开头段落${medium}`), {
    mode: 'soft-fade',
    range: { from: 4, to: 4 + medium.length, text: medium },
  });

  const atSoftLimit = '字'.repeat(MAX_SOFT_FADE_CHARS);
  assert.equal(classifyPreviewReveal('开头', `开头${atSoftLimit}`).mode, 'soft-fade');

  const overSoftLimit = '字'.repeat(MAX_SOFT_FADE_CHARS + 1);
  assert.deepEqual(classifyPreviewReveal('开头', `开头${overSoftLimit}`), { mode: 'none', range: null });
});

test('huge paste and full-document replacements suppress both reveal and dissolve', () => {
  const oldDoc = '这是一段足够长的原有文章内容，用于模拟切换草稿或全量替换场景。';
  const newDoc = '完全不同的新内容，'.repeat(12);
  assert.equal(findInsertedTextRange(oldDoc, newDoc), null);
  assert.deepEqual(diffPreviewInk(oldDoc, newDoc), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'none', range: null },
  });

  const hugeAppend = 'a'.repeat(MAX_SOFT_FADE_CHARS + 50);
  assert.deepEqual(classifyPreviewReveal(oldDoc, oldDoc + hugeAppend), { mode: 'none', range: null });
  assert.deepEqual(diffPreviewInk('旧字', hugeAppend), {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'none', range: null },
  });
});

test('surrogate pairs stay intact for insertions, deletions, and swaps', () => {
  const inserted = classifyPreviewReveal('hi 👋', 'hi 👋✨');
  assert.deepEqual(inserted, {
    mode: 'particles',
    range: { from: 5, to: 6, text: '✨' },
  });

  const deletedEmoji = diffPreviewInk('hi 👋✨', 'hi ✨');
  assert.deepEqual(deletedEmoji, {
    inserted: { mode: 'none', range: null },
    deleted: { mode: 'particles', range: { from: 3, to: 5, text: '👋' } },
  });

  const emojiSwap = diffPreviewInk('前缀 😀', '前缀 😃');
  assert.equal(emojiSwap.inserted.mode, 'particles');
  assert.equal(emojiSwap.inserted.range?.text, '😃');
  assert.equal(emojiSwap.deleted.mode, 'particles');
  assert.equal(emojiSwap.deleted.range?.text, '😀');
});
