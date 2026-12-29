import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBodyLineContext,
  computePreviewScrollTop,
  isPreviewSyncTarget,
  type PreviewLineAnchor,
  type PreviewScrollMetrics,
  type PreviewSyncTarget,
  resolveRestoredTabIndex,
} from './preview-sync';

const metrics: PreviewScrollMetrics = {
  contentTop: 0,
  contentBottom: 2000,
  viewportHeight: 600,
  maxScroll: 1400,
};

function makeTarget(overrides: Partial<PreviewSyncTarget>): PreviewSyncTarget {
  return {
    kind: 'cursor',
    bodyLine: 1,
    bodyLineCount: 100,
    viewportRatio: 0.5,
    scrollRatio: 0.5,
    atBottom: false,
    ...overrides,
  };
}

test('computeBodyLineContext separates frontmatter lines from body lines for LF and CRLF sources', () => {
  const lf = '---\ntitle: Demo\ntags: []\n---\nline 1\nline 2\nline 3';
  assert.deepEqual(computeBodyLineContext(lf, 1, 7), { bodyLine: 1, bodyLineCount: 3, inFrontmatter: true });
  assert.deepEqual(computeBodyLineContext(lf, 4, 7), { bodyLine: 1, bodyLineCount: 3, inFrontmatter: true });
  assert.deepEqual(computeBodyLineContext(lf, 5, 7), { bodyLine: 1, bodyLineCount: 3, inFrontmatter: false });
  assert.deepEqual(computeBodyLineContext(lf, 7, 7), { bodyLine: 3, bodyLineCount: 3, inFrontmatter: false });

  const crlf = '---\r\ntitle: Demo\r\n---\r\nbody 1\r\nbody 2';
  assert.deepEqual(computeBodyLineContext(crlf, 3, 5), { bodyLine: 1, bodyLineCount: 2, inFrontmatter: true });
  assert.deepEqual(computeBodyLineContext(crlf, 4, 5), { bodyLine: 1, bodyLineCount: 2, inFrontmatter: false });
  assert.deepEqual(computeBodyLineContext(crlf, 5, 5), { bodyLine: 2, bodyLineCount: 2, inFrontmatter: false });

  const plain = 'alpha\nbeta\ngamma';
  assert.deepEqual(computeBodyLineContext(plain, 1, 3), { bodyLine: 1, bodyLineCount: 3, inFrontmatter: false });
  assert.deepEqual(computeBodyLineContext(plain, 3, 3), { bodyLine: 3, bodyLineCount: 3, inFrontmatter: false });
});

test('computePreviewScrollTop returns 0 when preview is not scrollable', () => {
  const shortMetrics: PreviewScrollMetrics = { contentTop: 0, contentBottom: 300, viewportHeight: 600, maxScroll: 0 };
  assert.equal(computePreviewScrollTop(makeTarget({ bodyLine: 50, atBottom: true }), [], shortMetrics), 0);
  assert.equal(computePreviewScrollTop(makeTarget({ kind: 'scroll', scrollRatio: 0.8 }), [], shortMetrics), 0);
});

test('computePreviewScrollTop handles scroll boundaries and interpolates anchors with padding', () => {
  const anchors: PreviewLineAnchor[] = [
    { line: 10, top: 200, bottom: 260 },
    { line: 20, top: 800, bottom: 840 },
    // Backwards line and backwards top must be ignored to preserve monotonicity.
    { line: 15, top: 900, bottom: 940 },
    { line: 25, top: 750, bottom: 790 },
    { line: 30, top: 1000, bottom: 1060 },
  ];

  assert.equal(computePreviewScrollTop(makeTarget({ kind: 'scroll', scrollRatio: 0.004, bodyLine: 1 }), anchors, metrics), 0);
  assert.equal(
    computePreviewScrollTop(makeTarget({ kind: 'scroll', scrollRatio: 0.996, bodyLine: 99 }), anchors, metrics),
    metrics.maxScroll,
  );
  assert.equal(
    computePreviewScrollTop(makeTarget({ kind: 'scroll', scrollRatio: 0.6, atBottom: true, bodyLine: 90 }), anchors, metrics),
    metrics.maxScroll,
  );

  // Midpoint between line 10 (y=200) and line 20 (y=800) => y=500, minus 12px padding => 488.
  assert.equal(computePreviewScrollTop(makeTarget({ kind: 'scroll', bodyLine: 15, scrollRatio: 0.25 }), anchors, metrics), 488);

  // Fractional line 25 lies halfway between line 20 (y=800) and line 30 (y=1000) because (25, 750) was ignored.
  assert.equal(computePreviewScrollTop(makeTarget({ kind: 'scroll', bodyLine: 25, scrollRatio: 0.4 }), anchors, metrics), 888);
});

