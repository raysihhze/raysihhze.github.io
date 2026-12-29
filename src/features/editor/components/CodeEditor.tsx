import { isolateHistory, redo, undo } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { Compartment, EditorSelection, EditorState, type EditorStateConfig, Prec } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { parseEditorDocument } from '../document';
import { restoreEditorHistory, saveEditorHistory } from '../editor-history';
import { type EditorFormat, formatEditorSelection } from '../formatting';
import { obsidianLivePreview, refreshLivePreviewEffect } from '../live-preview';
import { computeSlashInsertion, detectSlashQuery, filterSlashCommands, type SlashCommandItem } from '../slash-commands';
import { insertEditorTemplate, updateEditorSource } from '../source-edit';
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
  onPasteImage?: (file: File) => void | Promise<void>;
  ref?: Ref<CodeEditorHandle>;
}

export default function CodeEditor({
  source,
  draftId,
  livePreview = true,
  onChange,
  onSelectionChange,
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
        changes: { from: plan.from, to: plan.to, insert: state.toText(plan.insert) },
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
    const setSlashMenuState = (next: SlashMenuState | null) => {
      slashMenuRef.current = next;
      setSlashMenu(next);
    };
    const reportSelection = (state: EditorState) => {
      const position = state.selection.main.head;
      const line = state.doc.lineAt(position);
      selectionChange.current?.({ line: line.number, column: position - line.from + 1 });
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
    const theme = new Compartment();
    const darkTheme = () => (document.documentElement.classList.contains('dark') ? oneDark : []);
    const liveExt = () => (initialLive.current ? obsidianLivePreview() : []);
    const config: EditorStateConfig = {
      doc: initial.current,
      selection: {
        anchor: initial.current
          .slice(0, initial.current.length - parseEditorDocument(initial.current).body.length)
          .replace(/\r\n/g, '\n').length,
      },
      extensions: [
        EditorState.lineSeparator.of(initial.current.includes('\r\n') ? '\r\n' : '\n'),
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
          if (update.docChanged) change.current(update.state.sliceDoc());
          if (update.selectionSet || update.docChanged) reportSelection(update.state);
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
      state = restoreEditorHistory(sessionStorage, draftId, initial.current, config);
    } catch {
      // Storage access can be unavailable; the source editor still works.
    }
    const editor = new EditorView({ parent: container.current, state: state ?? EditorState.create(config) });
    const saveHistory = () => {
      try {
        saveEditorHistory(sessionStorage, draftId, editor.state);
      } catch {
        // A page reload must not depend on session storage being available.
      }
    };
    window.addEventListener('pagehide', saveHistory);
    editor.scrollDOM.addEventListener('scroll', closeSlashMenu, { passive: true });
    persistHistory.current = saveHistory;
    view.current = editor;
    reportSelection(editor.state);
    const observer = new MutationObserver(() => editor.dispatch({ effects: theme.reconfigure(darkTheme()) }));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      window.removeEventListener('pagehide', saveHistory);
      editor.scrollDOM.removeEventListener('scroll', closeSlashMenu);
      observer.disconnect();
      setSlashMenuState(null);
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
