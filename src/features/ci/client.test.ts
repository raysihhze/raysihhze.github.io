import assert from 'node:assert/strict';
import test from 'node:test';
import { GITHUB_CONFIG_STORAGE_KEY } from '../editor/github-publish';
import {
  CiBridgeError,
  cancelBlogPlan,
  checkCiStatus,
  classifyNaturalIntent,
  confirmBlogPlan,
  invokeBlogCip,
  verifyOwnerAccess,
} from './client';
import {
  CI_BRIDGE_BASE_URL,
  CI_DEFAULT_REPO,
  CI_OWNER_CHECK_STORAGE_KEY,
  CI_OWNER_CHECK_TTL_MS,
  type CiStorageLike,
} from './types';

function createMemoryStorage(initial: Record<string, string> = {}): CiStorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function withToken(token: string): CiStorageLike {
  return createMemoryStorage({
    [GITHUB_CONFIG_STORAGE_KEY]: JSON.stringify({
      owner: 'raysihhze',
      repo: 'raysihhze.github.io',
      branch: 'main',
      token,
    }),
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('visitor without PAT never calls GitHub API or 127.0.0.1 bridge', async () => {
  const calls: string[] = [];
  const status = await checkCiStatus({
    localStorage: createMemoryStorage(),
    sessionStorage: createMemoryStorage(),
    fetchImpl: async (input) => {
      calls.push(String(input));
      throw new Error('should not be called');
    },
  });

  assert.equal(status.state, 'visitor');
  assert.equal(status.reason, 'no_token');
  assert.deepEqual(calls, []);
});

test('visitor with PAT lacking push permission never calls 127.0.0.1 bridge', async () => {
  const calls: string[] = [];
  const status = await checkCiStatus({
    localStorage: withToken('ghp_visitor_token'),
    sessionStorage: createMemoryStorage(),
    fetchImpl: async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith('https://api.github.com/repos/')) {
        return jsonResponse({ permissions: { push: false } }, 200);
      }
      throw new Error(`Unexpected request: ${url}`);
    },
  });

  assert.equal(status.state, 'visitor');
  assert.equal(status.reason, 'not_owner');
  assert.deepEqual(calls, [`https://api.github.com/repos/${CI_DEFAULT_REPO}`]);
  assert.equal(
    calls.some((u) => u.includes('127.0.0.1')),
    false,
  );
});

test('verifyOwnerAccess caches by token hash in sessionStorage and invalidates on token change or expiry', async () => {
  let nowMs = 1_000_000;
  let githubCalls = 0;
  const session = createMemoryStorage();
  const fetchImpl: typeof fetch = async () => {
    githubCalls += 1;
    return jsonResponse({ permissions: { push: true } }, 200);
  };

  const first = await verifyOwnerAccess({
    localStorage: withToken('pat_alpha'),
    sessionStorage: session,
    fetchImpl,
    now: () => nowMs,
  });
  assert.equal(first.isOwner, true);
  assert.equal(first.fromCache, false);
  assert.equal(githubCalls, 1);

  nowMs += 60_000;
  const second = await verifyOwnerAccess({
    localStorage: withToken('pat_alpha'),
    sessionStorage: session,
    fetchImpl,
    now: () => nowMs,
  });
  assert.equal(second.isOwner, true);
  assert.equal(second.fromCache, true);
  assert.equal(githubCalls, 1);

  // Token changed -> cache miss
  const third = await verifyOwnerAccess({
    localStorage: withToken('pat_beta'),
    sessionStorage: session,
    fetchImpl,
    now: () => nowMs,
  });
  assert.equal(third.isOwner, true);
  assert.equal(third.fromCache, false);
  assert.equal(githubCalls, 2);

  // TTL expired -> cache miss
  nowMs += CI_OWNER_CHECK_TTL_MS + 1;
  const fourth = await verifyOwnerAccess({
    localStorage: withToken('pat_beta'),
    sessionStorage: session,
    fetchImpl,
    now: () => nowMs,
  });
  assert.equal(fourth.isOwner, true);
  assert.equal(fourth.fromCache, false);
  assert.equal(githubCalls, 3);
});

test('owner gets offline when bridge is unreachable or blog CIP is inactive', async () => {
  const session = createMemoryStorage();
  const unreachable = await checkCiStatus({
    localStorage: withToken('pat_owner'),
    sessionStorage: session,
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/')) {
        return jsonResponse({ permissions: { push: true } });
      }
      throw new TypeError('Failed to fetch');
    },
  });
  assert.equal(unreachable.state, 'offline');
  assert.equal(unreachable.reason, 'bridge_unreachable');

  const inactive = await checkCiStatus({
    localStorage: withToken('pat_owner'),
    sessionStorage: session,
    fetchImpl: async () =>
      jsonResponse({
        ok: true,
        version: '1.0.0',
        addr: CI_BRIDGE_BASE_URL,
        active_cips: ['notes'],
        models: { fast: 'deepseek-chat', pro: 'deepseek-reasoner' },
      }),
  });
  assert.equal(inactive.state, 'offline');
  assert.equal(inactive.reason, 'cip_inactive');
});