test('computePreviewScrollTop positions cursor within clamped viewport band and falls back without anchors', () => {
  const anchors: PreviewLineAnchor[] = [{ line: 50, top: 1000, bottom: 1040 }];
  // viewportRatio 0.5 => band = 300px => 1000 - 300 = 700.
  assert.equal(computePreviewScrollTop(makeTarget({ bodyLine: 50, viewportRatio: 0.5 }), anchors, metrics), 700);
  // Clamped low band 0.2 => 120px => 1000 - 120 = 880.
  assert.equal(computePreviewScrollTop(makeTarget({ bodyLine: 50, viewportRatio: 0.01 }), anchors, metrics), 880);
  // Clamped high band 0.76 => 456px => 1000 - 456 = 544.
  assert.equal(computePreviewScrollTop(makeTarget({ bodyLine: 50, viewportRatio: 0.99 }), anchors, metrics), 544);

  // Top and bottom shortcuts.
  assert.equal(computePreviewScrollTop(makeTarget({ bodyLine: 1, scrollRatio: 0.01 }), anchors, metrics), 0);
  assert.equal(computePreviewScrollTop(makeTarget({ bodyLine: 99, atBottom: true }), anchors, metrics), metrics.maxScroll);

  // Fallback with empty anchors: linear interpolation between contentTop (0) and contentBottom (2000).
  const expectedY = ((50 - 1) / (100 - 1)) * 2000;
  assert.equal(
    computePreviewScrollTop(makeTarget({ kind: 'scroll', bodyLine: 50, scrollRatio: 0.5 }), [], metrics),
    expectedY - 12,
  );
});

test('isPreviewSyncTarget validates postMessage sync payloads strictly', () => {
  assert.equal(isPreviewSyncTarget(makeTarget({})), true);
  assert.equal(isPreviewSyncTarget(null), false);
  assert.equal(isPreviewSyncTarget({ ...makeTarget({}), kind: 'jump' }), false);
  assert.equal(isPreviewSyncTarget({ ...makeTarget({}), bodyLine: Number.NaN }), false);
  assert.equal(isPreviewSyncTarget({ ...makeTarget({}), atBottom: 'yes' }), false);
});

test('resolveRestoredTabIndex preserves selected tab by label or clamped index across re-renders', () => {
  assert.equal(resolveRestoredTabIndex(['作用域', '闭包'], undefined), 0);
  assert.equal(resolveRestoredTabIndex(['作用域', '闭包'], { index: 1, label: '闭包' }), 1);
  // Matches by label even if a new tab was inserted ahead of it.
  assert.equal(resolveRestoredTabIndex(['基础', '作用域', '闭包'], { index: 1, label: '闭包' }), 2);
  // Falls back to the same index while renaming the currently active tab.
  assert.equal(resolveRestoredTabIndex(['作用域', '闭包原理'], { index: 1, label: '闭包' }), 1);
  // Clamps safely if trailing tabs were removed.
  assert.equal(resolveRestoredTabIndex(['作用域'], { index: 2, label: '已删除' }), 0);
  assert.equal(resolveRestoredTabIndex([], { index: 1, label: '闭包' }), 0);
});
