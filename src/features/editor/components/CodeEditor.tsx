import { isolateHistory, redo, undo } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { Compartment, EditorSelection, EditorState, type EditorStateConfig, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { isMotionDisabled } from '@lib/motion-level';
import { basicSetup } from 'codemirror';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { parseEditorDocument } from '../document';
import { restoreEditorHistory, saveEditorHistory } from '../editor-history';
import { type EditorFormat, formatEditorSelection } from '../formatting';
import { obsidianLivePreview, refreshLivePreviewEffect } from '../live-preview';
import { computeBodyLineContext, type PreviewSyncTarget } from '../preview-sync';
import { computeSlashInsertion, detectSlashQuery, filterSlashCommands, type SlashCommandItem } from '../slash-commands';
import {
  insertEditorTemplate,
  isPureCrlf,
  normalizeInsertedLineBreaks,
  normalizeMixedLineEndings,
  updateEditorSource,
} from '../source-edit';
import SlashCommandMenu, { type SlashMenuPosition } from './SlashCommandMenu';

interface SlashMenuState {
  from: number;
  to: number;
  query: string;
  items: SlashCommandItem[];
  activeIndex: number;
  position: SlashMenuPosition;
}

const MODE_TRANSITION_MS = 220;

export interface CodeEditorHandle {
  insert: (source: string) => boolean;
  saveHistory: () => void;
  format: (action: EditorFormat) => boolean;
  undo: () => void;
  redo: () => void;
  focus: () => void;
  refreshLivePreview: () => void;
}

interface Props {
  source: string;
  draftId: string;
  livePreview?: boolean;
  onChange: (source: string) => void;
  onSelectionChange?: (position: { line: number; column: number }) => void;
  onSyncTarget?: (target: PreviewSyncTarget) => void;
  onPasteImage?: (file: File) => void | Promise<void>;
  ref?: Ref<CodeEditorHandle>;
}

export default function CodeEditor({
  source,
  draftId,
  livePreview = true,
  onChange,
  onSelectionChange,
  onSyncTarget,
  onPasteImage,
  ref,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const liveCompartment = useRef(new Compartment());
  const persistHistory = useRef<() => void>(() => {});
  const change = useRef(onChange);
  change.current = onChange;
  const selectionChange = useRef(onSelectionChange);
  selectionChange.current = onSelectionChange;
  const syncTargetRef = useRef(onSyncTarget);
  syncTargetRef.current = onSyncTarget;
  const pasteImage = useRef(onPasteImage);
  pasteImage.current = onPasteImage;
  const initial = useRef(source);
  initial.current = source;
  const initialLive = useRef(livePreview);
  initialLive.current = livePreview;
  const didMountLive = useRef(false);
  const transitionTimer = useRef<number | null>(null);

  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const slashMenuRef = useRef<SlashMenuState | null>(null);
  slashMenuRef.current = slashMenu;

  const updateSlashMenu = (next: SlashMenuState | null) => {
    slashMenuRef.current = next;
    setSlashMenu(next);
  };

  const applySlashCommand = (item: SlashCommandItem): boolean => {
    const editor = view.current;
    const menu = slashMenuRef.current;
    if (!editor || !menu) return false;
    const { state } = editor;
    const docText = state.doc.toString();
    if (menu.from < 0 || menu.to > docText.length || menu.from > menu.to) {
      updateSlashMenu(null);
      return false;
    }
    const plan = computeSlashInsertion(docText, menu.from, menu.to, item.source);
    editor.dispatch(
      state.update({
        changes: { from: plan.from, to: plan.to, insert: state.toText(plan.insert.replace(/\r\n?|\n/g, state.lineBreak)) },
        selection: EditorSelection.cursor(plan.cursor),
        userEvent: 'input.complete',
        annotations: isolateHistory.of('full'),
        scrollIntoView: true,
      }),
    );
    updateSlashMenu(null);
    editor.focus();
    return true;
  };
  const applySlashCommandRef = useRef(applySlashCommand);
  applySlashCommandRef.current = applySlashCommand;

  useEffect(() => {
    if (!container.current) return;
    container.current.dataset.draftId = draftId;
    let lastEditAt = 0;
    let pointerDown = false;
    let isComposing = false;
    let caretAnimTimer: number | null = null;
    let typewriterRaf: number | null = null;
    let typewriterTarget = 0;
    let editorViewInstance: EditorView | null = null;
    const cancelTypewriter = () => {
      if (typewriterRaf !== null) {
        cancelAnimationFrame(typewriterRaf);
        typewriterRaf = null;
      }
    };
    const suppressCaretAnim = (ms?: number) => {
      const dom = editorViewInstance?.dom;
      if (!dom) return;
      dom.classList.add('cm-no-caret-anim');
      if (caretAnimTimer !== null) {
        window.clearTimeout(caretAnimTimer);
        caretAnimTimer = null;
      }
      if (ms !== undefined) {
        caretAnimTimer = window.setTimeout(() => {
          caretAnimTimer = null;
          if (!pointerDown && !isComposing) editorViewInstance?.dom.classList.remove('cm-no-caret-anim');
        }, ms);
      }
    };
    const scheduleTypewriterScroll = (editorView: EditorView) => {
      const scroller = editorView.scrollDOM;
      if (scroller.scrollHeight <= scroller.clientHeight + 24) return;
      const head = editorView.state.selection.main.head;
      const line = editorView.state.doc.lineAt(head);
      const ctx = computeBodyLineContext(editorView.state.doc.toString(), line.number, editorView.state.doc.lines);
      if (ctx.inFrontmatter) return;
      const coords = editorView.coordsAtPos(head);
      if (!coords) return;
      const scrollerRect = scroller.getBoundingClientRect();
      const height = Math.max(1, scrollerRect.height);
      const rel = (coords.top - scrollerRect.top) / height;
      if (rel >= 0.28 && rel <= 0.62) return;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const target = Math.max(0, Math.min(maxScroll, scroller.scrollTop + (coords.top - scrollerRect.top) - height * 0.46));
      if (Math.abs(target - scroller.scrollTop) < 0.75) return;
      typewriterTarget = target;
      if (typewriterRaf !== null) return;
      const step = () => {
        const current = scroller.scrollTop;
        const delta = typewriterTarget - current;
        if (Math.abs(delta) < 0.75) {
          scroller.scrollTop = typewriterTarget;
          typewriterRaf = null;
          return;
        }
        const next = current + delta * 0.22;
        scroller.scrollTop = next;
        if (Math.abs(scroller.scrollTop - current) < 0.1) {
          typewriterRaf = null;
          return;
        }
        typewriterRaf = requestAnimationFrame(step);
      };
      typewriterRaf = requestAnimationFrame(step);
    };
    const setSlashMenuState = (next: SlashMenuState | null) => {
      slashMenuRef.current = next;
      setSlashMenu(next);
    };
    const reportSelection = (state: EditorState) => {
      const position = state.selection.main.head;
      const line = state.doc.lineAt(position);
      selectionChange.current?.({ line: line.number, column: position - line.from + 1 });
    };
    const emitCursorSync = (editorView: EditorView) => {
      const emit = syncTargetRef.current;
      if (!emit) return;
      const { state } = editorView;
      const head = state.selection.main.head;
      const line = state.doc.lineAt(head);
      const docText = state.doc.toString();
      const ctx = computeBodyLineContext(docText, line.number, state.doc.lines);
      if (ctx.inFrontmatter) return;
      const scroller = editorView.scrollDOM;
      const scrollerRect = scroller.getBoundingClientRect();
      const coords = editorView.coordsAtPos(head);
      const rawRatio = coords && scrollerRect.height > 0 ? (coords.top - scrollerRect.top) / scrollerRect.height : 0.55;
      const viewportRatio = Math.max(0, Math.min(1, rawRatio));
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const scrollRatio = maxScroll > 0 ? Math.max(0, Math.min(1, scroller.scrollTop / maxScroll)) : 0;
      const trailingBlank = line.to >= state.doc.length || state.doc.sliceString(line.to).trim() === '';
      const atBottom = ctx.bodyLine >= Math.max(1, ctx.bodyLineCount - 1) || trailingBlank;
      emit({
        kind: 'cursor',
        bodyLine: ctx.bodyLine,
        bodyLineCount: ctx.bodyLineCount,
        viewportRatio,
        scrollRatio,
        atBottom,
      });
    };
    const closeSlashMenu = () => {
      if (slashMenuRef.current !== null) setSlashMenuState(null);
    };
    const syncSlashMenu = (editorView: EditorView) => {
      if (!editorView.hasFocus || !editorView.state.selection.main.empty) {
        closeSlashMenu();
        return;
      }
      const docText = editorView.state.doc.toString();
      const match = detectSlashQuery(docText, editorView.state.selection.main.head);
      if (!match) {
        closeSlashMenu();
        return;
      }
      const coords = editorView.coordsAtPos(match.from) ?? editorView.coordsAtPos(match.to);
      if (!coords) {
        closeSlashMenu();
        return;
      }
      const items = filterSlashCommands(match.query);
      const prev = slashMenuRef.current;
      const unchangedToken = prev && prev.from === match.from && prev.query === match.query;
      const activeIndex = unchangedToken ? Math.min(prev.activeIndex, Math.max(0, items.length - 1)) : 0;
      setSlashMenuState({
        from: match.from,
        to: match.to,
        query: match.query,
        items,
        activeIndex,
        position: { left: coords.left, top: coords.top, bottom: coords.bottom },
      });
    };
    const moveSlashIndex = (delta: 1 | -1) => {
      const current = slashMenuRef.current;
      if (!current || current.items.length === 0) return false;
      const count = current.items.length;
      const activeIndex = (current.activeIndex + delta + count) % count;
      setSlashMenuState({ ...current, activeIndex });
      return true;
    };
    const rawInitial = initial.current;
    const normalizedInitial = normalizeMixedLineEndings(rawInitial);
    const pureCrlf = isPureCrlf(normalizedInitial);
    const theme = new Compartment();
    const darkTheme = () => (document.documentElement.classList.contains('dark') ? oneDark : []);
    const liveExt = () => (initialLive.current ? obsidianLivePreview() : []);
    const config: EditorStateConfig = {
      doc: normalizedInitial,
      selection: {
        anchor: normalizedInitial
          .slice(0, normalizedInitial.length - parseEditorDocument(normalizedInitial).body.length)
          .replace(/\r\n?/g, '\n').length,
      },
      extensions: [
        ...(pureCrlf ? [EditorState.lineSeparator.of('\r\n')] : []),
        normalizeInsertedLineBreaks(),
        EditorView.clipboardInputFilter.of((text, state) => text.replace(/\r\n?|\n/g, state.lineBreak)),
        Prec.highest(
          keymap.of([
            {
              key: 'ArrowDown',
              run: () => moveSlashIndex(1),
            },
            {
              key: 'ArrowUp',
              run: () => moveSlashIndex(-1),
            },
            {
              key: 'Enter',
              run: () => {
                const current = slashMenuRef.current;
                const item = current?.items[current.activeIndex];
                return item ? applySlashCommandRef.current(item) : false;
              },
            },
            {
              key: 'Tab',
              run: () => {
                const current = slashMenuRef.current;
                const item = current?.items[current.activeIndex];
                return item ? applySlashCommandRef.current(item) : false;
              },
            },
            {
              key: 'Escape',
              run: () => {
                if (!slashMenuRef.current) return false;
                setSlashMenuState(null);
                return true;
              },
            },
          ]),
        ),
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        placeholder('写下你的想法…（输入 / 插入语法，支持 Ctrl+V 粘贴或拖入图片）'),
        EditorView.contentAttributes.of({ 'aria-label': 'Markdown 编辑区', spellcheck: 'false', autocapitalize: 'off' }),
        EditorView.domEventHandlers({
          paste(event) {
            if (!pasteImage.current) return false;
            const items = event.clipboardData?.items;
            if (!items) return false;
            for (const item of items) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                  event.preventDefault();
                  void pasteImage.current(file);
                  return true;
                }
              }
            }
            return false;
          },
          drop(event) {
            if (!pasteImage.current) return false;
            const files = event.dataTransfer?.files;
            if (!files?.length) return false;
            const images = [...files].filter((f) => f.type.startsWith('image/'));
            if (!images.length) return false;
            event.preventDefault();
            for (const file of images) void pasteImage.current(file);
            return true;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            lastEditAt = performance.now();
            change.current(update.state.sliceDoc());
          }
          if (update.selectionSet || update.docChanged) {
            reportSelection(update.state);
            if (update.docChanged || update.view.hasFocus) {
              emitCursorSync(update.view);
              if (!pointerDown && !isComposing && !isMotionDisabled()) {
                scheduleTypewriterScroll(update.view);
              }
            }
          }
          if (update.docChanged || update.selectionSet || update.focusChanged) syncSlashMenu(update.view);
        }),
        EditorView.theme({
          '&': { height: '100%', backgroundColor: 'hsl(var(--background))', color: 'hsl(var(--foreground))' },
          '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--editor-mono)' },
          '.cm-content': {
            padding: '12px 16px',
            fontSize: 'var(--editor-code-size, 15px)',
            lineHeight: '1.75',
            caretColor: 'hsl(var(--foreground))',
          },
          '.cm-content span': { textDecoration: 'none' },
          '.cm-gutters': { background: 'transparent', border: 'none', color: 'hsl(var(--muted-foreground) / .42)' },
          '&.cm-focused': { outline: 'none' },
          '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'hsl(var(--foreground))', borderLeftWidth: '2px' },
          '.cm-selectionHandle': { backgroundColor: 'hsl(var(--foreground))' },
          '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'hsl(var(--primary) / .05)' },
          '&.cm-focused .cm-selectionBackground': { backgroundColor: 'hsl(var(--primary) / .28)' },
        }),
        liveCompartment.current.of(liveExt()),
        theme.of(darkTheme()),
      ],
    };
    let state: EditorState | null = null;
    try {
      state = restoreEditorHistory(sessionStorage, draftId, normalizedInitial, config);
    } catch {
      // Storage access can be unavailable; the source editor still works.
    }
    const editor = new EditorView({ parent: container.current, state: state ?? EditorState.create(config) });
    editorViewInstance = editor;
    if (normalizedInitial !== rawInitial) change.current(normalizedInitial);
    const saveHistory = () => {
      try {
        saveEditorHistory(sessionStorage, draftId, editor.state);
      } catch {
        // A page reload must not depend on session storage being available.
      }
    };
    let scrollSyncRaf: number | null = null;
    const handleScroll = () => {
      suppressCaretAnim(120);
      closeSlashMenu();
      if (!syncTargetRef.current || scrollSyncRaf !== null) return;
      if (performance.now() - lastEditAt < 250) return;
      scrollSyncRaf = requestAnimationFrame(() => {
        scrollSyncRaf = null;
        const emit = syncTargetRef.current;
        if (!emit) return;
        const scroller = editor.scrollDOM;
        const scrollTop = scroller.scrollTop;
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const scrollRatio = maxScroll > 0 ? Math.max(0, Math.min(1, scrollTop / maxScroll)) : 0;
        const block = editor.lineBlockAtHeight(Math.max(0, scrollTop));
        const line = editor.state.doc.lineAt(block.from);
        const fraction = Math.max(0, Math.min(1, (scrollTop - block.top) / Math.max(1, block.height)));
        const ctx = computeBodyLineContext(editor.state.doc.toString(), line.number, editor.state.doc.lines);
        emit({
          kind: 'scroll',
          bodyLine: ctx.inFrontmatter ? 1 : ctx.bodyLine + fraction,
          bodyLineCount: ctx.bodyLineCount,
          viewportRatio: 0,
          scrollRatio,
          atBottom: maxScroll > 0 && scrollTop >= maxScroll - 8,
        });
      });
    };
    const handlePointerDown = () => {
      pointerDown = true;
      cancelTypewriter();
      suppressCaretAnim();
    };
    const handlePointerUp = () => {
      if (!pointerDown) return;
      pointerDown = false;
      if (!isComposing && caretAnimTimer === null) editor.dom.classList.remove('cm-no-caret-anim');
    };
    const handleCompositionStart = () => {
      isComposing = true;
      suppressCaretAnim();
    };
    const handleCompositionEnd = () => {
      isComposing = false;
      if (!pointerDown && caretAnimTimer === null) editor.dom.classList.remove('cm-no-caret-anim');
    };
    window.addEventListener('pagehide', saveHistory);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    editor.scrollDOM.addEventListener('scroll', handleScroll, { passive: true });
    editor.scrollDOM.addEventListener('pointerdown', handlePointerDown, { passive: true });
    editor.scrollDOM.addEventListener('wheel', cancelTypewriter, { passive: true });
    editor.scrollDOM.addEventListener('touchstart', cancelTypewriter, { passive: true });
    editor.contentDOM.addEventListener('compositionstart', handleCompositionStart);
    editor.contentDOM.addEventListener('compositionend', handleCompositionEnd);
    persistHistory.current = saveHistory;
    view.current = editor;
    reportSelection(editor.state);
    const observer = new MutationObserver(() => editor.dispatch({ effects: theme.reconfigure(darkTheme()) }));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      window.removeEventListener('pagehide', saveHistory);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      editor.scrollDOM.removeEventListener('scroll', handleScroll);
      editor.scrollDOM.removeEventListener('pointerdown', handlePointerDown);
      editor.scrollDOM.removeEventListener('wheel', cancelTypewriter);
      editor.scrollDOM.removeEventListener('touchstart', cancelTypewriter);
      editor.contentDOM.removeEventListener('compositionstart', handleCompositionStart);
      editor.contentDOM.removeEventListener('compositionend', handleCompositionEnd);
      if (caretAnimTimer !== null) window.clearTimeout(caretAnimTimer);
      cancelTypewriter();
      if (scrollSyncRaf !== null) cancelAnimationFrame(scrollSyncRaf);
      observer.disconnect();
      setSlashMenuState(null);
      editorViewInstance = null;
      editor.destroy();
      view.current = null;
      persistHistory.current = () => {};
    };
  }, [draftId]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({
      effects: liveCompartment.current.reconfigure(livePreview ? obsidianLivePreview() : []),
    });
    if (!didMountLive.current) {
      didMountLive.current = true;
      return;
    }
    const host = container.current;
    if (!host) return;
    if (transitionTimer.current !== null) window.clearTimeout(transitionTimer.current);
    host.classList.remove('editor-mode-transitioning');
    // Force a reflow so consecutive toggles restart the CSS keyframe animation.
    void host.offsetWidth;
    host.classList.add('editor-mode-transitioning');
    transitionTimer.current = window.setTimeout(() => {
      host.classList.remove('editor-mode-transitioning');
      transitionTimer.current = null;
    }, MODE_TRANSITION_MS);
  }, [livePreview]);

  useEffect(() => {
    return () => {
      if (transitionTimer.current !== null) {
        window.clearTimeout(transitionTimer.current);
        transitionTimer.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.sliceDoc() !== source) updateEditorSource(editor, source);
  }, [source]);

  useImperativeHandle(
    ref,
    () => ({
      insert: (text) => {
        const editor = view.current;
        if (!editor) return false;
        const applied = insertEditorTemplate(editor, text);
        editor.focus();
        return applied;
      },
      saveHistory: () => persistHistory.current(),
      format: (action) => {
        const editor = view.current;
        if (!editor) return false;
        const applied = formatEditorSelection(editor, action);
        editor.focus();
        return applied;
      },
      undo: () => {
        if (view.current) {
          undo(view.current);
          view.current.focus();
        }
      },
      redo: () => {
        if (view.current) {
          redo(view.current);
          view.current.focus();
        }
      },
      focus: () => view.current?.focus(),
      refreshLivePreview: () => {
        view.current?.dispatch({ effects: refreshLivePreviewEffect.of(null) });
      },
    }),
    [],
  );

  return (
    <>
      <div ref={container} className={`editor-code ${livePreview ? 'editor-live-preview' : ''}`} />
      {slashMenu && (
        <SlashCommandMenu
          items={slashMenu.items}
          activeIndex={slashMenu.activeIndex}
          position={slashMenu.position}
          onSelect={(item) => applySlashCommand(item)}
          onHoverIndex={(activeIndex) =>
            setSlashMenu((current) => {
              if (!current || current.activeIndex === activeIndex) return current;
              const next = { ...current, activeIndex };
              slashMenuRef.current = next;
              return next;
            })
          }
        />
      )}
    </>
  );
}
