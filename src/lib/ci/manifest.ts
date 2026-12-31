/**
 * Pure Ci Manifest builder.
 *
 * Emits a locale-agnostic JSON index describing published posts, taxonomy counts,
 * and source visibility for automated blog audits. Deliberately free of Astro,
 * YAML config, and `@constants/site-config` imports.
 */

import type { ColophonEntry } from '../content/colophon';
import { resolveCategorySlug } from '../content/index-categories';
import { getPostSourcePath, isPostSourcePublic } from '../content/post-source';
import { normalizeTag } from '../content/tags';
import { encodeSlug } from '../url';

export const CI_MANIFEST_PROTOCOL_VERSION = '1.0';

const BLOG_CONTENT_PREFIX = 'src/content/blog/';

export interface CiManifestSite {
  title: string;
  url: string;
  repo: string;
  branch: string;
}

export interface CiManifestCategory {
  name: string;
  slug: string;
  count: number;
}

export interface CiManifestTag {
  name: string;
  count: number;
}

export interface CiManifestPost {
  repoPath: string;
  slug: string;
  link: string;
  url: string;
  mdUrl: string | null;
  title: string;
  date: string;
  updated?: string;
  categories: string[];
  tags: string[];
  description?: string;
  colophon?: string[];
  sourcePublic: boolean;
}

export interface CiManifest {
  protocolVersion: string;
  generatedAt: string;
  commitSha: string | null;
  site: CiManifestSite;
  taxonomy: {
    categories: CiManifestCategory[];
    tags: CiManifestTag[];
    categoryMap: Record<string, string>;
  };
  posts: CiManifestPost[];
}

export interface CiManifestPostInput {
  id: string;
  filePath?: string;
  slug: string;
  body?: string;
  data: {
    title: string;
    link?: string;
    date: Date | string;
    updated?: Date | string;
    categories?: string | readonly (string | readonly string[])[];
    tags?: readonly string[];
    description?: string;
    colophon?: readonly ColophonEntry[];
    password?: string;
    draft?: boolean;
  };
}

export interface BuildCiManifestInput {
  posts: readonly CiManifestPostInput[];
  categoryMap: Readonly<Record<string, string>>;
  site: CiManifestSite;
  commitSha: string | null;
  generatedAt: string;
  isProd?: boolean;
}

function normalizeRepoPath(filePath: string | undefined, postId: string): string {
  const fallback = /\.(md|mdx)$/i.test(postId) ? postId : `${postId}.md`;
  const raw = (filePath?.trim() || fallback).replaceAll('\\', '/');
  const markerIndex = raw.lastIndexOf(BLOG_CONTENT_PREFIX);
  if (markerIndex !== -1) return raw.slice(markerIndex);
  const stripped = raw.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  return `${BLOG_CONTENT_PREFIX}${stripped}`;
}

function normalizeCategories(categories: CiManifestPostInput['data']['categories']): string[] {
  if (!categories) return [];
  const rawItems = typeof categories === 'string' ? [categories] : categories;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawItems) {
    const parts = typeof item === 'string' ? [item] : item;
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!tags?.length) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = normalizeTag(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function extractColophonIds(entries: readonly ColophonEntry[] | undefined): string[] | undefined {
  if (!entries?.length) return undefined;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of entries) {
    const value = typeof entry === 'string' ? entry.trim() : 'id' in entry ? entry.id.trim() : entry.label.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result.length > 0 ? result : undefined;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value;
}

/**
 * Build a protocol-versioned Ci manifest from blog post entries and site taxonomy.
 * Encrypted posts never expose `mdUrl`, body content, or passwords.
 */
export function buildCiManifest(input: BuildCiManifestInput): CiManifest {
  const isProd = input.isProd ?? true;
  const categoryStats = new Map<string, CiManifestCategory>();
  for (const [name, slug] of Object.entries(input.categoryMap)) {
    categoryStats.set(name, { name, slug, count: 0 });
  }
  const tagStats = new Map<string, CiManifestTag>();

  const posts: CiManifestPost[] = input.posts.map((post) => {
    const categories = normalizeCategories(post.data.categories);
    const tags = normalizeTags(post.data.tags);
    const sourcePublic = isPostSourcePublic(post.data, post.body, isProd);
    const url = `/post/${encodeSlug(post.slug)}`;
    const description = post.data.description?.trim() || undefined;
    const colophon = extractColophonIds(post.data.colophon);
    const updated = post.data.updated !== undefined ? toIsoString(post.data.updated) : undefined;

    for (const category of categories) {
      const existing = categoryStats.get(category);
      if (existing) {
        existing.count += 1;
      } else {
        categoryStats.set(category, {
          name: category,
          slug: resolveCategorySlug(category, input.categoryMap),
          count: 1,
        });
      }
    }

    for (const tag of tags) {
      const key = normalizeTag(tag);
      const existing = tagStats.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        tagStats.set(key, { name: tag, count: 1 });
      }
    }

    return {
      repoPath: normalizeRepoPath(post.filePath, post.id),
      slug: post.slug,
      link: post.data.link ?? post.slug,
      url,
      mdUrl: sourcePublic ? getPostSourcePath(url) : null,
      title: post.data.title,
      date: toIsoString(post.data.date),
      ...(updated !== undefined ? { updated } : {}),
      categories,
      tags,
      ...(description !== undefined ? { description } : {}),
      ...(colophon !== undefined ? { colophon } : {}),
      sourcePublic,
    };
  });

  const sortedTags = [...tagStats.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    protocolVersion: CI_MANIFEST_PROTOCOL_VERSION,
    generatedAt: input.generatedAt,
    commitSha: input.commitSha,
    site: { ...input.site },
    taxonomy: {
      categories: [...categoryStats.values()],
      tags: sortedTags,
      categoryMap: { ...input.categoryMap },
    },
    posts,
  };
}
