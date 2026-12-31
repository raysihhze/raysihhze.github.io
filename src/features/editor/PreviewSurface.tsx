import { EmbedHydrator } from '@components/embed/EmbedHydrator';
import { TableOfContents } from '@components/layout/TableOfContents';
import CodeBlockFullscreen from '@components/markdown/CodeBlockFullscreen';
import ContentEnhancer from '@components/markdown/ContentEnhancer';
import DiagramFullscreen from '@components/markdown/DiagramFullscreen';
import ImageLightbox from '@components/markdown/ImageLightbox';
import type { ContentConfig } from '@constants/content-config';
import { useMediaQuery } from '@hooks/useMediaQuery';
import { enhanceImages } from '@lib/image-enhancer';
import { isMotionDisabled } from '@lib/motion-level';
import DOMPurify from 'dompurify';
import { useEffect, useRef, useState } from 'react';
import { createEditorRenderer } from './browser-worker';
import { parseEditorDocument } from './document';
import { rewriteStagedImageUrls } from './image-store';
import { enhanceEditorPreview, type PreviewUiState } from './preview-enhance';
import { classifyPreviewReveal } from './preview-ink-diff';
import { createPreviewParticleEngine, type PreviewParticleEngine } from './preview-particles';
import {
  computePreviewScrollTop,
  isPreviewSyncTarget,
  type PreviewLineAnchor,
  type PreviewScrollMetrics,
  type PreviewSyncTarget,
} from './preview-sync';

interface Props {
  config: ContentConfig;
  author: string;
}
interface Preview {
  html: string;
  data: Record<string, unknown>;
  headings: { depth: number; slug: string; text: string }[];
  mode: 'body' | 'article';
  overscroll: boolean;
  particles: boolean;
  draftId: string;
  version: number;
}

let previewPurifier: ReturnType<typeof DOMPurify> | undefined;

function sanitizePreviewHtml(html: string): string {
  if (!previewPurifier) {
    previewPurifier = DOMPurify(window);
    previewPurifier.addHook('uponSanitizeElement', (node, data) => {
      if (data.tagName === 'input' && !(node instanceof HTMLInputElement && node.type === 'checkbox' && node.disabled))
        node.parentNode?.removeChild(node);
    });
  }
  return previewPurifier.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, mathMl: true },
    FORBID_TAGS: ['style', 'form', 'textarea', 'select'],
    ADD_ATTR: ['target'],
    ADD_TAGS: ['spoiler-span'],
  });
}

function collectLineAnchors(root: HTMLElement): {
  anchors: PreviewLineAnchor[];
  contentTop: number;
  contentBottom: number;
} {
  const scrollY = window.scrollY;
  const rootRect = root.getBoundingClientRect();
  const contentTop = rootRect.top + scrollY;
  const contentBottom = rootRect.bottom + scrollY;
  const anchors: PreviewLineAnchor[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('[data-source-line]')) {
    const line = Number(el.dataset.sourceLine);
    if (!Number.isFinite(line) || line < 1) continue;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0 && rect.width <= 0) continue;
    anchors.push({ line, top: rect.top + scrollY, bottom: rect.bottom + scrollY });
  }
  anchors.sort((a, b) => a.line - b.line || a.top - b.top);
  return { anchors, contentTop, contentBottom };
}

function readScrollMetrics(contentTop: number, contentBottom: number): PreviewScrollMetrics {
  const viewportHeight = window.innerHeight;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - viewportHeight);
  return { contentTop, contentBottom, viewportHeight, maxScroll };
}

function isInsideHiddenPreviewRegion(node: Node, root: HTMLElement): boolean {
  const directParent = node.parentElement;
  if (directParent instanceof HTMLDetailsElement && !directParent.open) return true;
  let current: Element | null = directParent;
  while (current && current !== root) {
    if (current.matches('script, style, svg, math, .katex, [hidden], .tab-panel:not(.active)')) {
      return true;
    }
    const parent = current.parentElement;
    if (parent instanceof HTMLDetailsElement && !parent.open && current.tagName !== 'SUMMARY') {
      return true;
    }
    current = parent;
  }
  return false;
}

function collectVisibleTextNodes(root: HTMLElement): Text[] {
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || isInsideHiddenPreviewRegion(node, root)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
  }
  return nodes;
}

