import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CiEvolveResult } from '../ci';
import { applyEvolveSelection, extractEvolveBody, hasApplicableEvolveBody } from './ci-evolve';
import { parseEditorDocument } from './document';

const sampleResult: CiEvolveResult = {
  mode: 'full',
  body: '# 重构后的标题\n\n整理后的正文。\n\n| 项 | 说明 |\n| --- | --- |\n| A | 示例 |\n',
  metadata: {
    title: '新标题',
    description: '更清晰的摘要说明',
    categories: ['笔记', '前端'],
    tags: ['Astro', 'Markdown'],
  },
  newCategories: ['前端'],
  newTags: ['Markdown'],
  notes: '整理了对比表格并补齐分类标签',
};

test('extractEvolveBody strips YAML frontmatter and preserves body bytes', () => {
  const source = '---\ntitle: 测试\ndate: 2026-04-01 12:00:00\n---\n\n正文第一行\n\n正文第二行\n';
  assert.equal(extractEvolveBody(source), '\n正文第一行\n\n正文第二行\n');
  assert.equal(extractEvolveBody('# 纯正文\n\n内容'), '# 纯正文\n\n内容');
});

test('apply body only leaves frontmatter untouched and preserves LF and CRLF endings', () => {
  for (const eol of ['\n', '\r\n'] as const) {
    const fm = [
      '---',
      'title: "旧标题" # 保留注释',
      'date: 2026-04-01 12:00:00',
      'link: keep-me',
      'colophon: [ai-assisted]',
      '---',
    ].join(eol);
    const source = `${fm}${eol}${eol}旧正文${eol}`;

    const merged = applyEvolveSelection(source, sampleResult, {
      applyBody: true,
      applyTitle: false,
      applyDescription: false,
      applyCategories: false,
      applyTags: false,
    });

    assert.ok(merged.startsWith(`${fm}${eol}${eol}`), `frontmatter should remain byte-identical for ${JSON.stringify(eol)}`);
    if (eol === '\r\n') {
      assert.ok(!/(?<!\r)\n/.test(merged), 'CRLF document must not contain bare LF');
      assert.ok(merged.includes('# 重构后的标题\r\n\r\n整理后的正文。'));
    } else {
      assert.ok(!merged.includes('\r'), 'LF document must not contain CR');
      assert.ok(merged.includes('# 重构后的标题\n\n整理后的正文。'));
    }
    assert.equal(parseEditorDocument(merged).data.title, '旧标题');
    assert.equal(parseEditorDocument(merged).data.link, 'keep-me');
  }
});

test('apply metadata only keeps body bytes 100% untouched and preserves existing fields', () => {
  const originalBody = '\n原文段落  \n\n```ts\nconst x = 1;\n```\n\n';
  const source =
    [
      '---',
      'title: 旧标题',
      'date: 2026-03-10 08:30:00',
      'link: custom-slug',
      'draft: true',
      'sticky: 2',
      'cover: https://example.com/cover.webp',
      'colophon:',
      '  - draft-note',
      'tags:',
      '  - 旧标签',
      '---',
      '',
    ].join('\n') + originalBody;

  const merged = applyEvolveSelection(source, sampleResult, {
    applyBody: false,
    applyTitle: true,
    applyDescription: true,
    applyCategories: true,
    applyTags: true,
  });

  const parsed = parseEditorDocument(merged);
  assert.equal(parsed.body, originalBody);
  assert.equal(parsed.data.title, '新标题');
  assert.equal(parsed.data.description, '更清晰的摘要说明');
  assert.deepEqual(parsed.data.categories, ['笔记', '前端']);
  assert.deepEqual(parsed.data.tags, ['Astro', 'Markdown']);
  assert.equal(parsed.data.date, '2026-03-10 08:30:00');
  assert.equal(parsed.data.link, 'custom-slug');
  assert.equal(parsed.data.draft, true);
  assert.equal(parsed.data.sticky, 2);
  assert.equal(parsed.data.cover, 'https://example.com/cover.webp');
  assert.deepEqual(parsed.data.colophon, ['draft-note']);
});

