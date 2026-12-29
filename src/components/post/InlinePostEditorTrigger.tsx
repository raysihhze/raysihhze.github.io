/**
 * Lightweight Obsidian-style mode menu (`阅读 / 实时编辑 / 源码`) placed in the article breadcrumb bar.
 * Regular readers pay zero CodeMirror bundle cost — the editor surface loads dynamically only when clicked.
 */

import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RiCheckLine, RiCodeSSlashLine, RiEditLine, RiEyeLine } from 'react-icons/ri';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { EditorColophonGroup } from '@/features/editor/colophon';
import type { InlineEditorMode } from './InlinePostEditorSurface';

const LazyInlineEditorSurface = lazy(() => import('./InlinePostEditorSurface'));

interface Props {
  sourcePath: string;
  repoPath: string;
  postId: string;
  colophon: readonly EditorColophonGroup[];
  availableTags: readonly string[];
  availableCategories: readonly string[];
  categoryMap: Record<string, string>;
}

export default function InlinePostEditorTrigger({
  sourcePath,
  repoPath,
  postId,
  colophon,
  availableTags,
  availableCategories,
  categoryMap,
}: Props) {
  const [mode, setMode] = useState<InlineEditorMode>('read');
  const [source, setSource] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hostNode, setHostNode] = useState<HTMLElement | null>(null);
  const previewRenderedRef = useRef(false);

  const dirty = source !== null && baseline !== null && source !== baseline;

  useEffect(() => {
    const article = document.querySelector<HTMLElement>('article.prose[data-pagefind-body]');
    const slot = document.getElementById('inline-post-editor-host');
    setHostNode(slot);
    if (!article) return;

    if (mode === 'read') {
      article.hidden = false;
      if (dirty && source && !previewRenderedRef.current) {
        previewRenderedRef.current = true;
      }
    } else {
      article.hidden = true;
      previewRenderedRef.current = false;
    }

    return () => {
      article.hidden = false;
    };
  }, [mode, dirty, source]);

  const enterMode = async (next: InlineEditorMode) => {
    if (next === 'read') {
      setMode('read');
      return;
    }
    if (source === null) {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(sourcePath);
        if (!res.ok) throw new Error(`无法读取原文 (HTTP ${res.status})`);
        const text = await res.text();
        setSource(text);
        setBaseline(text);
        setMode(next);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : '读取文章原文失败');
      } finally {
        setLoading(false);
      }
      return;
    }
    setMode(next);
  };

  const modeLabel = mode === 'read' ? '阅读' : mode === 'live' ? '实时编辑' : '源码';
  const ModeIcon = mode === 'read' ? RiEyeLine : mode === 'live' ? RiEditLine : RiCodeSSlashLine;

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={loading}
            aria-label="切换阅读或实时编辑模式"
            title="Obsidian 模式切换（阅读 / 实时编辑 / 源码）"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium text-xs transition-all duration-200 ${
              mode !== 'read'
                ? 'border-primary/50 bg-primary/15 text-primary'
                : 'border-border/70 bg-card/80 text-foreground/80 hover:border-primary/40 hover:text-primary'
            }`}
          >
            <ModeIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{loading ? '载入中…' : modeLabel}</span>
            {dirty && <span className="size-1.5 rounded-full bg-amber-500" title="有未发布的修改" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem className="cursor-pointer justify-between" onClick={() => void enterMode('read')}>
            <span className="inline-flex items-center gap-2">
              <RiEyeLine className="size-3.5" />
              阅读
            </span>
            {mode === 'read' && <RiCheckLine className="size-3.5 text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer justify-between" onClick={() => void enterMode('live')}>
            <span className="inline-flex items-center gap-2">
              <RiEditLine className="size-3.5" />
              实时编辑
            </span>
            {mode === 'live' && <RiCheckLine className="size-3.5 text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem className="cursor-pointer justify-between" onClick={() => void enterMode('source')}>
            <span className="inline-flex items-center gap-2">
              <RiCodeSSlashLine className="size-3.5" />
              源码
            </span>
            {mode === 'source' && <RiCheckLine className="size-3.5 text-primary" />}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {error && <span className="text-red-500 text-xs">{error}</span>}

      {hostNode &&
        mode === 'read' &&
        dirty &&
        createPortal(
          <div className="my-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-amber-700 text-xs dark:text-amber-300">
            <span>当前文章存在未发布到 GitHub 的本地修改（静态阅读区仍显示原版）。</span>
            <div className="flex items-center gap-3">
              <button type="button" className="cursor-pointer font-semibold underline" onClick={() => void enterMode('live')}>
                继续实时编辑
              </button>
              <button
                type="button"
                className="cursor-pointer opacity-75 hover:opacity-100"
                onClick={() => {
                  if (baseline !== null) setSource(baseline);
                }}
              >
                放弃修改
              </button>
            </div>
          </div>,
          hostNode,
        )}

      {hostNode &&
        mode !== 'read' &&
        source !== null &&
        createPortal(
          <Suspense
            fallback={
              <div className="my-4 rounded-xl border border-border/70 bg-card p-6 text-center text-muted-foreground text-sm">
                正在载入 Obsidian 实时编辑器…
              </div>
            }
          >
            <LazyInlineEditorSurface
              mode={mode}
              source={source}
              draftId={`inline:${postId}`}
              repoPath={repoPath}
              colophon={colophon}
              availableTags={availableTags}
              availableCategories={availableCategories}
              categoryMap={categoryMap}
              dirty={dirty}
              onChangeMode={(next) => void enterMode(next)}
              onChangeSource={setSource}
              onPublished={(updatedSource) => {
                setSource(updatedSource);
                setBaseline(updatedSource);
              }}
            />
          </Suspense>,
          hostNode,
        )}
    </>
  );
}