test('owner gets online when blog CIP is active and 401/403 downgrades back to visitor', async () => {
  const session = createMemoryStorage();
  let seenAuth = '';
  const online = await checkCiStatus({
    localStorage: withToken('pat_owner_secret'),
    sessionStorage: session,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenAuth = headers.get('Authorization') ?? '';
      if (url.startsWith('https://api.github.com/')) {
        return jsonResponse({ permissions: { push: true } });
      }
      return jsonResponse({
        ok: true,
        version: '1.2.0',
        addr: '127.0.0.1:47321',
        active_cips: ['blog'],
        models: { fast: 'fast-m', pro: 'pro-m' },
      });
    },
  });
  assert.equal(online.state, 'online');
  assert.equal(online.health?.version, '1.2.0');
  assert.equal(seenAuth, 'Bearer pat_owner_secret');
  assert.notEqual(session.getItem(CI_OWNER_CHECK_STORAGE_KEY), null);

  const rejected = await checkCiStatus({
    localStorage: withToken('pat_owner_secret'),
    sessionStorage: session,
    fetchImpl: async () => jsonResponse({ error: 'unauthorized' }, 401),
  });
  assert.equal(rejected.state, 'visitor');
  assert.equal(rejected.reason, 'auth_rejected');
  assert.equal(session.getItem(CI_OWNER_CHECK_STORAGE_KEY), null);
});

test('invokeBlogCip, confirmBlogPlan, and cancelBlogPlan send auth header and handle errors cleanly', async () => {
  const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];
  const storage = withToken('pat_live');
  const session = createMemoryStorage();

  const audit = await invokeBlogCip('taxonomy_audit', {
    localStorage: storage,
    sessionStorage: session,
    modelTier: 'pro',
    source: '/ci',
    includeManifest: false,
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        auth: new Headers(init?.headers).get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return jsonResponse({ summary: 'ok', issues: [], proposedNewCategories: [] });
    },
  });
  assert.equal(audit.summary, 'ok');
  assert.equal(calls[0]?.url, `${CI_BRIDGE_BASE_URL}/bridge/v1/cip/blog/invoke`);
  assert.equal(calls[0]?.auth, 'Bearer pat_live');
  assert.deepEqual(calls[0]?.body, {
    action: 'taxonomy_audit',
    model_tier: 'pro',
    source: '/ci',
  });

  const confirmed = await confirmBlogPlan('plan/123', {
    localStorage: storage,
    sessionStorage: session,
    fetchImpl: async (input, init) => {
      calls.push({
        url: String(input),
        auth: new Headers(init?.headers).get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return jsonResponse({
        ok: true,
        plan_id: 'plan/123',
        commit_sha: 'abcdef123456',
        commit_url: 'https://github.com/raysihhze/raysihhze.github.io/commit/abcdef123456',
        actions_url: 'https://github.com/raysihhze/raysihhze.github.io/actions',
        results: [{ repo_path: 'src/content/blog/note/a.md', status: 'updated' }],
      });
    },
  });
  assert.equal(confirmed.ok, true);
  assert.equal(calls[1]?.url, `${CI_BRIDGE_BASE_URL}/bridge/v1/cip/blog/confirm/plan%2F123`);
  assert.equal(calls[1]?.auth, 'Bearer pat_live');

  const canceled = await cancelBlogPlan('plan-9', {
    localStorage: storage,
    sessionStorage: session,
    fetchImpl: async () => jsonResponse({ ok: true, canceled: true }),
  });
  assert.equal(canceled.canceled, true);

  await assert.rejects(
    () =>
      invokeBlogCip('qa', {
        localStorage: storage,
        sessionStorage: session,
        includeManifest: false,
        params: { question: 'test' },
        fetchImpl: async () => jsonResponse({ error: 'blog CIP busy' }, 500),
      }),
    (err: unknown) => err instanceof CiBridgeError && err.status === 500 && err.message === 'blog CIP busy',
  );
});

test('classifyNaturalIntent distinguishes audit, plan, and qa accurately', () => {
  assert.equal(classifyNaturalIntent('帮我做一次分类标签体检'), 'taxonomy_audit');
  assert.equal(classifyNaturalIntent('检查文章分类有没有问题'), 'taxonomy_audit');
  assert.equal(classifyNaturalIntent('把 python.md 改到笔记分类并补齐标签'), 'taxonomy_plan');
  assert.equal(classifyNaturalIntent('按规范整理全部文章标签'), 'taxonomy_plan');
  assert.equal(classifyNaturalIntent('我有哪些关于 Astro 的笔记？'), 'qa');
  assert.equal(classifyNaturalIntent('文章里怎么配置 GitHub Actions？'), 'qa');
});
