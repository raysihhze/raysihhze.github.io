import { createEditorSource, parseEditorDocument } from './document';
import type { EditorDraft } from './storage';

export interface PublishedPostInfo {
  title: string;
  link: string;
  date: string;
  sourcePath: string;
  repoPath: string;
}

export type DraftSyncStatus = 'unpublished' | 'repo-draft' | 'modified' | 'synced';

export interface ReconcileResult {
  kept: EditorDraft[];
  removedIds: string[];
  changed: boolean;
}

export interface DraftBoxItem {
  id: string;
  title: string;
  updated: number;
  status: Exclude<DraftSyncStatus, 'synced'>;
  repoPath?: string;
  importedFrom?: string;
}

export interface PublishedRecordItem {
  title: string;
  link: string;
  date: string;
  repoPath: string;
  sourcePath?: string;
  localDraftId?: string;
  status: 'synced' | 'just-published' | 'modified';
  updated: number;
}

export interface PartitionedDocumentRecords {
  draftBox: DraftBoxItem[];
  publishedList: PublishedRecordItem[];
  syncedLocalIds: string[];
}

function normalizeRepoPath(path: string): string {
  return path.replaceAll('\\', '/').replace(/^\/+/, '').trim();
}

function normalizeStarterSource(source: string): string {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const frontmatterMatch = /^---\n([\s\S]*?\n)---(\n|$)/.exec(normalized);
  if (!frontmatterMatch) return normalized.trim();
  const frontmatter = frontmatterMatch[1].replace(/^date:.*$/m, 'date: __DATE__');
  return `---\n${frontmatter}---${frontmatterMatch[2]}${normalized.slice(frontmatterMatch[0].length)}`.trim();
}

const STARTER_SIGNATURE = normalizeStarterSource(createEditorSource());

/**
 * Detect unmodified default starter templates regardless of their `date:` value or line endings.
 */
export function isUntouchedStarterSource(source: string): boolean {
  return normalizeStarterSource(source) === STARTER_SIGNATURE;
}

/**
 * Resolve a local draft's repository path using explicit metadata, import source path, or matching frontmatter link.
 */
export function resolveDraftRepoPath(
  draft: Pick<EditorDraft, 'source' | 'repoPath' | 'importedFrom'>,
  publishedPosts: readonly PublishedPostInfo[],
): string | undefined {
  if (draft.repoPath?.trim()) return normalizeRepoPath(draft.repoPath);
  if (draft.importedFrom) {
    const matchedBySource = publishedPosts.find((post) => post.sourcePath === draft.importedFrom);
    if (matchedBySource) return normalizeRepoPath(matchedBySource.repoPath);
  }
  const link = parseEditorDocument(draft.source).data.link;
  if (typeof link === 'string' && link.trim()) {
    const normalizedLink = link.trim();
    const matchedByLink = publishedPosts.find((post) => post.link === normalizedLink);
    if (matchedByLink) return normalizeRepoPath(matchedByLink.repoPath);
  }
  return undefined;
}

/**
 * Compute a draft's synchronization status against its last published snapshot.
 */
export function getDraftSyncStatus(
  draft: Pick<EditorDraft, 'source' | 'publishedSource' | 'publishedAsDraft'>,
): DraftSyncStatus {
  if (draft.publishedAsDraft === true) return 'repo-draft';
  if (draft.publishedSource !== undefined) {
    return draft.source === draft.publishedSource ? 'synced' : 'modified';
  }
  return 'unpublished';
}

function compareDraftPriority(a: EditorDraft, b: EditorDraft, activeId?: string): number {
  const aActive = a.id === activeId ? 1 : 0;
  const bActive = b.id === activeId ? 1 : 0;
  if (aActive !== bActive) return bActive - aActive;

  const aStatus = getDraftSyncStatus(a);
  const bStatus = getDraftSyncStatus(b);
  const aPending = aStatus === 'modified' || aStatus === 'repo-draft' ? 1 : 0;
  const bPending = bStatus === 'modified' || bStatus === 'repo-draft' ? 1 : 0;
  if (aPending !== bPending) return bPending - aPending;

  return b.updated - a.updated;
}

/**
 * Prune non-active untouched starter drafts, backfill missing `repoPath` links, and deduplicate by `repoPath`.
 */
