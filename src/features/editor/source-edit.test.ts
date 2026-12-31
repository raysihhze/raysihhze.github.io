import assert from 'node:assert/strict';
import test from 'node:test';
import { history, redo, undo } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { EditorSelection, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { updateEditorProperty } from './document';
import { formatEditorSelection } from './formatting';
import {
  insertEditorTemplate,
  isPureCrlf,
  normalizeInsertedLineBreaks,
  normalizeMixedLineEndings,
  updateEditorSource,
} from './source-edit';

function target(source: string, ranges: ReturnType<typeof EditorSelection.range>[], mainIndex = 0) {
  let state = EditorState.create({
    doc: source,
    selection: EditorSelection.create(ranges, mainIndex),
    extensions: [
      history(),
      markdown(),
      EditorState.allowMultipleSelections.of(true),
      EditorState.lineSeparator.of(source.includes('\r\n') ? '\r\n' : '\n'),
    ],
  });
  return {
    get state() {
      return state;
    },
    dispatch(transaction: ReturnType<EditorState['update']>) {
      state = transaction.state;
    },
  };
}

for (const newline of ['\n', '\r\n']) {
  test(`property edits retain body selection, source and undo (${JSON.stringify(newline)})`, () => {
    const source = `\uFEFF---${newline}title: 原标题 # 注释${newline}custom: null${newline}---${newline}BODY`;
    const from = source.replace(/\r\n/g, '\n').indexOf('BODY');
    const editor = target(source, [EditorSelection.range(from + 4, from)]);
    const edited = updateEditorProperty(source, 'title', '更长的标题');
    updateEditorSource(editor, edited);
    assert.equal(editor.state.sliceDoc(), edited);
    assert.equal(editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to), 'BODY');
    assert.ok(editor.state.selection.main.anchor > editor.state.selection.main.head);
    formatEditorSelection(editor, 'bold');
    assert.equal(editor.state.sliceDoc(), edited.replace('BODY', '**BODY**'));
    assert.equal(undo(editor), true);
    assert.equal(editor.state.sliceDoc(), edited);
    assert.equal(undo(editor), true);
    assert.equal(editor.state.sliceDoc(), source);
    assert.equal(redo(editor), true);
    assert.equal(editor.state.sliceDoc(), edited);
  });
}

test('property edits safely map selections inside the changed YAML and multiple body ranges', () => {
  const source = '---\ntitle: A\n---\n甲和乙';
  const editor = target(source, [EditorSelection.range(11, 12), EditorSelection.range(17, 18), EditorSelection.range(19, 20)]);
  updateEditorSource(editor, updateEditorProperty(source, 'title', 'Longer'));
  for (const range of editor.state.selection.ranges) assert.ok(range.from <= range.to && range.to <= editor.state.doc.length);
  assert.doesNotThrow(() => editor.dispatch(editor.state.update(editor.state.replaceSelection('X'))));
});

test('templates reject every selection crossing metadata, preserving the whole source', () => {
  const source = '---\ntitle: A\n---\nBODY';
  const editor = target(source, [EditorSelection.range(11, 12), EditorSelection.range(17, 21)], 1);
  const before = editor.state.selection;
  assert.equal(insertEditorTemplate(editor, ':::info\n模板\n:::'), false);
  assert.equal(editor.state.sliceDoc(), source);
  assert.equal(editor.state.selection, before);
  const crossing = target(source, [EditorSelection.range(11, 21)]);
  assert.equal(insertEditorTemplate(crossing, '**模板**'), false);
  assert.equal(crossing.state.sliceDoc(), source);
});

test('multi-selection templates remain outside YAML, preserve CRLF and undo once', () => {
  const source = '\uFEFF---\r\ntitle: A # 注释\r\n---\r\n甲和乙';
  const from = source.replace(/\r\n/g, '\n').indexOf('甲');
  const editor = target(source, [EditorSelection.range(from, from + 1), EditorSelection.range(from + 2, from + 3)]);
  assert.equal(insertEditorTemplate(editor, ':::info\n模板\n:::'), true);
  assert.equal(editor.state.sliceDoc().split('---\r\n')[1], 'title: A # 注释\r\n');
  assert.equal(editor.state.selection.ranges.length, 2);
  assert.equal(undo(editor), true);
  assert.equal(editor.state.sliceDoc(), source);
});

