import { encodeSlug } from '../url';
import type { Category } from './types';

type CategorizedPost = { data: { categories?: string[] | string[][] } };

/**
 * Resolve a category name to its raw (unencoded) URL slug segment.
 * Uses `categoryMap` when configured, falling back to the trimmed category name
 * (with `/` replaced by `-`) so custom categories written in posts always route cleanly.
 */
export function resolveCategorySlug(name: string, map: Readonly<Record<string, string>>): string {
  const mapped = map[name]?.trim();
  if (mapped) return mapped;
  return name.trim().replace(/\//g, '-');
}

/** Build a URL-encoded category path from category names and a category-to-slug map. */
export function buildCategoryPathWithMap(
  categoryNames: string | readonly string[],
  map: Readonly<Record<string, string>>,
): string {
  if (!categoryNames) return '';
  const names = Array.isArray(categoryNames) ? categoryNames : [categoryNames];
  if (names.length === 0) return '';
  const slugs = names.map((name) => encodeSlug(resolveCategorySlug(name, map))).filter(Boolean);
  if (slugs.length === 0) return '';
  return `/categories/${slugs.join('/')}`;
}

/** Resolve a category link back to its category name, falling back to the decoded segment when unmapped. */
export function resolveCategoryNameByLink(link: string, slugToName: ReadonlyMap<string, string>): string {
  if (!link) return '';
  const cleanLink = link.replace(/^\/+|\/+$/g, '');
  if (!cleanLink) return '';
  const segments = cleanLink.split('/').filter(Boolean);
  if (segments.length === 0) return '';
  let lastSegment = segments[segments.length - 1];
  try {
    lastSegment = decodeURIComponent(lastSegment);
  } catch {
    // Keep literal segment when it contains a bare '%' character.
  }
  return slugToName.get(lastSegment) ?? lastSegment;
}

/** Match a full ancestry prefix so identically named branches cannot contaminate counts. */
export function postsInCategoryPath<T extends CategorizedPost>(posts: readonly T[], path: readonly string[]): T[] {
  if (!path.length) return [];
  return posts.filter(({ data }) => {
    const first = data.categories?.[0];
    const ancestry = Array.isArray(first) ? first : first ? [first] : [];
    return path.every((name, index) => ancestry[index] === name);
  });
}

/** Resolve each ancestor in order; leaf names alone do not identify a category. */
export function categoryAtPath(categories: readonly Category[], path: readonly string[]): Category | null {
  let siblings = categories;
  let category: Category | undefined;
  for (const name of path) {
    category = siblings.find((candidate) => candidate.name === name);
    if (!category) return null;
    siblings = category.children ?? [];
  }
  return category ?? null;
}
