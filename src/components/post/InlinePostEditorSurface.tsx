import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { EditorColophonGroup } from '@/features/editor/colophon';
import ArticleProperties from '@/features/editor/components/ArticleProperties';
import CodeEditor, { type CodeEditorHandle } from '@/features/editor/components/CodeEditor';
import EditorIcon from '@/features/editor/components/EditorIcon';
import GitHubPublishPanel from '@/features/editor/components/GitHubPublishPanel';
import ViewSwitch from '@/features/editor/components/ViewSwitch';
import { type ListEdit, parseEditorDocument, updateEditorList, updateEditorProperty } from '@/features/editor/document';
import { type EditorFormat, toolbarFormats } from '@/features/editor/formatting';
import { slugifyPostLink } from '@/features/editor/github-publish';
import { hydrateStagedImages, stagePastedImage } from '@/features/editor/image-store';
import { syntaxEntries } from '@/features/editor/syntax';
import '@/features/editor/editor.css';
import '@/styles/components/inline-editor.css';

export type InlineEditorMode = 'read' | 'live' | 'source';

export interface InlinePostEditorSurfaceProps {
  mode: Exclude<InlineEditorMode, 'read'>;
  source: string;
  draftId: string;
  repoPath: string;
  colophon: readonly EditorColophonGroup[];
  availableTags: readonly string[];
  availableCategories: readonly string[];
  categoryMap: Record<string, string>;
  dirty: boolean;
  onChangeMode: (next: InlineEditorMode) => void;
  onChangeSource: (next: string) => void;
  onPublished: (nextSource: string, sha: string) => void;
}

export default function InlinePostEditorSurface({
  mode,
  source,
  draftId,
  repoPath,
  colophon,
  availableTags,
  availableCategories,
  categoryMap,
  dirty,
  onChangeMode,
  onChangeSource,
  onPublished,
}: InlinePostEditorSurfaceProps) {
  const editorRef = useRef<CodeEditorHandle>(null);
  const [drawer, setDrawer] = useState<'properties' | 'publish' | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const parsed = useMemo(() => parseEditorDocument(source), [source]);

  useEffect(() => {
    void hydrateStagedImages().then(() => editorRef.current?.refreshLivePreview());
  }, []);

  useEffect(() => {
    if (!drawer) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawer(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer]);

  const editSource = (transform: (current: string) => string) => {
    try {
      onChangeSource(transform(source));
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法更新文章属性');
    }
  };

  const handleFormat = (action: EditorFormat) => {
    if (!editorRef.current?.format(action)) {
      setError('请将光标放在正文中再应用格式，文章属性请在右侧属性面板编辑。');
    } else {
      setError('');
    }
  };

  const handlePasteImage = async (file: File) => {
    setError('');
    setStatus('正在压缩图片为 WebP…');
    try {
      const slug =
        (typeof parsed.data.link === 'string' && parsed.data.link.trim()) ||
        slugifyPostLink(typeof parsed.data.title === 'string' ? parsed.data.title : 'post');
      const staged = await stagePastedImage(file, slug);
      editorRef.current?.insert(`\n${staged.markdown}\n`);
      requestAnimationFrame(() => editorRef.current?.refreshLivePreview());
      setStatus('图片已粘贴（发布更新时打包提交）');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '粘贴图片失败');
      setStatus('');
    }
  };

  return (
    <div className="inline-editor-shell" data-inline-editor>
      <div className="inline-editor-bar">
        <ViewSwitch
          label="编辑模式切换"
          value={mode}
          onChange={onChangeMode}
          options={[
            { value: 'read', label: '阅读', icon: 'preview' },
            { value: 'live', label: '实时编辑', icon: 'edit' },
            { value: 'source', label: '源码', icon: 'code' },
          ]}
        />

        <div className="inline-editor-tools">
          {toolbarFormats.slice(0, 6).map((id) => {
            const entry = syntaxEntries.find((item) => item.id === id);
            if (!entry) return null;
            return (
              <button
                key={id}
                type="button"
                className="editor-icon-button"
                title={entry.label}
                aria-label={entry.label}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleFormat(id)}
              >
                <EditorIcon name={id} />
              </button>
            );
          })}
          <span className="editor-divider" />
          <button
            type="button"
            className="editor-icon-button"
            title="撤销"
            aria-label="撤销"
            onClick={() => editorRef.current?.undo()}
          >
            <EditorIcon name="undo" />
          </button>
          <button
            type="button"
            className="editor-icon-button"
            title="重做"
            aria-label="重做"
            onClick={() => editorRef.current?.redo()}
          >
            <EditorIcon name="redo" />
          </button>
        </div>

        <div className="inline-editor-actions">
          <button
            type="button"
            className={`editor-button ${drawer === 'properties' ? 'editor-soft' : ''}`}
            onClick={() => setDrawer((cur) => (cur === 'properties' ? null : 'properties'))}
          >
            <EditorIcon name="settings" />
            <span>属性</span>
          </button>
          <button
            type="button"
            className="editor-button editor-primary"
            onClick={() => setDrawer((cur) => (cur === 'publish' ? null : 'publish'))}
          >
            <EditorIcon name="publish" />
            <span>{dirty ? '发布更新' : '推送 GitHub'}</span>
          </button>
        </div>
      </div>

      {(status || error) && (
        <div className={`inline-editor-notice ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
          <span>{error || status}</span>
          <button
            type="button"
            className="editor-icon-button"
            aria-label="关闭提示"
            onClick={() => {
              setError('');
              setStatus('');
            }}
          >
            <EditorIcon name="close" />
          </button>
        </div>
      )}

      {drawer &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="inline-drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={drawer === 'publish' ? '发布更新至 GitHub' : '文章属性'}
          >
            <div className="inline-drawer-scrim" aria-hidden="true" onClick={() => setDrawer(null)} />
            <aside className="inline-drawer-sheet">
              <header className="inline-drawer-head">
                <strong>{drawer === 'publish' ? '发布更新至 GitHub' : '文章属性'}</strong>
                <button type="button" className="editor-icon-button" aria-label="收起面板" onClick={() => setDrawer(null)}>
                  <EditorIcon name="close" />
                </button>
              </header>
              <div className="inline-drawer-body">
                {drawer === 'publish' ? (
                  <GitHubPublishPanel
                    source={source}
                    isUpdate
                    existingRepoPath={repoPath}
                    categoryMap={categoryMap}
                    onPublished={(result) => {
                      onPublished(result.updatedSource, result.commitSha);
                      setStatus(`已推送至 GitHub (${result.commitSha.slice(0, 7)})，约 1 分钟后上线`);
                    }}
                  />
                ) : (
                  <ArticleProperties
                    data={parsed.data}
                    error={parsed.error}
                    colophon={colophon}
                    availableTags={availableTags}
                    availableCategories={availableCategories}
                    onChange={(key, value) => editSource((s) => updateEditorProperty(s, key, value))}
                    onListChange={(key, edit: ListEdit) => editSource((s) => updateEditorList(s, key, edit))}
                  />
                )}
              </div>
            </aside>
          </div>,
          document.body,
        )}

      <div className="inline-editor-canvas">
        <CodeEditor
          ref={editorRef}
          source={source}
          draftId={draftId}
          livePreview={mode === 'live'}
          onChange={onChangeSource}
          onPasteImage={handlePasteImage}
        />
      </div>
    </div>
  );
}
