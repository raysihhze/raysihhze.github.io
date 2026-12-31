/**
 * Pure, dependency-injectable client for identity discrimination and the local Ci bridge.
 *
 * Security invariant: visitors (missing PAT or PAT without `permissions.push === true`
 * on the canonical blog repository) NEVER trigger any request to `127.0.0.1:47321`.
 */

import type { CiManifest } from '../../lib/ci/manifest';
import { readGitHubConfig } from '../editor/github-publish';
import {
  CI_BRIDGE_BASE_URL,
  CI_DEFAULT_REPO,
  CI_HEALTH_TIMEOUT_MS,
  CI_MANIFEST_PATH,
  CI_OWNER_CHECK_STORAGE_KEY,
  CI_OWNER_CHECK_TTL_MS,
  type CiBlogAction,
  type CiBridgeHealth,
  type CiCancelPlanResult,
  type CiClientOptions,
  type CiConfirmPlanResult,
  type CiInvokeOptions,
  type CiInvokeResponseMap,
  type CiOwnerCacheEntry,
  type CiOwnerCheckResult,
  type CiStatusResult,
  type CiStorageLike,
} from './types';

export type CiBridgeErrorCode = 'auth_rejected' | 'bridge_error' | 'network_error' | 'timeout';

export class CiBridgeError extends Error {
  readonly status: number;
  readonly code: CiBridgeErrorCode;

  constructor(message: string, status: number, code: CiBridgeErrorCode) {
    super(message);
    this.name = 'CiBridgeError';
    this.status = status;
    this.code = code;
  }
}

function defaultFetch(): typeof fetch {
  return globalThis.fetch.bind(globalThis);
}

function defaultLocalStorage(): Pick<Storage, 'getItem'> | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function defaultSessionStorage(): CiStorageLike | null {
  try {
    return typeof globalThis.sessionStorage !== 'undefined' ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

function fallbackHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  return `fnv:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function hashPatToken(token: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof TextEncoder !== 'undefined') {
    const bytes = new TextEncoder().encode(token);
    const digest = await subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(digest);
    let hex = '';
    for (const byte of view) hex += byte.toString(16).padStart(2, '0');
    return `sha256:${hex}`;
  }
  return fallbackHash(token);
}

function readStoredToken(options: CiClientOptions): string {
  const storage = options.localStorage ?? defaultLocalStorage();
  if (!storage) return '';
  return readGitHubConfig(storage).token.trim();
}

function readOwnerCache(storage: CiStorageLike | null): CiOwnerCacheEntry | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(CI_OWNER_CHECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CiOwnerCacheEntry>;
    if (
      typeof parsed.tokenHash === 'string' &&
      typeof parsed.isOwner === 'boolean' &&
      typeof parsed.checkedAt === 'number' &&
      Number.isFinite(parsed.checkedAt)
    ) {
      return { tokenHash: parsed.tokenHash, isOwner: parsed.isOwner, checkedAt: parsed.checkedAt };
    }
    return null;
  } catch {
    return null;
  }
}

function writeOwnerCache(storage: CiStorageLike | null, entry: CiOwnerCacheEntry): void {
  if (!storage) return;
  try {
    storage.setItem(CI_OWNER_CHECK_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function clearOwnerCheckCache(storage?: CiStorageLike | null): void {
  const target = storage === undefined ? defaultSessionStorage() : storage;
  if (!target) return;
  try {
    target.removeItem(CI_OWNER_CHECK_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

function isCacheFresh(entry: CiOwnerCacheEntry, tokenHash: string, nowMs: number): boolean {
  const age = nowMs - entry.checkedAt;
  return entry.tokenHash === tokenHash && age >= 0 && age < CI_OWNER_CHECK_TTL_MS;
}

/**
 * Step A: Verify owner identity strictly against the public GitHub repository API.
 * Caches by token hash in `sessionStorage` for 10 minutes.
 */
export async function verifyOwnerAccess(options: CiClientOptions = {}): Promise<CiOwnerCheckResult> {
  const token = readStoredToken(options);
  if (!token) {
    clearOwnerCheckCache(options.sessionStorage);
    return { isOwner: false, reason: 'no_token', fromCache: false };
  }

  const nowMs = (options.now ?? Date.now)();
  const session = options.sessionStorage ?? defaultSessionStorage();
  const tokenHash = await (options.hashToken ?? hashPatToken)(token);
  const cached = readOwnerCache(session);

  if (cached && isCacheFresh(cached, tokenHash, nowMs)) {
    return {
      isOwner: cached.isOwner,
      reason: cached.isOwner ? undefined : 'not_owner',
      fromCache: true,
    };
  }

  const fetchImpl = options.fetchImpl ?? defaultFetch();
  const repo = options.repo ?? CI_DEFAULT_REPO;

  try {
    const response = await fetchImpl(`https://api.github.com/repos/${repo}`, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
      },
    });

    if (response.status === 200) {
      const json = (await response.json()) as { permissions?: { push?: boolean } };
      const isOwner = json.permissions?.push === true;
      writeOwnerCache(session, { tokenHash, isOwner, checkedAt: nowMs });
      return { isOwner, reason: isOwner ? undefined : 'not_owner', fromCache: false };
    }

    if (response.status === 401 || response.status === 403 || response.status === 404) {
      writeOwnerCache(session, { tokenHash, isOwner: false, checkedAt: nowMs });
      return { isOwner: false, reason: 'not_owner', fromCache: false };
    }

    return { isOwner: false, reason: 'not_owner', fromCache: false };
  } catch {
    return { isOwner: false, reason: 'not_owner', fromCache: false };
  }
}