function wrapInsertedRange(nodes: Text[], from: number, to: number, className: string): HTMLSpanElement[] {
  const spans: HTMLSpanElement[] = [];
  let offset = 0;
  for (const node of nodes) {
    const length = node.nodeValue?.length ?? 0;
    const nodeStart = offset;
    const nodeEnd = offset + length;
    offset = nodeEnd;
    if (nodeEnd <= from || nodeStart >= to) continue;
    const localStart = Math.max(0, from - nodeStart);
    const localEnd = Math.min(length, to - nodeStart);
    if (localStart >= localEnd) continue;
    if (localEnd < length) node.splitText(localEnd);
    const target = localStart > 0 ? node.splitText(localStart) : node;
    const span = document.createElement('span');
    span.className = className;
    span.dataset.inkReveal = 'true';
    target.parentNode?.insertBefore(span, target);
    span.appendChild(target);
    spans.push(span);
  }
  return spans;
}

function unwrapRevealSpans(spans: HTMLSpanElement[]): void {
  const parents = new Set<Node>();
  for (const span of spans) {
    if (!span.isConnected || !span.parentNode) continue;
    const parent = span.parentNode;
    while (span.firstChild) {
      parent.insertBefore(span.firstChild, span);
    }
    parent.removeChild(span);
    parents.add(parent);
  }
  for (const parent of parents) {
    parent.normalize();
  }
}

