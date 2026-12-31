import { execSync } from 'node:child_process';
import { buildCiManifest } from '@lib/ci';
import { categoryMap, siteConfig } from '@lib/config/site';
import { getPostSlug, getSortedPosts } from '@lib/content';
import type { APIRoute } from 'astro';
import { defaultLocale } from '@/i18n/config';

const DEFAULT_REPO = 'raysihhze/raysihhze.github.io';
const DEFAULT_BRANCH = 'main';

function resolveCommitSha(): string | null {
  const envSha = process.env.GITHUB_SHA?.trim();
  if (envSha) return envSha;
  try {
    return execSync('git rev-parse HEAD', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

export const GET: APIRoute = async () => {
  const posts = await getSortedPosts(defaultLocale);
  const manifest = buildCiManifest({
    posts: posts.map((post) => ({
      id: post.id,
      filePath: post.filePath,
      slug: getPostSlug(post),
      body: post.body,
      data: post.data,
    })),
    categoryMap,
    site: {
      title: siteConfig.title,
      url: siteConfig.site,
      repo: process.env.GITHUB_REPOSITORY?.trim() || DEFAULT_REPO,
      branch: process.env.GITHUB_REF_NAME?.trim() || DEFAULT_BRANCH,
    },
    commitSha: resolveCommitSha(),
    generatedAt: new Date().toISOString(),
    isProd: import.meta.env.PROD,
  });

  return new Response(JSON.stringify(manifest, null, 2), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
};
