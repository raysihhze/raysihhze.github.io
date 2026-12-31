/**
 * Shared types and constants for the local Ci bridge client and `/ci` site steward.
 */

import type { CiManifest } from '../../lib/ci/manifest';

export const CI_BRIDGE_BASE_URL = 'http://127.0.0.1:47321';
export const CI_OWNER_CHECK_STORAGE_KEY = 'chifan:ci-owner-check:v1';
export const CI_OWNER_CHECK_TTL_MS = 10 * 60 * 1000;
export const CI_DEFAULT_REPO = 'raysihhze/raysihhze.github.io';
export const CI_HEALTH_TIMEOUT_MS = 2500;
export const CI_MANIFEST_PATH = '/ci/manifest.json';

export type CiAccessState = 'checking' | 'visitor' | 'offline' | 'online';
export type CiModelTier = 'fast' | 'pro';
export type CiSource = '/ci' | '/editor';
export type CiBlogAction = 'taxonomy_audit' | 'taxonomy_plan' | 'qa' | 'evolve';
export type CiInputMode = 'auto' | 'qa' | 'taxonomy_plan';

export type CiStatusReason = 'no_token' | 'not_owner' | 'auth_rejected' | 'bridge_unreachable' | 'cip_inactive';

export interface CiBridgeHealth {
  ok: boolean;
  version: string;
  addr: string;
  active_cips: string[];
  models: {
    fast: string;
    pro: string;
  };
}

export interface CiOwnerCacheEntry {
  tokenHash: string;
  isOwner: boolean;
  checkedAt: number;
}

export interface CiOwnerCheckResult {
  isOwner: boolean;
  reason?: 'no_token' | 'not_owner';
  fromCache: boolean;
}

export interface CiStatusResult {
  state: Exclude<CiAccessState, 'checking'>;
  reason?: CiStatusReason;
  health?: CiBridgeHealth;
  message?: string;
}

export interface CiTaxonomyAuditIssue {
  repoPath: string;
  title: string;
  severity: string;
  reason: string;
  suggestion: string;
}

export interface CiTaxonomyAuditResult {
  summary: string;
  issues: CiTaxonomyAuditIssue[];
  proposedNewCategories: string[];
}

export interface CiDiffEntry {
  field: string;
  old: unknown;
  new: unknown;
}

export interface CiPlanChange {
  repoPath: string;
  title: string;
  reason?: string;
  newCategories?: string[];
  diffs: CiDiffEntry[];
  set: Record<string, unknown>;
}

export interface CiTaxonomyPlanResult {
  plan_id: string;
  expires_at: string;
  summary: string;
  new_categories: string[];
  changes: CiPlanChange[];
}

export interface CiQaCitation {
  title: string;
  url: string;
  link: string;
}

export interface CiQaResult {
  answer: string;
  citations: CiQaCitation[];
  selected_posts: string[];
  reason?: string;
}

export interface CiEvolveMetadata {
  title: string;
  description: string;
  categories: string[];
  tags: string[];
}

export interface CiEvolveResult {
  mode: 'full' | 'metadata';
  body?: string;
  metadata: CiEvolveMetadata;
  newCategories: string[];
  newTags: string[];
  notes: string;
}

export interface CiConfirmItemResult {
  repo_path: string;
  status: string;
  error?: string;
}

export interface CiConfirmPlanResult {
  ok: boolean;
  plan_id: string;
  commit_sha: string;
  commit_url: string;
  actions_url: string;
  results: CiConfirmItemResult[];
}

export interface CiCancelPlanResult {
  ok: boolean;
  canceled: boolean;
}

export interface CiInvokeResponseMap {
  taxonomy_audit: CiTaxonomyAuditResult;
  taxonomy_plan: CiTaxonomyPlanResult;
  qa: CiQaResult;
  evolve: CiEvolveResult;
}

export interface CiStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface CiClientOptions {
  fetchImpl?: typeof fetch;
  localStorage?: Pick<Storage, 'getItem'>;
  sessionStorage?: CiStorageLike;
  baseUrl?: string;
  repo?: string;
  healthTimeoutMs?: number;
  now?: () => number;
  hashToken?: (token: string) => Promise<string>;
}

export interface CiInvokeOptions extends CiClientOptions {
  modelTier?: CiModelTier;
  source?: CiSource;
  params?: Record<string, unknown>;
  manifest?: CiManifest | null;
  includeManifest?: boolean;
}