export default function PreviewSurface({ config, author }: Props) {
  const [preview, setPreview] = useState<Preview>({
    html: '',
    data: {},
    headings: [],
    mode: 'body',
    overscroll: false,
    particles: false,
    draftId: '',
    version: 0,
  });
  const [error, setError] = useState('');
  const widePreview = useMediaQuery('(min-width: 960px)');
  const container = useRef<HTMLDivElement>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement>(null);
  const particleEngineRef = useRef<PreviewParticleEngine | null>(null);
  const prevBaselineRef = useRef<{ draftId: string; mode: 'body' | 'article'; text: string }>({
    draftId: '',
    mode: 'body',
    text: '',
  });
  const latestMetaRef = useRef<{ draftId: string; mode: 'body' | 'article'; particles: boolean }>({
    draftId: '',
    mode: 'body',
    particles: false,
  });
  latestMetaRef.current = {
    draftId: preview.draftId,
    mode: preview.mode,
    particles: preview.particles,
  };
  const requested = useRef(0);
  const position = useRef(0);
  const pendingSync = useRef<PreviewSyncTarget | null>(null);
  const settleUntil = useRef(0);
  const uiState = useRef<PreviewUiState>({ tabs: new Map(), collapses: new Map() });
  const endpoint = useRef('/api/editor/og');

  useEffect(() => {
    const canvas = particleCanvasRef.current;
    if (!canvas) return;
    const engine = createPreviewParticleEngine(canvas);
    particleEngineRef.current = engine;
    return () => {
      engine.destroy();
      particleEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!preview.particles) particleEngineRef.current?.clear();
  }, [preview.particles]);

  useEffect(() => {
    const clearPendingSync = () => {
      pendingSync.current = null;
      settleUntil.current = 0;
    };
    window.addEventListener('wheel', clearPendingSync, { passive: true });
    window.addEventListener('touchstart', clearPendingSync, { passive: true });
    window.addEventListener('pointerdown', clearPendingSync, { passive: true });
    return () => {
      window.removeEventListener('wheel', clearPendingSync);
      window.removeEventListener('touchstart', clearPendingSync);
      window.removeEventListener('pointerdown', clearPendingSync);
    };
  }, []);

  useEffect(() => {
    const renderer = createEditorRenderer();
    const receive = async (event: MessageEvent) => {
      if (event.source !== window.parent || event.origin !== window.location.origin) return;
      if (event.data?.type === 'koharu-preview-scroll') {
        if (!isPreviewSyncTarget(event.data.target)) return;
        const target = event.data.target;
        pendingSync.current = target;
        const node = container.current;
        if (!node) return;
        const { anchors, contentTop, contentBottom } = collectLineAnchors(node);
        const nextTop = computePreviewScrollTop(target, anchors, readScrollMetrics(contentTop, contentBottom));
        const delta = Math.abs(nextTop - window.scrollY);
        if (target.kind === 'scroll') {
          if (delta > 4) window.scrollTo({ top: nextTop, behavior: 'instant' });
        } else if (delta > 4) {
          window.scrollTo({ top: nextTop, behavior: isMotionDisabled() ? 'instant' : 'smooth' });
        }
        position.current = nextTop;
        return;
      }
      if (event.data?.type !== 'koharu-preview-source' || typeof event.data.source !== 'string') return;
      const version = ++requested.current;
      const message = event.data;
      pendingSync.current = isPreviewSyncTarget(message.syncTarget) ? message.syncTarget : null;
      document.documentElement.classList.toggle('dark', message.dark === true);
      document.documentElement.dataset.theme = message.dark ? 'dark' : 'light';
      endpoint.current = typeof message.ogEndpoint === 'string' ? message.ogEndpoint : '/api/editor/og';
      const parsed = parseEditorDocument(message.source);
      try {
        const result = await renderer.render(parsed.body, {
          ogEndpoint: endpoint.current,
          contentConfig: config,
          math: parsed.data.math !== false,
          password: config.enableEncryptedBlock && typeof parsed.data.password === 'string' ? parsed.data.password : undefined,
        });
        let html = result.html;
        if (version !== requested.current) return;
        position.current = window.scrollY;
        html = sanitizePreviewHtml(html);
        if (message.stagedImages && typeof message.stagedImages === 'object') {
          html = rewriteStagedImageUrls(html, message.stagedImages as Record<string, string>);
        }
        setPreview({
          html,
          data: parsed.data,
          headings: result.headings,
          mode: message.mode === 'article' ? 'article' : 'body',
          overscroll: message.overscroll === true,
          particles: message.particles === true,
          draftId: typeof message.draftId === 'string' ? message.draftId : '',
          version,
        });
        setError(parsed.error ?? '');
      } catch (failure) {
        if (version !== requested.current) return;
        setError(failure instanceof Error ? failure.message : '预览暂时无法更新，原文已保留');
      }
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({ type: 'koharu-preview-ready' }, window.location.origin);
    return () => {
      requested.current += 1;
      renderer.destroy();
      window.removeEventListener('message', receive);
    };
  }, [config]);

  useEffect(() => {
    window.parent.postMessage({ type: 'koharu-preview-result', error }, window.location.origin);
  }, [error]);

  useEffect(() => {
    if (!preview.version) return;
    const node = container.current;
    if (!node) return;
    node.dataset.editorOgEndpoint = endpoint.current;
    const cleanup = enhanceEditorPreview(node, uiState.current);
    const cleanupImages = enhanceImages(node);
    let unwrapTimer: number | undefined;
    let activeSpans: HTMLSpanElement[] = [];
    const rafId = requestAnimationFrame(() => {
      window.scrollTo({ top: position.current, behavior: 'instant' });
      const sync = pendingSync.current;
      let targetScrollTop = position.current;
      if (sync) {
        const { anchors, contentTop, contentBottom } = collectLineAnchors(node);
        const nextTop = computePreviewScrollTop(sync, anchors, readScrollMetrics(contentTop, contentBottom));
        const delta = Math.abs(nextTop - window.scrollY);
        if (delta > 1) {
          window.scrollTo({ top: nextTop, behavior: delta > 10 && !isMotionDisabled() ? 'smooth' : 'instant' });
        }
        position.current = nextTop;
        targetScrollTop = nextTop;
        settleUntil.current = performance.now() + 650;
      }

      const nodes = collectVisibleTextNodes(node);
      const currText = nodes.map((textNode) => textNode.nodeValue ?? '').join('');
      const { draftId, mode, particles } = latestMetaRef.current;
      const prev = prevBaselineRef.current;
      prevBaselineRef.current = { draftId, mode, text: currText };

      if (!particles || isMotionDisabled() || prev.draftId !== draftId || prev.mode !== mode) {
        if (!particles || isMotionDisabled()) particleEngineRef.current?.clear();
        return;
      }

      const diff = classifyPreviewReveal(prev.text, currText);
      if (diff.mode === 'none' || !diff.range) return;

      const className = diff.mode === 'particles' ? 'preview-ink-particle-text' : 'preview-ink-soft-fade';
      const spans = wrapInsertedRange(nodes, diff.range.from, diff.range.to, className);
      if (spans.length === 0) return;

      activeSpans = spans;
      if (diff.mode === 'particles') {
        const dark = document.documentElement.classList.contains('dark');
        for (const span of spans) {
          const spawned = particleEngineRef.current?.spawnForElement(span, dark, targetScrollTop) ?? false;
          if (!spawned) {
            span.classList.remove('preview-ink-particle-text');
            span.classList.add('preview-ink-soft-fade');
          }
        }
      }

      unwrapTimer = window.setTimeout(
        () => {
          unwrapRevealSpans(spans);
          activeSpans = [];
        },
        diff.mode === 'particles' ? 420 : 300,
      );
    });
    const resize = new ResizeObserver(() => {
      if (pendingSync.current?.atBottom && performance.now() < settleUntil.current) {
        const { anchors, contentTop, contentBottom } = collectLineAnchors(node);
        const nextTop = computePreviewScrollTop(pendingSync.current, anchors, readScrollMetrics(contentTop, contentBottom));
        window.scrollTo({ top: nextTop, behavior: 'instant' });
        position.current = nextTop;
      }
      window.parent.postMessage(
        { type: 'koharu-preview-result', height: document.documentElement.scrollHeight, error },
        window.location.origin,
      );
    });
    resize.observe(document.body);
    window.parent.postMessage({ type: 'koharu-preview-result', error }, window.location.origin);
    return () => {
      cancelAnimationFrame(rafId);
      if (unwrapTimer !== undefined) window.clearTimeout(unwrapTimer);
      if (activeSpans.length > 0) unwrapRevealSpans(activeSpans);
      cleanup();
      cleanupImages();
      resize.disconnect();
    };
  }, [preview.version, error]);

  const { data } = preview;
  const title = typeof data.title === 'string' ? data.title : '未命名文章';
  const tags = Array.isArray(data.tags) ? data.tags.filter((value): value is string => typeof value === 'string') : [];
  const categories = Array.isArray(data.categories)
    ? data.categories.flat().filter((value): value is string => typeof value === 'string')
    : [];

  return (
    <>
      <div
        className={`${preview.mode === 'article' ? 'editor-article' : 'editor-body-preview'}${preview.overscroll ? 'editor-preview-overscroll' : ''}`}
      >
        {preview.mode === 'article' && (
          <header className="editor-article-cover">
            <img src="/img/site_header_800.webp" alt="博客横幅" />
            <div>
              <h1>{title}</h1>
              <p>
                {typeof data.date === 'string' ? data.date : ''} · {author}
              </p>
            </div>
          </header>
        )}
        <main className="editor-article-grid">
          {preview.mode === 'article' && preview.headings.length > 0 && (
            <aside className="editor-article-toc shadow-box" aria-label="文章目录">
              {widePreview ? (
                <>
                  <strong>文章目录</strong>
                  <TableOfContents
                    key={`toc-${preview.version}`}
                    defaultExpanded
                    enableNumbering={data.tocNumbering !== false}
                  />
                </>
              ) : (
                <details className="editor-article-toc-disclosure">
                  <summary>文章目录</summary>
                  <TableOfContents
                    key={`toc-${preview.version}`}
                    defaultExpanded
                    enableNumbering={data.tocNumbering !== false}
                  />
                </details>
              )}
            </aside>
          )}
          <article className="editor-article-content bg-gradient-start shadow-box" key={preview.version}>
            {preview.mode === 'article' && (
              <div className="editor-article-meta">
                <p>{categories.join(' / ')}</p>
                <div>
                  {tags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                </div>
                {typeof data.description === 'string' && <div className="editor-article-summary">{data.description}</div>}
              </div>
            )}
            <div className="prose dark:prose-invert">
              {/* biome-ignore lint/security/noDangerouslySetInnerHtml: Markdown is sanitized with DOMPurify before this DOM boundary. */}
              <div ref={container} className="custom-content" dangerouslySetInnerHTML={{ __html: preview.html }} />
            </div>
          </article>
        </main>
      </div>
      <ContentEnhancer
        key={`content-${preview.version}`}
        containerRef={container}
        enableQuiz={config.enableQuiz}
        enableEncryptedBlock={config.enableEncryptedBlock}
        enableCopy={config.enableCodeCopy}
        enableFullscreen={config.enableCodeFullscreen}
        sanitizeDecryptedHtml={sanitizePreviewHtml}
      />
      {config.enableTweetEmbed && <EmbedHydrator key={`tweets-${preview.version}`} containerRef={container} />}
      <CodeBlockFullscreen />
      <DiagramFullscreen />
      <ImageLightbox />
      <canvas ref={particleCanvasRef} className="preview-particle-canvas" />
    </>
  );
}
