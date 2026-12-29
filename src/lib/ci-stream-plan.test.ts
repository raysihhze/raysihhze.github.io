import assert from 'node:assert/strict';
import test from 'node:test';
import { computeCiStreamPacing, computePhraseDelayMs, isAtomicStreamBlock, segmentIntoPhrases } from './ci-stream-plan';

test('isAtomicStreamBlock classifies rich visual blocks vs text blocks', () => {
  assert.equal(isAtomicStreamBlock('DIV', ['code-block-wrapper']), true);
  assert.equal(isAtomicStreamBlock('DIV', ['mermaid-wrapper']), true);
  assert.equal(isAtomicStreamBlock('TABLE', []), true);
  assert.equal(isAtomicStreamBlock('HR', []), true);
  assert.equal(isAtomicStreamBlock('P', []), false);
  assert.equal(isAtomicStreamBlock('H2', []), false);
  assert.equal(isAtomicStreamBlock('UL', []), false);
});

test('segmentIntoPhrases groups Chinese and mixed prose losslessly into natural reading chunks', () => {
  const cn = '这里用于长期记录编程学习、系统设计、工具折腾与日常工程实践。';
  const cnPhrases = segmentIntoPhrases(cn);
  assert.equal(cnPhrases.join(''), cn);
  assert.ok(cnPhrases.length >= 4 && cnPhrases.length <= 12);
  // Punctuation should stay attached to its phrase rather than floating alone
  assert.ok(cnPhrases.every((phrase) => !/^[、。，；：]$/.test(phrase.trim())));

  const mixed = '构建框架：Astro + Tailwind CSS + TypeScript（纯静态输出）';
  const mixedPhrases = segmentIntoPhrases(mixed);
  assert.equal(mixedPhrases.join(''), mixed);
  assert.ok(mixedPhrases.length >= 4 && mixedPhrases.length <= 12);
});

test('computeCiStreamPacing adapts phrase speed and caps long articles', () => {
  const shortPost = computeCiStreamPacing(55, 10);
  assert.equal(shortPost.thinkingMs, 560);
  assert.ok(shortPost.basePhraseMs >= 16 && shortPost.basePhraseMs <= 28);
  assert.equal(shortPost.maxStreamBlocks, 10);

  const longPost = computeCiStreamPacing(320, 60);
  assert.equal(longPost.maxStreamBlocks, 22);
  assert.equal(longPost.basePhraseMs, 16);
  assert.equal(longPost.maxTotalStreamMs, 2550);
});

test('computePhraseDelayMs adds natural micro-breath at punctuation boundaries', () => {
  const base = 26;
  const normal = computePhraseDelayMs('系统设计', base, 2);
  const comma = computePhraseDelayMs('系统设计、', base, 2);
  const sentence = computePhraseDelayMs('工程实践。', base, 2);
  assert.ok(comma > normal);
  assert.ok(sentence > comma);
});
