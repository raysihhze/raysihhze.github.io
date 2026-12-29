import assert from 'node:assert/strict';
import test from 'node:test';
import { EditorState } from '@codemirror/state';
import { livePreviewField, obsidianLivePreview } from './live-preview';

function getLineClasses(docText: string, cursorPos = 0): Map<number, string> {
  const state = EditorState.create({
    doc: docText,
    selection: { anchor: cursorPos },
    extensions: [obsidianLivePreview()],
  });
  const decorations = state.field(livePreviewField);
  const classes = new Map<number, string>();
  decorations.between(0, state.doc.length, (from, _to, value) => {
    const className = value.spec.class;
    if (typeof className !== 'string') return;
    const lineNo = state.doc.lineAt(from).number;
    const existing = classes.get(lineNo);
    classes.set(lineNo, existing ? `${existing} ${className}` : className);
  });
  return classes;
}

test('callout decoration closes cleanly at bare ::: and does not bleed into following lines', () => {
  const doc = ':::info\n内容\n:::\n\nhi\n是多少但是';
  const classes = getLineClasses(doc);

  assert.match(classes.get(1) ?? '', /cm-lp-callout-info/);
  assert.match(classes.get(1) ?? '', /cm-lp-callout-start/);
  assert.match(classes.get(2) ?? '', /cm-lp-callout-info/);
  assert.match(classes.get(3) ?? '', /cm-lp-callout-info/);
  assert.match(classes.get(3) ?? '', /cm-lp-callout-end/);
  assert.doesNotMatch(classes.get(4) ?? '', /cm-lp-callout/);
  assert.doesNotMatch(classes.get(5) ?? '', /cm-lp-callout/);
  assert.doesNotMatch(classes.get(6) ?? '', /cm-lp-callout/);
});

test('sequential callouts track kinds independently and encrypted blocks are styled', () => {
  const doc =
    ':::info\n第一段\n:::\n\n中间正文\n\n:::warning\n注意\n:::\n\n:::encrypted{password="demo"}\n私密内容\n:::\n\n结尾';
  const classes = getLineClasses(doc);

  assert.match(classes.get(2) ?? '', /cm-lp-callout-info/);
  assert.doesNotMatch(classes.get(5) ?? '', /cm-lp-callout/);
  assert.match(classes.get(7) ?? '', /cm-lp-callout-warning/);
  assert.match(classes.get(8) ?? '', /cm-lp-callout-warning/);
  assert.match(classes.get(9) ?? '', /cm-lp-callout-end/);
  assert.match(classes.get(11) ?? '', /cm-lp-callout-encrypted/);
  assert.match(classes.get(12) ?? '', /cm-lp-callout-encrypted/);
  assert.match(classes.get(13) ?? '', /cm-lp-callout-end/);
  assert.doesNotMatch(classes.get(15) ?? '', /cm-lp-callout/);
});
