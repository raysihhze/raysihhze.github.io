/**
 * Pure publish preparation & GitHub Git Data API atomic multi-file commit client.
 * Commits the markdown post and all newly pasted images in a single commit (1 Actions build).
 */

import { parseEditorDocument, updateEditorProperty } from './document';
import { normalizeMixedLineEndings } from './source-edit';

export interface GitHubPublishConfig {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}

export interface AtomicCommitFile {
  path: string;
  content: string;
  encoding: 'utf-8' | 'base64';
}

export interface AtomicPublishResult {
  commitSha: string;
  commitUrl: string;
  actionsUrl: string;
  repoPath: string;
  updatedSource: string;
}

export const GITHUB_CONFIG_STORAGE_KEY = 'chifan:github-publish:v1';

export const DEFAULT_GITHUB_CONFIG: GitHubPublishConfig = {
  owner: 'raysihhze',
  repo: 'raysihhze.github.io',
  branch: 'main',
  token: '',
};

export function readGitHubConfig(storage: Pick<Storage, 'getItem'>): GitHubPublishConfig {
  try {
    const raw = storage.getItem(GITHUB_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GITHUB_CONFIG };
    const parsed = JSON.parse(raw) as Partial<GitHubPublishConfig>;
    return {
      owner: typeof parsed.owner === 'string' && parsed.owner.trim() ? parsed.owner.trim() : DEFAULT_GITHUB_CONFIG.owner,
      repo: typeof parsed.repo === 'string' && parsed.repo.trim() ? parsed.repo.trim() : DEFAULT_GITHUB_CONFIG.repo,
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : DEFAULT_GITHUB_CONFIG.branch,
      token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
    };
  } catch {
    return { ...DEFAULT_GITHUB_CONFIG };
  }
}

export function saveGitHubConfig(storage: Pick<Storage, 'setItem'>, config: GitHubPublishConfig): void {
  storage.setItem(
    GITHUB_CONFIG_STORAGE_KEY,
    JSON.stringify({
      owner: config.owner.trim() || DEFAULT_GITHUB_CONFIG.owner,
      repo: config.repo.trim() || DEFAULT_GITHUB_CONFIG.repo,
      branch: config.branch.trim() || DEFAULT_GITHUB_CONFIG.branch,
      token: config.token.trim(),
    }),
  );
}

export function clearGitHubToken(storage: Pick<Storage, 'getItem' | 'setItem'>): GitHubPublishConfig {
  const next = { ...readGitHubConfig(storage), token: '' };
  saveGitHubConfig(storage, next);
  return next;
}

/** Format `YYYY-MM-DD HH:mm:ss` in Asia/Shanghai (or provided IANA timezone). */
export function formatBlogTimestamp(date = new Date(), timeZone = 'Asia/Shanghai'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = pick('hour') === '24' ? '00' : pick('hour');
  return `${pick('year')}-${pick('month')}-${pick('day')} ${hour}:${pick('minute')}:${pick('second')}`;
}

export function slugifyPostLink(title: string, now = new Date()): string {
  const ascii = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (ascii.length >= 3) return ascii;
  const stamp = formatBlogTimestamp(now)
    .replace(/[^0-9]/g, '')
    .slice(0, 12);
  return `post-${stamp}`;
}

export interface PreparePublishOptions {
  isUpdate: boolean;
  existingRepoPath?: string;
  categoryMap?: Record<string, string>;
  publishAsDraft?: boolean;
  now?: Date;
}

export function preparePostForPublish(
  source: string,
  options: PreparePublishOptions,
): { source: string; repoPath: string; link: string; title: string; commitMessage: string } {
  const now = options.now ?? new Date();
  const timestamp = formatBlogTimestamp(now);
  let next = normalizeMixedLineEndings(source);
  const parsed = parseEditorDocument(next);
  const title = typeof parsed.data.title === 'string' && parsed.data.title.trim() ? parsed.data.title.trim() : '未命名文章';

  if (typeof parsed.data.title !== 'string' || !parsed.data.title.trim()) {
    next = updateEditorProperty(next, 'title', title);
  }
  if (typeof parsed.data.date !== 'string' || !parsed.data.date.trim()) {
    next = updateEditorProperty(next, 'date', timestamp);
  }

  const existingLink = typeof parsed.data.link === 'string' ? parsed.data.link.trim() : '';
  const link = existingLink || slugifyPostLink(title, now);
  if (!existingLink) {
    next = updateEditorProperty(next, 'link', link);
  }

  if (options.isUpdate) {
    next = updateEditorProperty(next, 'updated', timestamp);
  }

  if (options.publishAsDraft) {
    next = updateEditorProperty(next, 'draft', true);
  } else if (parsed.data.draft === true) {
    next = updateEditorProperty(next, 'draft', undefined);
  }

  let repoPath = options.existingRepoPath?.replaceAll('\\', '/').replace(/^\/+/, '');
  if (!repoPath) {
    const rawCats = Array.isArray(parsed.data.categories) ? parsed.data.categories.flat() : [];
    const primaryCat = typeof rawCats[0] === 'string' ? rawCats[0].trim() : '';
    const mappedDir = (primaryCat && options.categoryMap?.[primaryCat]) || 'note';
    const safeDir = mappedDir.replace(/[^a-z0-9/_-]/gi, '').replace(/^\/+|\/+$/g, '') || 'note';
    repoPath = `src/content/blog/${safeDir}/${link}.md`;
  }

  const commitMessage = options.isUpdate ? `docs(post): update ${title}` : `feat(post): publish ${title}`;
  return { source: next, repoPath, link, title, commitMessage };
}