function normalizeBaseUrl(baseUrl?: string): string {
  return (baseUrl ?? CI_BRIDGE_BASE_URL).replace(/\/+$/, '');
}

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as { error?: string; message?: string };
    const text = payload.error?.trim() || payload.message?.trim();
    if (text) return text;
  } catch {
    // Non-JSON error body.
  }
  return `请求失败 (HTTP ${response.status})`;
}

/**
 * Step B: Probe the local Ci bridge health endpoint (caller must verify owner first).
 */
export async function probeCiBridge(token: string, options: CiClientOptions = {}): Promise<CiStatusResult> {
  const fetchImpl = options.fetchImpl ?? defaultFetch();
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const timeoutMs = options.healthTimeoutMs ?? CI_HEALTH_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(`${baseUrl}/bridge/v1/health`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });

    if (response.status === 401 || response.status === 403) {
      clearOwnerCheckCache(options.sessionStorage);
      return { state: 'visitor', reason: 'auth_rejected' };
    }

    if (!response.ok) {
      return { state: 'offline', reason: 'bridge_unreachable' };
    }

    const data = (await response.json()) as Partial<CiBridgeHealth>;
    if (data.ok !== true || !Array.isArray(data.active_cips)) {
      return { state: 'offline', reason: 'bridge_unreachable' };
    }

    const health: CiBridgeHealth = {
      ok: true,
      version: typeof data.version === 'string' ? data.version : '',
      addr: typeof data.addr === 'string' ? data.addr : '',
      active_cips: data.active_cips.filter((item): item is string => typeof item === 'string'),
      models: {
        fast: typeof data.models?.fast === 'string' ? data.models.fast : '',
        pro: typeof data.models?.pro === 'string' ? data.models.pro : '',
      },
    };

    if (!health.active_cips.includes('blog')) {
      return { state: 'offline', reason: 'cip_inactive', health };
    }

    return { state: 'online', health };
  } catch {
    return { state: 'offline', reason: 'bridge_unreachable' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Combined Step A + Step B status probe.
 * Guarantees zero calls to `127.0.0.1` for visitors.
 */
export async function checkCiStatus(options: CiClientOptions = {}): Promise<CiStatusResult> {
  const token = readStoredToken(options);
  if (!token) {
    clearOwnerCheckCache(options.sessionStorage);
    return { state: 'visitor', reason: 'no_token' };
  }

  const owner = await verifyOwnerAccess(options);
  if (!owner.isOwner) {
    return { state: 'visitor', reason: owner.reason ?? 'not_owner' };
  }

  return probeCiBridge(token, options);
}

/** Fetch the same-origin Ci manifest, returning `null` if unavailable. */
export async function fetchSiteManifest(options: Pick<CiClientOptions, 'fetchImpl'> = {}): Promise<CiManifest | null> {
  const fetchImpl = options.fetchImpl ?? defaultFetch();
  try {
    const response = await fetchImpl(CI_MANIFEST_PATH, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as Partial<CiManifest>;
    if (!Array.isArray(payload.posts) || !payload.taxonomy) return null;
    return payload as CiManifest;
  } catch {
    return null;
  }
}

async function bridgePost<T>(path: string, body: unknown, options: CiClientOptions): Promise<T> {
  const token = readStoredToken(options);
  if (!token) {
    clearOwnerCheckCache(options.sessionStorage);
    throw new CiBridgeError('尚未配置 GitHub Token', 401, 'auth_rejected');
  }

  const fetchImpl = options.fetchImpl ?? defaultFetch();
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  let response: Response;

  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body ?? {}),
    });
  } catch (failure) {
    const isAbort = failure instanceof Error && failure.name === 'AbortError';
    throw new CiBridgeError(
      isAbort ? '连接 Ci 超时，请确认本机 Ci 正在运行' : '无法连接到本机 Ci，请确认 Ci 已启动且 blog CIP 已开启',
      0,
      isAbort ? 'timeout' : 'network_error',
    );
  }

  if (response.status === 401 || response.status === 403) {
    clearOwnerCheckCache(options.sessionStorage);
    const detail = await extractErrorMessage(response);
    throw new CiBridgeError(detail, response.status, 'auth_rejected');
  }

  if (!response.ok) {
    const detail = await extractErrorMessage(response);
    throw new CiBridgeError(detail, response.status, 'bridge_error');
  }

  return (await response.json()) as T;
}