test('an inline template after metadata without a final newline starts a body line', () => {
  const source = '---\ntitle: A\n---';
  const editor = target(source, [EditorSelection.cursor(source.length)]);
  assert.equal(insertEditorTemplate(editor, '**模板**'), true);
  assert.equal(editor.state.sliceDoc(), `${source}\n**模板**`);
  assert.equal(undo(editor), true);
  assert.equal(editor.state.sliceDoc(), source);
});

test('isPureCrlf distinguishes pure CRLF from pure LF, lone CR and mixed endings', () => {
  assert.equal(isPureCrlf(''), false);
  assert.equal(isPureCrlf('no newline'), false);
  assert.equal(isPureCrlf('a\nb\nc'), false);
  assert.equal(isPureCrlf('a\rb\rc'), false);
  assert.equal(isPureCrlf('a\r\nb\r\nc'), true);
  assert.equal(isPureCrlf('a\r\nb\nc'), false);
  assert.equal(isPureCrlf('a\r\nb\rc'), false);
  assert.equal(isPureCrlf('a\nb\r\nc'), false);
});

test('normalizeMixedLineEndings heals mixed and lone CR endings while keeping pure LF and pure CRLF intact', () => {
  assert.equal(normalizeMixedLineEndings('a\nb\nc'), 'a\nb\nc');
  assert.equal(normalizeMixedLineEndings('\uFEFFa\r\nb\r\nc'), '\uFEFFa\r\nb\r\nc');
  assert.equal(
    normalizeMixedLineEndings('---\ntitle: A\n---\nline1\r\nline2\nline3'),
    '---\ntitle: A\n---\nline1\nline2\nline3',
  );
  assert.equal(normalizeMixedLineEndings('line1\rline2\r\nline3\nline4'), 'line1\nline2\nline3\nline4');
});

test('loading normalized mixed CRLF+LF into EditorState splits every line with no embedded CR or LF', () => {
  const mixed = '---\ntitle: Demo\n---\n第一行\r\n第二行\n第三行\r第四行';
  const normalized = normalizeMixedLineEndings(mixed);
  const pureCrlf = isPureCrlf(normalized);
  assert.equal(pureCrlf, false);
  const state = EditorState.create({
    doc: normalized,
    extensions: [markdown(), ...(pureCrlf ? [EditorState.lineSeparator.of('\r\n')] : [])],
  });
  assert.equal(state.doc.lines, 7);
  for (let i = 1; i <= state.doc.lines; i++) {
    const text = state.doc.line(i).text;
    assert.ok(!text.includes('\r') && !text.includes('\n'), `line ${i} contained control newline: ${JSON.stringify(text)}`);
  }
  assert.equal(state.doc.line(4).text, '第一行');
  assert.equal(state.doc.line(5).text, '第二行');
  assert.equal(state.doc.line(6).text, '第三行');
  assert.equal(state.doc.line(7).text, '第四行');
});

test('clipboardInputFilter normalizes pasted line endings for both LF and pure CRLF states', () => {
  const filterExt = EditorView.clipboardInputFilter.of((text, state) => text.replace(/\r\n?|\n/g, state.lineBreak));
  const lfState = EditorState.create({ doc: 'a\nb', extensions: [filterExt] });
  const crlfState = EditorState.create({ doc: 'a\r\nb', extensions: [EditorState.lineSeparator.of('\r\n'), filterExt] });

  const applyFilters = (state: EditorState, text: string) =>
    state.facet(EditorView.clipboardInputFilter).reduce((acc, fn) => fn(acc, state), text);

  assert.equal(applyFilters(lfState, 'x\r\ny\rz\nw'), 'x\ny\nz\nw');
  assert.equal(applyFilters(crlfState, 'x\ny\rz\r\nw'), 'x\r\ny\r\nz\r\nw');
});

test('normalizeInsertedLineBreaks splits bare LF inserted into a pure-CRLF state without emitting literal NL', () => {
  const crlfState = EditorState.create({
    doc: 'line1\r\nline2',
    extensions: [EditorState.lineSeparator.of('\r\n'), normalizeInsertedLineBreaks()],
  });
  const next = crlfState.update({
    changes: { from: crlfState.doc.length, insert: crlfState.toText('\n测试平滑打字\n') },
  }).state;
  assert.equal(next.doc.lines, 4);
  for (let i = 1; i <= next.doc.lines; i++) {
    const line = next.doc.line(i).text;
    assert.ok(!line.includes('\n') && !line.includes('\r'), `line ${i} must not contain raw newline`);
  }
  assert.equal(next.sliceDoc(), 'line1\r\nline2\r\n测试平滑打字\r\n');
});