async function githubRequest<T>(config: GitHubPublishConfig, endpoint: string, init: RequestInit = {}): Promise<T> {
  if (!config.token) throw new Error('尚未配置 GitHub Token，请先点击「连接 GitHub」完成配置。');
  const url = `https://api.github.com/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}${endpoint}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const json = (await response.json()) as { message?: string };
      if (json.message) detail = `${json.message} (HTTP ${response.status})`;
    } catch {
      // ignore non-JSON body
    }
    if (response.status === 401) throw new Error('GitHub Token 无效或已过期，请重新生成 Fine-grained Token。');
    if (response.status === 403 || response.status === 404) {
      throw new Error(`无法访问 ${config.owner}/${config.repo}（${detail}），请确认仓库存在且 Token 拥有 Contents 读写权限。`);
    }
    throw new Error(`GitHub API 请求失败：${detail}`);
  }
  return (await response.json()) as T;
}

export async function testGitHubConnection(
  config: GitHubPublishConfig,
): Promise<{ fullName: string; defaultBranch: string; canPush: boolean }> {
  const repo = await githubRequest<{ full_name: string; default_branch: string; permissions?: { push?: boolean } }>(config, '');
  return {
    fullName: repo.full_name,
    defaultBranch: repo.default_branch,
    canPush: repo.permissions?.push !== false,
  };
}

/**
 * Push multiple files (the article markdown + all newly pasted images) in ONE atomic Git commit.
 */
export async function publishAtomicCommit(
  config: GitHubPublishConfig,
  files: readonly AtomicCommitFile[],
  message: string,
  primaryRepoPath: string,
  updatedSource: string,
): Promise<AtomicPublishResult> {
  if (!files.length) throw new Error('没有需要提交的文件。');

  const ref = await githubRequest<{ object: { sha: string } }>(config, `/git/ref/heads/${encodeURIComponent(config.branch)}`);
  const headSha = ref.object.sha;

  const parentCommit = await githubRequest<{ tree: { sha: string } }>(config, `/git/commits/${headSha}`);
  const baseTreeSha = parentCommit.tree.sha;

  const blobs = await Promise.all(
    files.map(async (file) => {
      const created = await githubRequest<{ sha: string }>(config, '/git/blobs', {
        method: 'POST',
        body: JSON.stringify({ content: file.content, encoding: file.encoding }),
      });
      return {
        path: file.path.replace(/^\/+/, ''),
        mode: '100644' as const,
        type: 'blob' as const,
        sha: created.sha,
      };
    }),
  );

  const tree = await githubRequest<{ sha: string }>(config, '/git/trees', {
    method: 'POST',
    body: JSON.stringify({ base_tree: baseTreeSha, tree: blobs }),
  });

  const commit = await githubRequest<{ sha: string; html_url?: string }>(config, '/git/commits', {
    method: 'POST',
    body: JSON.stringify({
      message,
      tree: tree.sha,
      parents: [headSha],
    }),
  });

  await githubRequest(config, `/git/refs/heads/${encodeURIComponent(config.branch)}`, {
    method: 'PATCH',
    body: JSON.stringify({ sha: commit.sha, force: false }),
  });

  const repoWeb = `https://github.com/${config.owner}/${config.repo}`;
  return {
    commitSha: commit.sha,
    commitUrl: commit.html_url ?? `${repoWeb}/commit/${commit.sha}`,
    actionsUrl: `${repoWeb}/actions`,
    repoPath: primaryRepoPath,
    updatedSource,
  };
}