export async function invokeBlogCip<A extends CiBlogAction>(
  action: A,
  options: CiInvokeOptions = {},
): Promise<CiInvokeResponseMap[A]> {
  const params: Record<string, unknown> = { ...(options.params ?? {}) };
  if (params.manifest === undefined) {
    if (options.manifest) {
      params.manifest = options.manifest;
    } else if (options.includeManifest !== false) {
      const fetched = await fetchSiteManifest(options);
      if (fetched) params.manifest = fetched;
    }
  }

  const payload = {
    action,
    ...(options.modelTier ? { model_tier: options.modelTier } : {}),
    source: options.source ?? '/ci',
    ...(Object.keys(params).length > 0 ? { params } : {}),
  };

  return bridgePost<CiInvokeResponseMap[A]>('/bridge/v1/cip/blog/invoke', payload, options);
}

export async function confirmBlogPlan(planId: string, options: CiClientOptions = {}): Promise<CiConfirmPlanResult> {
  return bridgePost<CiConfirmPlanResult>(`/bridge/v1/cip/blog/confirm/${encodeURIComponent(planId)}`, {}, options);
}

export async function cancelBlogPlan(planId: string, options: CiClientOptions = {}): Promise<CiCancelPlanResult> {
  return bridgePost<CiCancelPlanResult>(`/bridge/v1/cip/blog/cancel/${encodeURIComponent(planId)}`, {}, options);
}

const PLAN_ACTION_PATTERN =
  /(整理|补齐|修改|改到|改为|改成|迁移|移动|重命名|合并|统一|规范化|批量|修复|调整|归类|打标签|加标签|添加标签|删标签|去掉标签|去标签|更新标签|更新分类|生成.*计划|organize|rename|merge|normalize|fix\s+tags?|update\s+(?:tags?|categor))/i;

const AUDIT_PATTERN = /(体检|审计|检查|排查|诊断|合规|重复.*标签|缺失.*标签|混乱|有问题|audit|lint|health\s*check)/i;

const QUESTION_PATTERN = /^(我?有哪些|什么|为什么|如何|怎么|有没有|是否|哪篇|哪个|总结|概括|回顾|查一下|找一下)/;

/**
 * Lightweight pure intent classifier for free-form `/ci` input when mode is `auto`.
 */
export function classifyNaturalIntent(input: string): 'taxonomy_plan' | 'taxonomy_audit' | 'qa' {
  const text = input.trim();
  if (!text) return 'qa';

  if (PLAN_ACTION_PATTERN.test(text)) {
    return 'taxonomy_plan';
  }
  if (/\.mdx?\b/i.test(text) && /(改|加|补|移|删|重命名|归类|整理|更新)/.test(text)) {
    return 'taxonomy_plan';
  }
  if (AUDIT_PATTERN.test(text) && !QUESTION_PATTERN.test(text)) {
    return 'taxonomy_audit';
  }
  return 'qa';
}