test('apply both body and selective metadata updates only checked fields', () => {
  const source =
    '---\ntitle: 保留旧标题\ndescription: 保留旧描述\ndate: 2026-04-02 10:00:00\ncategories: [随笔]\ntags: [旧]\n---\n\n原始内容\n';

  const merged = applyEvolveSelection(
    source,
    {
      ...sampleResult,
      body: '\n\n# 已排版\n\n新内容\n',
    },
    {
      applyBody: true,
      applyTitle: false,
      applyDescription: false,
      applyCategories: true,
      applyTags: true,
    },
  );

  const parsed = parseEditorDocument(merged);
  assert.equal(parsed.data.title, '保留旧标题');
  assert.equal(parsed.data.description, '保留旧描述');
  assert.equal(parsed.data.date, '2026-04-02 10:00:00');
  assert.deepEqual(parsed.data.categories, ['笔记', '前端']);
  assert.deepEqual(parsed.data.tags, ['Astro', 'Markdown']);
  assert.ok(merged.includes('---\n\n# 已排版\n\n新内容\n'));
});

test('document without initial frontmatter gets frontmatter cleanly when metadata is applied', () => {
  const lfSource = '# 标题\n\n没有 frontmatter 的正文。\n';
  const lfMerged = applyEvolveSelection(lfSource, sampleResult, {
    applyBody: false,
    applyTitle: true,
    applyDescription: false,
    applyCategories: true,
    applyTags: true,
  });
  const lfParsed = parseEditorDocument(lfMerged);
  assert.equal(lfParsed.data.title, '新标题');
  assert.deepEqual(lfParsed.data.categories, ['笔记', '前端']);
  assert.deepEqual(lfParsed.data.tags, ['Astro', 'Markdown']);
  assert.equal(lfParsed.body, lfSource);

  const crlfSource = '# 标题\r\n\r\nCRLF 正文。\r\n';
  const crlfMerged = applyEvolveSelection(crlfSource, sampleResult, {
    applyBody: false,
    applyTitle: true,
    applyDescription: false,
    applyCategories: false,
    applyTags: false,
  });
  assert.ok(!/(?<!\r)\n/.test(crlfMerged), 'newly added frontmatter should match CRLF body');
  assert.equal(parseEditorDocument(crlfMerged).data.title, '新标题');
  assert.equal(parseEditorDocument(crlfMerged).body, crlfSource);
});

test('empty body guard never wipes body in metadata mode or when result.body is empty', () => {
  const source = '---\ntitle: 原文\n---\n\n不能被清空的正文。\n';

  const metadataModeResult: CiEvolveResult = {
    ...sampleResult,
    mode: 'metadata',
    body: '# 不该被应用的文本',
  };
  const fromMetadataMode = applyEvolveSelection(source, metadataModeResult, {
    applyBody: true,
    applyTitle: true,
    applyDescription: false,
    applyCategories: false,
    applyTags: false,
  });
  assert.equal(parseEditorDocument(fromMetadataMode).body, '\n不能被清空的正文。\n');
  assert.equal(parseEditorDocument(fromMetadataMode).data.title, '新标题');
  assert.equal(hasApplicableEvolveBody(source, metadataModeResult), false);

  const emptyBodyResult: CiEvolveResult = {
    ...sampleResult,
    mode: 'full',
    body: '   \n\n  ',
  };
  const fromEmptyBody = applyEvolveSelection(source, emptyBodyResult, {
    applyBody: true,
    applyTitle: false,
    applyDescription: false,
    applyCategories: false,
    applyTags: false,
  });
  assert.equal(fromEmptyBody, source);
  assert.equal(hasApplicableEvolveBody(source, emptyBodyResult), false);
});
