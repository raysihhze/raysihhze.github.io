/**
 * Pure category path/array utilities — no dependency on posts.ts.
 * Extracted to break the circular dependency: posts → categories → posts.
 */

import { categoryMap } from '@lib/config/site';
import { buildCategoryPathWithMap, resolveCategorySlug as resolveCategorySlugWithMap } from './index-categories';

/**
 * Resolve a category name to its raw (unencoded) URL slug segment using site `categoryMap`.
 */
export function resolveCategorySlug(name: string): string {
  return resolveCategorySlugWithMap(name, categoryMap);
}

/**
 * Build category path from category names
 * @param categoryNames Array of category names or single category name
 * @returns Category path like "/categories/note/front-end"
 */
export function buildCategoryPath(categoryNames: string | string[]): string {
  return buildCategoryPathWithMap(categoryNames, categoryMap);
}

/**
 * 统一 ['分类1', '分类2'] 和 '分类'
 */
export function getCategoryArr(categories?: string[] | string) {
  if (!categories) return [];
  if (Array.isArray(categories) && categories.length) {
    return categories as string[];
  } else return [categories as string];
}