export function reconcileDrafts(
  drafts: readonly EditorDraft[],
  publishedPosts: readonly PublishedPostInfo[],
  activeId?: string,
): ReconcileResult {
  const removedIds: string[] = [];
  let changed = false;
  const upgraded: EditorDraft[] = [];

  for (const draft of drafts) {
    if (draft.id !== activeId && isUntouchedStarterSource(draft.source)) {
      removedIds.push(draft.id);
      changed = true;
      continue;
    }
    const resolved = resolveDraftRepoPath(draft, publishedPosts);
    if (resolved && !draft.repoPath) {
      changed = true;
      upgraded.push({ ...draft, repoPath: resolved });
    } else {
      upgraded.push(draft);
    }
  }

  const bestByRepoPath = new Map<string, EditorDraft>();
  for (const draft of upgraded) {
    if (!draft.repoPath) continue;
    const key = normalizeRepoPath(draft.repoPath);
    const existing = bestByRepoPath.get(key);
    if (!existing) {
      bestByRepoPath.set(key, draft);
    } else if (compareDraftPriority(draft, existing, activeId) < 0) {
      removedIds.push(existing.id);
      bestByRepoPath.set(key, draft);
      changed = true;
    } else {
      removedIds.push(draft.id);
      changed = true;
    }
  }

  const keptIds = new Set<string>();
  for (const winner of bestByRepoPath.values()) keptIds.add(winner.id);
  const kept = upgraded.filter((draft) => !draft.repoPath || keptIds.has(draft.id));
  return { kept, removedIds, changed };
}

function parsePublishedDate(value: string): number {
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

/**
 * Split local drafts and build-time published posts into the Writing Room's draft box, published list, and cleanable cache IDs.
 */
export function partitionDocumentRecords(
  drafts: readonly EditorDraft[],
  publishedPosts: readonly PublishedPostInfo[],
  activeId?: string,
): PartitionedDocumentRecords {
  const draftBox: DraftBoxItem[] = [];
  const syncedLocalIds: string[] = [];
  const publishedMap = new Map<string, PublishedRecordItem>();

  for (const post of publishedPosts) {
    const repoPath = normalizeRepoPath(post.repoPath);
    publishedMap.set(repoPath, {
      title: post.title,
      link: post.link,
      date: post.date,
      repoPath,
      sourcePath: post.sourcePath,
      status: 'synced',
      updated: parsePublishedDate(post.date),
    });
  }

  const localByRepoPath = new Map<string, EditorDraft>();
  for (const draft of drafts) {
    const repoPath = resolveDraftRepoPath(draft, publishedPosts);
    const rawStatus = getDraftSyncStatus(draft);
    const status: DraftSyncStatus =
      rawStatus === 'unpublished' && repoPath && publishedMap.has(repoPath) ? 'modified' : rawStatus;

    if (status === 'synced') {
      if (draft.id !== activeId) syncedLocalIds.push(draft.id);
    } else if (!isUntouchedStarterSource(draft.source)) {
      draftBox.push({
        id: draft.id,
        title: draft.title,
        updated: draft.updated,
        status,
        ...(repoPath ? { repoPath } : {}),
        ...(draft.importedFrom ? { importedFrom: draft.importedFrom } : {}),
      });
    }

    if (repoPath) {
      const existing = localByRepoPath.get(repoPath);
      if (!existing || compareDraftPriority(draft, existing, activeId) < 0) {
        localByRepoPath.set(repoPath, draft);
      }
    }
  }

  for (const [repoPath, draft] of localByRepoPath) {
    const rawStatus = getDraftSyncStatus(draft);
    const existing = publishedMap.get(repoPath);
    const status: DraftSyncStatus = rawStatus === 'unpublished' && existing ? 'modified' : rawStatus;

    if (existing) {
      const nextStatus: PublishedRecordItem['status'] = status === 'modified' ? 'modified' : 'synced';
      publishedMap.set(repoPath, {
        ...existing,
        localDraftId: draft.id,
        status: nextStatus,
        updated: status === 'modified' ? Math.max(existing.updated, draft.updated) : existing.updated,
      });
    } else if (draft.publishedSource !== undefined && draft.publishedAsDraft !== true) {
      const data = parseEditorDocument(draft.source).data;
      const link = typeof data.link === 'string' ? data.link.trim() : '';
      const date = typeof data.date === 'string' ? data.date : '';
      const publishedTime = draft.publishedAt ?? draft.updated;
      publishedMap.set(repoPath, {
        title: draft.title,
        link,
        date,
        repoPath,
        localDraftId: draft.id,
        status: status === 'modified' ? 'modified' : 'just-published',
        updated: status === 'modified' ? Math.max(publishedTime, draft.updated) : publishedTime,
      });
    }
  }

  draftBox.sort((a, b) => b.updated - a.updated);
  const publishedList = [...publishedMap.values()].sort((a, b) => b.updated - a.updated);

  return { draftBox, publishedList, syncedLocalIds };
}
