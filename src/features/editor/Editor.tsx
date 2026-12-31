import { useMediaQuery } from '@hooks/useMediaQuery';
import { useRetainedValue } from '@hooks/useRetainedValue';
import { isMotionDisabled } from '@lib/motion-level';
import { type CSSProperties, type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { CiEvolveResult } from '@/features/ci';
import { applyEvolveSelection, type EvolveApplySelection } from './ci-evolve';
import { copyMarkdown } from './clipboard';
import type { EditorColophonGroup } from './colophon';
import ArticleProperties from './components/ArticleProperties';
import CiEvolvePanel from './components/CiEvolvePanel';
import CodeEditor, { type CodeEditorHandle } from './components/CodeEditor';
import EditorIcon from './components/EditorIcon';
import GitHubPublishPanel from './components/GitHubPublishPanel';
import LinkPreviewSettings from './components/LinkPreviewSettings';
import PreviewFrame, { type PreviewFrameHandle } from './components/PreviewFrame';
import SheetHandle from './components/SheetHandle';
import SyntaxPanel from './components/SyntaxPanel';
import ViewSwitch from './components/ViewSwitch';
import {
  createEditorSource,
  documentTitle,
  type ListEdit,
  markdownFilename,
  parseEditorDocument,
  updateEditorList,
  updateEditorProperty,
} from './document';
import {
  getDraftSyncStatus,
  isUntouchedStarterSource,
  type PublishedPostInfo,
  type PublishedRecordItem,
  partitionDocumentRecords,
  reconcileDrafts,
} from './document-records';
import { clearEditorHistory } from './editor-history';
import { type EditorFormat, toolbarFormats } from './formatting';
import { slugifyPostLink } from './github-publish';
import { getStagedImageMap, hydrateStagedImages, stagePastedImage } from './image-store';
import {
  fetchMarkdownSource,
  IMPORT_PARAM,
  importFilename,
  MAX_MARKDOWN_BYTES,
  parseImportSource,
  withoutImportParam,
} from './import-source';
import { readOGEndpoint, saveOGEndpoint } from './link-service';
import type { PreviewSyncTarget } from './preview-sync';
import { cancelSheetMotion, playSheetEnter, playSheetExit } from './sheet-motion';
import { normalizeMixedLineEndings } from './source-edit';
import { activeDraft, type EditorDraft, readAllDrafts, readDraft, removeDraft, writeDraft } from './storage';
import { syntaxEntries } from './syntax';

type Panel = 'drafts' | 'syntax' | 'properties' | 'copy' | 'service' | 'import' | 'publish' | 'evolve' | null;
const SYNC_SCROLL_STORAGE_KEY = 'koharu-editor:sync-scroll:v1';
const PREVIEW_PARTICLES_STORAGE_KEY = 'koharu-editor:preview-particles:v1';
interface Props {
  ogEndpoint?: string;
  colophon?: EditorColophonGroup[];
  availableTags?: string[];
  availableCategories?: string[];
  categoryMap?: Record<string, string>;
  postPathMap?: Record<string, string>;
  publishedPosts?: PublishedPostInfo[];
}

const draftTime = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const publishedDate = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

function formatDraftTime(updated: number) {
  // Stored drafts are untrusted; an out-of-range timestamp makes Intl throw and would unmount the editor.
  return Number.isNaN(new Date(updated).getTime()) ? '时间未知' : draftTime.format(updated);
}

function formatPublishedDate(updated: number) {
  return !updated || Number.isNaN(new Date(updated).getTime()) ? '' : publishedDate.format(updated);
}

function shouldSkipPersist(value: EditorDraft) {
  return isUntouchedStarterSource(value.source) && !value.repoPath && !value.importedFrom && !value.filename;
}

function findMatchingLocalDraft(drafts: readonly EditorDraft[], sourcePath: string, repoPath?: string): EditorDraft | null {
  const matches = drafts.filter((entry) => entry.importedFrom === sourcePath || (repoPath && entry.repoPath === repoPath));
  if (!matches.length) return null;
  return matches.reduce((best, entry) => (entry.updated > best.updated ? entry : best));
}

function createDraft(source = createEditorSource(), filename?: string, importedFrom?: string): EditorDraft {
  return { id: crypto.randomUUID(), title: documentTitle(source), source, updated: Date.now(), filename, importedFrom };
}

export default function Editor({
  ogEndpoint = '/api/editor/og',
  colophon = [],
  availableTags = [],
  availableCategories = [],
  categoryMap = {},
  postPathMap = {},
  publishedPosts = [],
}: Props) {
  const [previewEndpoint, setPreviewEndpoint] = useState(ogEndpoint);
  const [draft, setDraft] = useState<EditorDraft>(() => createDraft());
  const [allDrafts, setAllDrafts] = useState<EditorDraft[]>([]);
  const [initialized, setInitialized] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const shownPanel = useRetainedValue(panel);
  const [panelSession, setPanelSession] = useState(0);
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [editorMode, setEditorMode] = useState<'live' | 'source'>('live');
  const [imageRev, setImageRev] = useState(0);
  const [publishedRepoPaths, setPublishedRepoPaths] = useState<Record<string, string>>({});
  const isDesktop = useMediaQuery('(width > 800px)');
  const [previewMounted, setPreviewMounted] = useState(false);
  const [mode, setMode] = useState<'body' | 'article'>('body');
  const [syncScroll, setSyncScroll] = useState(true);
  const [previewParticles, setPreviewParticles] = useState(true);
  const [focus, setFocus] = useState(false);
  const [isDark, setIsDark] = useState(false);
  const [split, setSplit] = useState(50);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [cms, setCMS] = useState<{ origin: string; postId: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [importOffer, setImportOffer] = useState<{ path: string; draft: EditorDraft } | null>(null);
  const [importFailure, setImportFailure] = useState<{ path: string; message: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const importFromBlog = useRef<(path: string) => Promise<void>>(async () => {});
  const pendingSave = useRef<{ requestId: string; draftId: string; postId: string; source: string } | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const editor = useRef<CodeEditorHandle>(null);
  const previewFrameRef = useRef<PreviewFrameHandle>(null);
  const syncScrollRef = useRef(syncScroll);
  syncScrollRef.current = syncScroll;
  const publishedPostsRef = useRef(publishedPosts);
  publishedPostsRef.current = publishedPosts;
  const postPathMapRef = useRef(postPathMap);
  postPathMapRef.current = postPathMap;
  const importInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const panelTrigger = useRef<HTMLElement | null>(null);
  const resizeStart = useRef<{ x: number; split: number; width: number } | null>(null);
  const copySource = useRef<HTMLTextAreaElement>(null);
  const current = useRef(draft);
  current.current = draft;
  const starterDraft = useRef(draft);
  const skipNextAutosaveRef = useRef<EditorDraft | null>(draft);
  const parsed = useMemo(() => parseEditorDocument(draft.source), [draft.source]);
  const articleTitle = typeof parsed.data.title === 'string' && parsed.data.title.trim() ? parsed.data.title : '未命名文章';
  const effectiveDrafts = useMemo(() => {
    const hasActive = allDrafts.some((entry) => entry.id === draft.id);
    if (hasActive) return allDrafts.map((entry) => (entry.id === draft.id ? draft : entry));
    return shouldSkipPersist(draft) ? allDrafts : [draft, ...allDrafts];
  }, [allDrafts, draft]);
  const docRecords = useMemo(
    () => partitionDocumentRecords(effectiveDrafts, publishedPosts, draft.id),
    [effectiveDrafts, publishedPosts, draft.id],
  );

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setIsDark(root.classList.contains('dark'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    void hydrateStagedImages().then(() => {
      setImageRev((v) => v + 1);
      editor.current?.refreshLivePreview();
    });
  }, []);

  const toggleTheme = (origin: HTMLElement) => {
    const next = !isDark;
    const theme = next ? 'dark' : 'light';
    const root = document.documentElement;
    const apply = () => {
      root.classList.toggle('dark', next);
      root.dataset.theme = theme;
      try {
        localStorage.setItem('theme', theme);
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      setIsDark(next);
    };

    if (isMotionDisabled() || !document.startViewTransition) {
      apply();
      return;
    }

    const rect = origin.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    root.style.setProperty('--theme-x', `${x}px`);
    root.style.setProperty('--theme-y', `${y}px`);
    root.style.setProperty('--theme-r', `${radius}px`);
    root.classList.add('theme-transition');

    const transition = document.startViewTransition(apply);
    transition.finished.finally(() => {
      root.classList.remove('theme-transition');
    });
  };

  const handlePasteImage = async (file: File) => {
    setError('');
    setStatus('正在压缩并处理图片…');
    try {
      const slugHint = (typeof parsed.data.link === 'string' && parsed.data.link.trim()) || slugifyPostLink(articleTitle);
      const staged = await stagePastedImage(file, slugHint);
      editor.current?.insert(`\n${staged.markdown}\n`);
      setImageRev((v) => v + 1);
      requestAnimationFrame(() => editor.current?.refreshLivePreview());
      setStatus('已粘贴图片（本地 WebP 预览就绪，发布时一并提交）');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '图片处理失败，请重试。');
    }
  };

  useEffect(() => {
    if (isDesktop || tab === 'preview') setPreviewMounted(true);
  }, [isDesktop, tab]);

  useEffect(() => {
    let keptDrafts: EditorDraft[] = [];
    try {
      setPreviewEndpoint(readOGEndpoint(localStorage, location.href) ?? ogEndpoint);
      if (localStorage.getItem(SYNC_SCROLL_STORAGE_KEY) === 'false') setSyncScroll(false);
      if (localStorage.getItem(PREVIEW_PARTICLES_STORAGE_KEY) === 'false') setPreviewParticles(false);
      const stored = readAllDrafts(localStorage);
      const previous = activeDraft(localStorage);
      const reconciled = reconcileDrafts(stored, publishedPostsRef.current, previous?.id);
      if (reconciled.changed) {
        for (const id of reconciled.removedIds) {
          removeDraft(localStorage, id);
          try {
            clearEditorHistory(sessionStorage, id);
          } catch {
            // Browser restrictions can block access to optional history storage.
          }
        }
        const previousById = new Map(stored.map((item) => [item.id, item]));
        for (const entry of reconciled.kept) {
          if (entry.id !== previous?.id && previousById.get(entry.id)?.repoPath !== entry.repoPath) {
            writeDraft(localStorage, entry);
          }
        }
        const keptActive = previous ? reconciled.kept.find((entry) => entry.id === previous.id) : undefined;
        if (keptActive) writeDraft(localStorage, keptActive);
      }
      keptDrafts = reconciled.kept;
      setAllDrafts(reconciled.kept);
      const nextActive = previous ? reconciled.kept.find((entry) => entry.id === previous.id) : null;
      if (nextActive) {
        current.current = nextActive;
        skipNextAutosaveRef.current = nextActive;
        setDraft(nextActive);
      }
      // Background-hydrate `publishedSource` for legacy drafts matching live posts so unchanged copies auto-sync out of 草稿箱.
      const legacyToVerify = reconciled.kept
        .filter((entry) => entry.repoPath && entry.publishedSource === undefined && !entry.publishedAsDraft)
        .map((entry) => ({
          id: entry.id,
          post: publishedPostsRef.current.find(
            (post) => post.repoPath.replaceAll('\\', '/').replace(/^\/+/, '') === entry.repoPath,
          ),
        }))
        .filter((item): item is { id: string; post: PublishedPostInfo } => Boolean(item.post));
      if (legacyToVerify.length > 0) {
        void Promise.allSettled(
          legacyToVerify.map(async ({ id, post }) => {
            const liveSource = normalizeMixedLineEndings(await fetchMarkdownSource(post.sourcePath));
            const latest = readDraft(localStorage, id);
            if (!latest || latest.publishedSource !== undefined) return;
            const hydrated: EditorDraft = {
              ...latest,
              publishedSource: liveSource,
              publishedAt: latest.publishedAt ?? (Date.parse(post.date) || latest.updated),
            };
            const activeBefore = activeDraft(localStorage)?.id;
            writeDraft(localStorage, hydrated);
            if (activeBefore && activeBefore !== id) {
              const prevActive = readDraft(localStorage, activeBefore);
              if (prevActive) writeDraft(localStorage, prevActive);
            }
            if (current.current.id === id) {
              const syncedCurrent: EditorDraft = {
                ...current.current,
                publishedSource: liveSource,
                publishedAt: hydrated.publishedAt,
              };
              current.current = syncedCurrent;
              skipNextAutosaveRef.current = syncedCurrent;
              setDraft(syncedCurrent);
            }
            setAllDrafts(readAllDrafts(localStorage));
          }),
        );
      }
    } catch {
      setError('浏览器存储不可用，请及时复制或下载文章。');
    }
    setInitialized(true);
    const requested = new URL(location.href).searchParams.get(IMPORT_PARAM);
    if (requested !== null) {
      history.replaceState(history.state, '', withoutImportParam(location.href));
      const path = parseImportSource(requested, location.origin);
      const existing = path ? findMatchingLocalDraft(keptDrafts, path, postPathMapRef.current[path]) : null;
      if (!path) setError('只能导入本站文章的 Markdown 原文，链接中的地址无效。');
      else if (existing && getDraftSyncStatus(existing) !== 'synced') {
        setImportOffer({ path, draft: existing });
        setPanelSession((value) => value + 1);
        setPanel('import');
      } else if (existing) {
        current.current = existing;
        skipNextAutosaveRef.current = existing;
        setDraft(existing);
        setStatus('已发布 · 已同步');
      } else void importFromBlog.current(path);
    }
    const receive = (event: MessageEvent) => {
      if (!import.meta.env.DEV || event.source !== window.parent || window.parent === window) return;
      if (!URL.canParse(event.origin)) return;
      const origin = new URL(event.origin);
      if (!['localhost', '127.0.0.1'].includes(origin.hostname) || origin.port !== '4322') return;
      if (
        event.data?.type === 'koharu-cms-open' &&
        typeof event.data.source === 'string' &&
        typeof event.data.postId === 'string'
      ) {
        pendingSave.current = null;
        setSaving(false);
        let restored: EditorDraft | null = null;
        try {
          if (typeof event.data.restoreDraftId === 'string')
            restored =
              current.current.id === event.data.restoreDraftId
                ? current.current
                : readDraft(localStorage, event.data.restoreDraftId);
        } catch {
          // A failed restore below preserves the currently visible draft.
        }
        if (typeof event.data.restoreDraftId === 'string' && restored?.filename !== event.data.postId) {
          setCMS(null);
          setError('无法恢复 CMS 草稿，当前原文已保留。请复制或下载后，从文章列表重新打开文件。');
          window.parent.postMessage({ type: 'koharu-cms-detach', postId: event.data.postId }, event.origin);
          return;
        }
        const opened =
          restored && restored.filename === event.data.postId ? restored : createDraft(event.data.source, event.data.postId);
        editor.current?.saveHistory();
        setCMS({ origin: event.origin, postId: event.data.postId });
        current.current = opened;
        setDraft(opened);
        try {
          writeDraft(localStorage, opened);
          setAllDrafts(readAllDrafts(localStorage));
        } catch {
          setError('浏览器草稿保存失败，请及时复制或下载；刷新可能丢失未保存的修改。');
        }
        setStatus(restored === opened ? '已恢复 CMS 编辑草稿' : '已从 CMS 打开文章');
        window.parent.postMessage({ type: 'koharu-cms-opened', postId: event.data.postId, draftId: opened.id }, event.origin);
      }
      if (event.data?.type === 'koharu-cms-result') {
        const pending = pendingSave.current;
        if (
          !pending ||
          event.data.requestId !== pending.requestId ||
          event.data.postId !== pending.postId ||
          current.current.id !== pending.draftId
        )
          return;
        pendingSave.current = null;
        setSaving(false);
        if (typeof event.data.error === 'string' && event.data.error) {
          setError(event.data.error);
          setStatus('当前修改尚未保存到博客');
        } else {
          setStatus(current.current.source === pending.source ? '已保存到博客文件' : '已保存提交时的版本，后续修改仍待保存。');
        }
      }
    };
    window.addEventListener('message', receive);
    // Reloads can change document.referrer to this iframe. Only the non-sensitive ready notice is broadcast;
    // article messages above still require the local CMS origin and the actual parent window.
    if (import.meta.env.DEV && window.parent !== window) window.parent.postMessage({ type: 'koharu-editor-ready' }, '*');
    return () => window.removeEventListener('message', receive);
  }, [ogEndpoint]);

  useEffect(() => {
    if (!initialized) return;
    if (skipNextAutosaveRef.current === draft) {
      skipNextAutosaveRef.current = null;
      return;
    }
    if (shouldSkipPersist(draft)) return;
    const persist = () => {
      try {
        const value = { ...draft, title: documentTitle(draft.source), updated: Date.now() };
        writeDraft(localStorage, value);
        setAllDrafts(readAllDrafts(localStorage));
        const syncStatus = getDraftSyncStatus(value);
        setStatus(
          syncStatus === 'synced'
            ? '已发布 · 已同步'
            : syncStatus === 'modified'
              ? '有未同步修改 · 已保存本地'
              : syncStatus === 'repo-draft'
                ? '仓库草稿 · 已保存本地'
                : '草稿已保存在此浏览器',
        );
      } catch {
        setError('浏览器存储已满或不可用。当前文章仍在编辑器中，请复制或下载。');
      }
    };
    const timer = window.setTimeout(persist, 600);
    const flush = () => {
      if (document.visibilityState === 'hidden') persist();
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', persist);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', flush);
      window.removeEventListener('pagehide', persist);
    };
  }, [initialized, draft]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => {
      document.documentElement.style.setProperty('--editor-height', `${viewport?.height ?? window.innerHeight}px`);
      document.documentElement.style.setProperty('--editor-offset-top', `${viewport?.offsetTop ?? 0}px`);
    };
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    window.addEventListener('resize', resize);
    return () => {
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      window.removeEventListener('resize', resize);
      document.documentElement.style.removeProperty('--editor-height');
      document.documentElement.style.removeProperty('--editor-offset-top');
    };
  }, []);

  useEffect(() => {
    const node = dialog.current;
    if (panel && node && !node.open) {
      cancelSheetMotion(node);
      node.showModal();
      playSheetEnter(node);
    }
    if (panel === 'copy') {
      copySource.current?.focus({ preventScroll: true });
      copySource.current?.select();
    }
  }, [panel]);

  const closePanel = (restoreFocus = true) => {
    const node = dialog.current;
    // Commit property fields before WebKit dismisses the dialog without firing blur.
    if (document.activeElement instanceof HTMLElement && node?.contains(document.activeElement)) document.activeElement.blur();
    setPanel(null);
    // Close first so the page is interactive (and insertable) at once; the sheet animates out as a visual only.
    if (node?.open) {
      node.close();
      void playSheetExit(node);
    }
    if (restoreFocus) requestAnimationFrame(() => panelTrigger.current?.focus({ preventScroll: true }));
  };
  const openPanel = (name: Exclude<Panel, null>, trigger?: HTMLElement) => {
    if (panel === name) {
      closePanel();
      return;
    }
    panelTrigger.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setPanelSession((value) => value + 1);
    setPanel(name);
  };

  const flushDraft = () => {
    if (shouldSkipPersist(current.current)) return true;
    try {
      const value = { ...current.current, title: documentTitle(current.current.source), updated: Date.now() };
      writeDraft(localStorage, value);
      setAllDrafts(readAllDrafts(localStorage));
      return true;
    } catch {
      setError('无法保存当前草稿，请先复制或下载再切换文章。');
      return false;
    }
  };
  const detachCMS = () => {
    if (cms) window.parent.postMessage({ type: 'koharu-cms-detach', postId: cms.postId }, cms.origin);
    pendingSave.current = null;
    setCMS(null);
    setSaving(false);
  };
  const activate = (value: EditorDraft) => {
    if (value.id === current.current.id) {
      closePanel();
      return true;
    }
    if (!flushDraft()) return false;
    editor.current?.saveHistory();
    detachCMS();
    current.current = value;
    skipNextAutosaveRef.current = value;
    setDraft(value);
    setError('');
    closePanel(false);
    return true;
  };
  const activateLatest = useRef(activate);
  activateLatest.current = activate;
  importFromBlog.current = async (path: string) => {
    setImportFailure(null);
    setImporting(true);
    setStatus('正在从博客导入原文…');
    try {
      const rawSource = await fetchMarkdownSource(path);
      const source = normalizeMixedLineEndings(rawSource);
      const matchedPost = publishedPostsRef.current.find((post) => post.sourcePath === path);
      const repoPath = matchedPost?.repoPath ?? postPathMap[path];
      const parsedDate = matchedPost?.date ? Date.parse(matchedPost.date) : NaN;
      const imported: EditorDraft = {
        ...createDraft(source, importFilename(path), path),
        ...(repoPath ? { repoPath } : {}),
        publishedSource: source,
        ...(Number.isNaN(parsedDate) ? {} : { publishedAt: parsedDate }),
      };
      if (current.current === starterDraft.current) {
        // A first visit's blank starter was never edited; replace it rather than leave an empty draft behind.
        try {
          removeDraft(localStorage, starterDraft.current.id);
        } catch {
          // The starter may never have been stored.
        }
        current.current = imported;
        skipNextAutosaveRef.current = imported;
        setDraft(imported);
      } else if (!activateLatest.current(imported)) {
        return;
      }
      skipNextAutosaveRef.current = imported;
      try {
        writeDraft(localStorage, imported);
        setAllDrafts(readAllDrafts(localStorage));
      } catch {
        setError('浏览器存储不可用，修改仅保留在当前页面。');
      }
      setStatus('已发布 · 已同步');
    } catch (failure) {
      setStatus('');
      setImportFailure({ path, message: failure instanceof Error ? failure.message : '原文导入失败，请重试。' });
    } finally {
      setImporting(false);
    }
  };
  const continueImported = (summary: EditorDraft) => {
    const value = readDraft(localStorage, summary.id) ?? summary;
    activate(value);
    setStatus('已打开之前导入的草稿');
  };
  const openPublishedRecord = (record: PublishedRecordItem) => {
    if (record.localDraftId) {
      let local: EditorDraft | null = null;
      try {
        local = record.localDraftId === current.current.id ? current.current : readDraft(localStorage, record.localDraftId);
      } catch {
        local = null;
      }
      if (local) {
        activate(local);
        const localStatus = getDraftSyncStatus(local);
        setStatus(
          localStatus === 'synced' ? '已发布 · 已同步' : localStatus === 'modified' ? '已打开待同步修改' : '已打开本地文档',
        );
        return;
      }
    }
    if (record.sourcePath) {
      closePanel(false);
      void importFromBlog.current(record.sourcePath);
    } else {
      setError('该文章暂未完成构建，请稍后再试。');
    }
  };
  const cleanSyncedCache = () => {
    const ids = docRecords.syncedLocalIds;
    if (!ids.length) return;
    try {
      for (const id of ids) {
        removeDraft(localStorage, id);
        try {
          clearEditorHistory(sessionStorage, id);
        } catch {
          // Browser restrictions can block access to optional history storage.
        }
      }
      setAllDrafts(readAllDrafts(localStorage));
      setStatus(`已清理 ${ids.length} 份已同步缓存`);
    } catch {
      setError('无法清理已同步缓存');
    }
  };
  const insert = (source: string) => {
    closePanel(false);
    setTab('edit');
    requestAnimationFrame(() => {
      if (editor.current?.insert(source)) setError('');
      else setError('请将所有选区放在正文中再插入模板，文章属性请在属性面板中编辑。');
    });
  };
  const format = (action: EditorFormat) => {
    setTab('edit');
    const apply = () => {
      if (editor.current?.format(action)) setError('');
      else setError('当前选区无法安全应用此格式，请重新选择正文文字；文章属性请在属性面板中编辑。');
    };
    if (tab === 'edit') apply();
    else requestAnimationFrame(apply);
  };
  const editSource = (edit: (source: string) => string): boolean => {
    try {
      const valueAfterEdit = { ...current.current, source: edit(current.current.source) };
      current.current = valueAfterEdit;
      setDraft(valueAfterEdit);
      setError('');
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法更新文章属性');
      return false;
    }
  };
  const applyEvolve = (result: CiEvolveResult, selection: EvolveApplySelection): boolean => {
    const applied = editSource((source) => applyEvolveSelection(source, result, selection));
    if (applied) setStatus('Ci · 编辑进化已写入当前草稿（按 Ctrl+Z 可撤回）');
    return applied;
  };
  const setProperty = (key: string, value: unknown) => editSource((source) => updateEditorProperty(source, key, value));
  const setListProperty = (key: string, edit: ListEdit) => editSource((source) => updateEditorList(source, key, edit));

  const changePreviewService = (endpoint: string | null) => {
    let persisted = true;
    try {
      saveOGEndpoint(localStorage, endpoint);
    } catch {
      persisted = false;
    }
    setPreviewEndpoint(endpoint ?? ogEndpoint);
    closePanel();
    setStatus(persisted ? '已切换链接预览服务' : '已切换本次预览服务，浏览器无法保存此设置');
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([draft.source], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = draft.filename?.split('/').pop() || markdownFilename(draft.source);
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('已下载完整 Markdown');
  };
  const copy = async (trigger?: HTMLElement) => {
    setError('');
    if (await copyMarkdown(current.current.source)) setStatus('已复制完整 Markdown');
    else {
      setStatus('请在原文选区中选择复制');
      if (panel !== 'copy') openPanel('copy', trigger);
      else {
        copySource.current?.focus({ preventScroll: true });
        copySource.current?.select();
      }
    }
  };
  const saveCMS = () => {
    if (!cms || pendingSave.current) return;
    const { id: draftId, source } = current.current;
    const requestId = crypto.randomUUID();
    pendingSave.current = { requestId, draftId, postId: cms.postId, source };
    setSaving(true);
    setStatus('正在保存到博客…');
    setError('');
    window.parent.postMessage({ type: 'koharu-cms-save', postId: cms.postId, requestId, source }, cms.origin);
  };
  const loadExample = async () => {
    const { default: source } = await import('./shoka-example.md?raw');
    activate(createDraft(source, 'shoka-features.md'));
  };

  const action = (name: string, label: string, onClick: (event: MouseEvent<HTMLButtonElement>) => void, extra = '') => (
    <button type="button" className={`editor-button ${extra}`} onClick={onClick} title={label} aria-label={label}>
      <EditorIcon name={name} />
      <span>{label}</span>
    </button>
  );
  const existingRepoPath =
    draft.repoPath || publishedRepoPaths[draft.id] || (draft.importedFrom ? postPathMap[draft.importedFrom] : undefined);
  const isUpdateTarget = Boolean(existingRepoPath);
  const activeSyncStatus = getDraftSyncStatus(draft);
  const defaultMetaText = cms
    ? cms.postId
    : activeSyncStatus === 'synced'
      ? '已发布 · 已同步'
      : activeSyncStatus === 'modified'
        ? '有未同步修改 · 自动保存在此浏览器'
        : activeSyncStatus === 'repo-draft'
          ? '仓库草稿 · 自动保存在此浏览器'
          : '草稿自动保存在此浏览器';
  const stagedImages = useMemo(() => {
    void imageRev;
    return getStagedImageMap();
  }, [imageRev]);

  const toggleSyncScroll = () => {
    setSyncScroll((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SYNC_SCROLL_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      return next;
    });
  };

  const togglePreviewParticles = () => {
    setPreviewParticles((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PREVIEW_PARTICLES_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      return next;
    });
  };

  const handleSyncTarget = (target: PreviewSyncTarget) => {
    if (syncScrollRef.current) previewFrameRef.current?.sync(target);
  };

  const iconAction = (name: string, label: string, onClick: (event: MouseEvent<HTMLButtonElement>) => void) => (
    <button type="button" className="editor-icon-button" onClick={onClick} title={label} aria-label={label}>
      <EditorIcon name={name} />
    </button>
  );

  return (
    <div
      className={`editor-workspace ${focus ? 'editor-focus' : ''}`}
      data-tab={tab}
      style={{ '--editor-split': `${split}%` } as CSSProperties}
    >
      <header className="editor-header">
        <a className="editor-brand" href="/" title="返回博客">
          <span>Chifan</span>
          <small>写作室</small>
        </a>
        <div className="editor-document-name">
          <strong title={articleTitle}>{articleTitle}</strong>
          <span className="editor-document-meta" title={cms?.postId}>
            {cms && <span className="editor-cms-badge">CMS</span>}
            <output>{status || defaultMetaText}</output>
          </span>
        </div>
        <div className="editor-header-actions">
          {iconAction(isDark ? 'sun' : 'moon', isDark ? '切换亮色主题' : '切换暗色主题', (event) =>
            toggleTheme(event.currentTarget),
          )}
          {action('copy', '复制', (event) => {
            void copy(event.currentTarget);
          })}
          {action('download', '下载 MD', download)}
          {!cms &&
            action(
              'publish',
              isUpdateTarget ? '更新发布' : '发布',
              (event) => openPanel('publish', event.currentTarget),
              'editor-primary',
            )}
          {cms && (
            <button
              type="button"
              className="editor-button editor-primary"
              aria-label={saving ? '保存中…' : '保存到博客'}
              title="保存到博客"
              onClick={saveCMS}
              disabled={saving}
            >
              <EditorIcon name="save" />
              <span>{saving ? '保存中…' : '保存到博客'}</span>
            </button>
          )}
        </div>
      </header>
      <div className="editor-toolbar">
        <div className="editor-tools">
          <button
            type="button"
            className="editor-button"
            onClick={(event) => openPanel('drafts', event.currentTarget)}
            title="文档"
            aria-label={docRecords.draftBox.length > 0 ? `文档（${docRecords.draftBox.length} 篇草稿）` : '文档'}
          >
            <EditorIcon name="draft" />
            <span>文档</span>
            {docRecords.draftBox.length > 0 && <em className="editor-doc-badge">{docRecords.draftBox.length}</em>}
          </button>
          {iconAction('new', '新建', () => activate(createDraft()))}
          {iconAction('import', '导入', () => importInput.current?.click())}
          <span className="editor-divider" />
          {toolbarFormats.map((id) => {
            const entry = syntaxEntries.find((item) => item.id === id);
            return (
              entry && (
                <button
                  key={id}
                  type="button"
                  className="editor-icon-button"
                  title={entry.label}
                  aria-label={entry.label}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => format(id)}
                >
                  <EditorIcon name={id} />
                </button>
              )
            );
          })}
          <span className="editor-divider" />
          {iconAction('undo', '撤销', () => editor.current?.undo())}
          {iconAction('redo', '重做', () => editor.current?.redo())}
          <span className="editor-divider editor-view-tools" />
          {action('help', '语法手册', (event) => openPanel('syntax', event.currentTarget), 'editor-view-tools')}
        </div>
        <div className="editor-tools editor-view-tools">
          {action('settings', '文章属性', (event) => openPanel('properties', event.currentTarget))}
          <button
            type="button"
            className="editor-button"
            aria-label={focus ? '退出专注' : '专注'}
            aria-pressed={focus}
            onClick={() => setFocus(!focus)}
          >
            <EditorIcon name="focus" />
            <span>{focus ? '退出专注' : '专注'}</span>
          </button>
        </div>
      </div>
      {error && (
        <div className="editor-error" role="alert">
          <p>{error}</p>
          <button type="button" className="editor-icon-button" aria-label="关闭提示" onClick={() => setError('')}>
            <EditorIcon name="close" />
          </button>
        </div>
      )}
      {importFailure && (
        <div className="editor-error" role="alert">
          <p>{importFailure.message}</p>
          <button
            type="button"
            className="editor-button"
            disabled={importing}
            onClick={() => {
              void importFromBlog.current(importFailure.path);
            }}
          >
            {importing ? '导入中…' : '重试'}
          </button>
          <button type="button" className="editor-icon-button" aria-label="关闭提示" onClick={() => setImportFailure(null)}>
            <EditorIcon name="close" />
          </button>
        </div>
      )}
      <div className="editor-panes">
        <section className="editor-source-pane" aria-label="Markdown 编辑区">
          <div className="editor-pane-heading">
            <div className="editor-preview-tools">
              <span>{editorMode === 'live' ? '实时编辑' : 'Markdown 源码'}</span>
              <small className="editor-cursor">
                第 {cursor.line} 行 · 第 {cursor.column} 列
              </small>
            </div>
            <ViewSwitch
              label="编辑模式"
              value={editorMode}
              onChange={setEditorMode}
              options={[
                { value: 'live', label: '实时编辑' },
                { value: 'source', label: '源码' },
              ]}
            />
          </div>
          <CodeEditor
            ref={editor}
            source={draft.source}
            draftId={draft.id}
            livePreview={editorMode === 'live'}
            onSelectionChange={setCursor}
            onSyncTarget={handleSyncTarget}
            onPasteImage={handlePasteImage}
            onChange={(source) => setDraft((previous) => ({ ...previous, source }))}
          />
        </section>
        <div className="editor-resizer">
          <input
            type="range"
            min="28"
            max="72"
            value={split}
            onChange={(event) => setSplit(Number(event.target.value))}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const bounds = event.currentTarget.closest('.editor-panes')?.getBoundingClientRect();
              if (!bounds?.width) return;
              event.preventDefault();
              resizeStart.current = { x: event.clientX, split, width: bounds.width };
              event.currentTarget.focus({ preventScroll: true });
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const start = resizeStart.current;
              if (start) setSplit(Math.max(28, Math.min(72, start.split + ((event.clientX - start.x) / start.width) * 100)));
            }}
            onPointerUp={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
              resizeStart.current = null;
            }}
            onPointerCancel={() => {
              resizeStart.current = null;
            }}
            aria-label="调整源码与预览宽度"
            aria-valuetext={`源码 ${Math.round(split)}%，预览 ${Math.round(100 - split)}%`}
          />
        </div>
        <section className="editor-preview-pane" aria-label="实时预览区">
          <div className="editor-pane-heading">
            <div className="editor-preview-tools">
              <span>实时预览</span>
              <button
                type="button"
                className="editor-icon-button"
                aria-label="链接预览服务"
                title="链接预览服务"
                onClick={(event) => openPanel('service', event.currentTarget)}
              >
                <EditorIcon name="service" />
              </button>
              <button
                type="button"
                className="editor-icon-button"
                aria-label={syncScroll ? '关闭同步跟随' : '开启同步跟随'}
                aria-pressed={syncScroll}
                title={syncScroll ? '同步跟随：开' : '同步跟随：关'}
                onClick={toggleSyncScroll}
              >
                <EditorIcon name="sync" />
              </button>
              <button
                type="button"
                className="editor-icon-button"
                aria-label={previewParticles ? '关闭文字粒子动效' : '开启文字粒子动效'}
                aria-pressed={previewParticles}
                title={previewParticles ? '文字粒子动效已开启（打字聚合 / 删字碎散）' : '文字粒子动效已关闭（点击开启）'}
                onClick={togglePreviewParticles}
              >
                <EditorIcon name="sparkles" />
              </button>
            </div>
            <div className="editor-preview-actions">
              <button
                type="button"
                className="editor-ci-trigger"
                aria-expanded={panel === 'evolve'}
                title="Ci · 编辑进化"
                aria-label="Ci · 编辑进化"
                onClick={(event) => openPanel('evolve', event.currentTarget)}
              >
                <EditorIcon name="sparkles" />
                <span>Ci · 编辑进化</span>
              </button>
              <ViewSwitch
                label="预览范围"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'body', label: '正文' },
                  { value: 'article', label: '完整文章' },
                ]}
              />
            </div>
          </div>
          {previewMounted && (
            <PreviewFrame
              ref={previewFrameRef}
              source={draft.source}
              mode={mode}
              syncEnabled={syncScroll}
              particlesEnabled={previewParticles}
              draftId={draft.id}
              ogEndpoint={previewEndpoint}
              stagedImages={stagedImages}
            />
          )}
        </section>
      </div>
      <footer className="editor-status">
        <span>{draft.source.length.toLocaleString()} 字符</span>
        <a href="/post/hello-chifan-blog/" target="_blank" rel="noreferrer">
          排版示例
          <EditorIcon name="external" />
        </a>
      </footer>
      <nav className="editor-mobile-tabs" aria-label="写作室导航">
        <ViewSwitch
          label="编辑与预览"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'edit', label: '编辑', icon: 'edit' },
            { value: 'preview', label: '预览', icon: 'preview' },
          ]}
        />
        <button type="button" className="editor-tab-button" onClick={(event) => openPanel('syntax', event.currentTarget)}>
          <EditorIcon name="help" />
          <span>语法</span>
        </button>
        <button type="button" className="editor-tab-button" onClick={(event) => openPanel('properties', event.currentTarget)}>
          <EditorIcon name="settings" />
          <span>属性</span>
        </button>
      </nav>
      <input
        ref={importInput}
        type="file"
        accept=".md,.markdown,text/markdown,text/plain"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          if (file) {
            if (file.size > MAX_MARKDOWN_BYTES) setError('请导入小于 5 MB 的 Markdown 文件');
            else {
              try {
                const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
                activate(createDraft(source, file.name));
              } catch {
                setError('文件无法读取，请使用 UTF-8 编码的 Markdown 文件。');
              }
            }
          }
          event.target.value = '';
        }}
      />
      {shownPanel && (
        <dialog
          ref={dialog}
          className="editor-panel-backdrop"
          aria-label={
            shownPanel === 'syntax'
              ? '语法手册'
              : shownPanel === 'drafts'
                ? '文档管理'
                : shownPanel === 'copy'
                  ? '复制 Markdown'
                  : shownPanel === 'service'
                    ? '链接预览服务'
                    : shownPanel === 'import'
                      ? '已有导入的草稿'
                      : shownPanel === 'publish'
                        ? '发布到 GitHub'
                        : shownPanel === 'evolve'
                          ? 'Ci · 编辑进化'
                          : '文章属性'
          }
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              closePanel();
            }
          }}
          onCancel={(event) => {
            event.preventDefault();
            closePanel();
          }}
          onClose={() => setPanel(null)}
          onClick={(event) => {
            if (event.target === event.currentTarget || event.target === event.currentTarget.firstElementChild) closePanel();
          }}
        >
          <div className="editor-panel-scrim" />
          <aside className="editor-panel">
            <SheetHandle onDismiss={() => closePanel()} />
            <div className="editor-panel-body" key={panelSession}>
              {shownPanel === 'syntax' ? (
                <SyntaxPanel
                  onInsert={insert}
                  onClose={() => closePanel()}
                  renderExample={(source) => <PreviewFrame source={source} example ogEndpoint={previewEndpoint} />}
                />
              ) : (
                <>
                  <div className="editor-panel-header">
                    <h2>
                      {shownPanel === 'drafts'
                        ? '文档'
                        : shownPanel === 'copy'
                          ? '复制 Markdown'
                          : shownPanel === 'service'
                            ? '链接预览服务'
                            : shownPanel === 'import'
                              ? '已有导入的草稿'
                              : shownPanel === 'publish'
                                ? '发布到 GitHub'
                                : shownPanel === 'evolve'
                                  ? 'Ci · 编辑进化'
                                  : '文章属性'}
                    </h2>
                    <button type="button" className="editor-icon-button" aria-label="关闭面板" onClick={() => closePanel()}>
                      <EditorIcon name="close" />
                    </button>
                  </div>
                  {shownPanel === 'drafts' ? (
                    <div className="editor-panel-content">
                      <div className="editor-draft-actions">
                        {action('new', '新建文章', () => activate(createDraft()), 'editor-soft')}
                        {action('sample', '载入 Shoka 示例', () => {
                          void loadExample();
                        })}
                        {docRecords.syncedLocalIds.length > 0 && (
                          <button type="button" className="editor-button" onClick={cleanSyncedCache}>
                            <span>清理已同步缓存</span>
                          </button>
                        )}
                      </div>
                      <section className="editor-doc-section" aria-label="草稿箱">
                        <div className="editor-doc-section-head">
                          <h3>草稿箱</h3>
                          <span className="editor-doc-badge">{docRecords.draftBox.length}</span>
                        </div>
                        {docRecords.draftBox.length === 0 ? (
                          <p className="editor-doc-empty">暂无未发布草稿</p>
                        ) : (
                          docRecords.draftBox.map((entry) => (
                            <div key={entry.id} className="editor-draft-row" data-current={entry.id === draft.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  const value =
                                    entry.id === current.current.id ? current.current : readDraft(localStorage, entry.id);
                                  if (value) activate(value);
                                  else setError('草稿不存在或已损坏，请检查本地备份。');
                                }}
                              >
                                <strong>{entry.title}</strong>
                                <small>
                                  {entry.id === draft.id && <span className="editor-doc-pill is-current">正在编辑</span>}
                                  <span
                                    className={`editor-doc-pill ${
                                      entry.status === 'modified'
                                        ? 'is-modified'
                                        : entry.status === 'repo-draft'
                                          ? 'is-repo-draft'
                                          : ''
                                    }`}
                                  >
                                    {entry.status === 'modified'
                                      ? '待同步修改'
                                      : entry.status === 'repo-draft'
                                        ? '仓库草稿'
                                        : '未发布'}
                                  </span>
                                  {formatDraftTime(entry.updated)}
                                </small>
                              </button>
                              <button
                                type="button"
                                className="editor-icon-button editor-danger"
                                title="删除草稿"
                                aria-label={`删除草稿 ${entry.title}`}
                                onClick={() => {
                                  if (!window.confirm(`删除「${entry.title}」的本地草稿？`)) return;
                                  try {
                                    removeDraft(localStorage, entry.id);
                                    try {
                                      clearEditorHistory(sessionStorage, entry.id);
                                    } catch {
                                      // Browser restrictions can block access to optional history storage.
                                    }
                                    setAllDrafts(readAllDrafts(localStorage));
                                    if (entry.id === draft.id) {
                                      detachCMS();
                                      setError('');
                                      const fresh = createDraft();
                                      current.current = fresh;
                                      skipNextAutosaveRef.current = fresh;
                                      setDraft(fresh);
                                    }
                                  } catch {
                                    setError('无法删除草稿');
                                  }
                                }}
                              >
                                <EditorIcon name="delete" />
                              </button>
                            </div>
                          ))
                        )}
                      </section>
                      <section className="editor-doc-section" aria-label="已发布文章">
                        <div className="editor-doc-section-head">
                          <h3>已发布文章</h3>
                          <span className="editor-doc-badge">{docRecords.publishedList.length}</span>
                        </div>
                        {docRecords.publishedList.length === 0 ? (
                          <p className="editor-doc-empty">暂无已发布文章</p>
                        ) : (
                          docRecords.publishedList.map((entry) => {
                            const isCurrent = Boolean(entry.localDraftId && entry.localDraftId === draft.id);
                            return (
                              <div key={entry.repoPath} className="editor-draft-row" data-current={isCurrent}>
                                <button type="button" onClick={() => openPublishedRecord(entry)}>
                                  <strong>{entry.title}</strong>
                                  <small>
                                    {isCurrent ? (
                                      <span className="editor-doc-pill is-current">正在编辑</span>
                                    ) : entry.status === 'just-published' ? (
                                      <span className="editor-doc-pill is-synced">刚发布</span>
                                    ) : entry.status === 'modified' ? (
                                      <span className="editor-doc-pill is-modified">待同步修改</span>
                                    ) : (
                                      <span className="editor-doc-pill is-synced">已同步</span>
                                    )}
                                    {entry.status === 'just-published'
                                      ? formatDraftTime(entry.updated)
                                      : formatPublishedDate(entry.updated)}
                                  </small>
                                </button>
                              </div>
                            );
                          })
                        )}
                      </section>
                    </div>
                  ) : shownPanel === 'copy' ? (
                    <div className="editor-panel-content">
                      <p className="editor-muted">浏览器未允许自动复制。下方已选中完整原文，可长按选区选择「复制」。</p>
                      <textarea
                        ref={copySource}
                        className="editor-copy-source"
                        aria-label="完整 Markdown 原文"
                        value={draft.source}
                        readOnly
                        spellCheck={false}
                      />
                      <div className="editor-copy-actions">
                        {action('copy', '全选原文', () => {
                          copySource.current?.focus({ preventScroll: true });
                          copySource.current?.select();
                        })}
                        {action('copy', '再次复制', () => {
                          void copy();
                        })}
                        {action('download', '下载 MD', download, 'editor-primary')}
                      </div>
                    </div>
                  ) : shownPanel === 'import' && importOffer ? (
                    <div className="editor-panel-content">
                      <p className="editor-muted">
                        这篇文章之前导入过，浏览器里还有那份草稿。重新导入会另存一份博客当前的原文，旧草稿仍保留在「文档」里。
                      </p>
                      <div className="editor-draft-row editor-import-draft" title={importOffer.path}>
                        <strong>{importOffer.draft.title}</strong>
                        <small>上次编辑 {formatDraftTime(importOffer.draft.updated)}</small>
                      </div>
                      <div className="editor-copy-actions">
                        {action('draft', '继续编辑草稿', () => continueImported(importOffer.draft), 'editor-primary')}
                        {action('import', '重新导入', () => {
                          closePanel(false);
                          void importFromBlog.current(importOffer.path);
                        })}
                      </div>
                    </div>
                  ) : shownPanel === 'service' ? (
                    <LinkPreviewSettings
                      endpoint={previewEndpoint}
                      defaultEndpoint={ogEndpoint}
                      onChange={changePreviewService}
                    />
                  ) : shownPanel === 'publish' ? (
                    <GitHubPublishPanel
                      source={draft.source}
                      isUpdate={isUpdateTarget}
                      existingRepoPath={existingRepoPath}
                      categoryMap={categoryMap}
                      onPublished={(result, { publishAsDraft }) => {
                        const now = Date.now();
                        const sha = result.commitSha.slice(0, 7);
                        const nextDraft: EditorDraft = {
                          ...current.current,
                          title: documentTitle(result.updatedSource),
                          source: result.updatedSource,
                          repoPath: result.repoPath,
                          publishedSource: result.updatedSource,
                          publishedAt: now,
                          publishedAsDraft: publishAsDraft,
                          commitSha: result.commitSha,
                          updated: now,
                        };
                        current.current = nextDraft;
                        skipNextAutosaveRef.current = nextDraft;
                        setDraft(nextDraft);
                        setPublishedRepoPaths((prev) => ({ ...prev, [nextDraft.id]: result.repoPath }));
                        try {
                          writeDraft(localStorage, nextDraft);
                          setAllDrafts(readAllDrafts(localStorage));
                        } catch {
                          setError('已推送至 GitHub，但本地浏览器缓存更新失败。');
                        }
                        setImageRev((v) => v + 1);
                        setStatus(publishAsDraft ? `仓库草稿已推送 (${sha})` : `已发布 · 已同步 (${sha})`);
                      }}
                    />
                  ) : shownPanel === 'evolve' ? (
                    <CiEvolvePanel source={draft.source} onApply={applyEvolve} />
                  ) : (
                    <ArticleProperties
                      data={parsed.data}
                      error={parsed.error}
                      colophon={colophon}
                      availableTags={availableTags}
                      availableCategories={availableCategories}
                      onChange={setProperty}
                      onListChange={setListProperty}
                    />
                  )}
                </>
              )}
            </div>
          </aside>
        </dialog>
      )}
    </div>
  );
}
