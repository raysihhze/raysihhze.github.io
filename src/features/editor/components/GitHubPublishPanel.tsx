import { useEffect, useMemo, useState } from 'react';
import {
  type AtomicPublishResult,
  clearGitHubToken,
  type GitHubPublishConfig,
  preparePostForPublish,
  publishAtomicCommit,
  readGitHubConfig,
  saveGitHubConfig,
  testGitHubConnection,
} from '../github-publish';
import { clearStagedImages, collectStagedImageUploads, extractReferencedImagePaths } from '../image-store';

interface Props {
  source: string;
  isUpdate: boolean;
  existingRepoPath?: string;
  categoryMap?: Record<string, string>;
  onPublished: (result: AtomicPublishResult, meta: { publishAsDraft: boolean }) => void;
}

export default function GitHubPublishPanel({ source, isUpdate, existingRepoPath, categoryMap, onPublished }: Props) {
  const [config, setConfig] = useState<GitHubPublishConfig>(() => readGitHubConfig(localStorage));
  const [showConfig, setShowConfig] = useState(() => !readGitHubConfig(localStorage).token);
  const [publishAsDraft, setPublishAsDraft] = useState(false);
  const [customMessage, setCustomMessage] = useState('');
  const [testing, setTesting] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState('');
  const [published, setPublished] = useState<AtomicPublishResult | null>(null);

  const preview = useMemo(
    () => preparePostForPublish(source, { isUpdate, existingRepoPath, categoryMap, publishAsDraft }),
    [source, isUpdate, existingRepoPath, categoryMap, publishAsDraft],
  );
  const stagedImageCount = useMemo(() => extractReferencedImagePaths(source).length, [source]);

  useEffect(() => {
    setCustomMessage(preview.commitMessage);
  }, [preview.commitMessage]);

  const handleSaveConfig = () => {
    saveGitHubConfig(localStorage, config);
    setError('');
    setTestResult({ ok: true, text: '已保存至本机浏览器，仅当前设备可见。' });
    if (config.token.trim()) setShowConfig(false);
  };

  const handleTest = async () => {
    setTesting(true);
    setError('');
    setTestResult(null);
    try {
      saveGitHubConfig(localStorage, config);
      const info = await testGitHubConnection(config);
      setTestResult({
        ok: info.canPush,
        text: info.canPush
          ? `连接成功：${info.fullName}（默认分支 ${info.defaultBranch}，具备写入权限）`
          : `已连接到 ${info.fullName}，但该 Token 缺少 Contents 写入权限`,
      });
    } catch (failure) {
      setTestResult({ ok: false, text: failure instanceof Error ? failure.message : '连接失败' });
    } finally {
      setTesting(false);
    }
  };

  const handleClearToken = () => {
    const next = clearGitHubToken(localStorage);
    setConfig(next);
    setTestResult(null);
    setShowConfig(true);
  };

  const handlePublish = async () => {
    if (!config.token.trim()) {
      setShowConfig(true);
      setError('请先填写仅限本仓库的 GitHub Fine-grained Token。');
      return;
    }
    setPublishing(true);
    setError('');
    setPublished(null);
    try {
      saveGitHubConfig(localStorage, config);
      const prepared = preparePostForPublish(source, { isUpdate, existingRepoPath, categoryMap, publishAsDraft });
      const imageUploads = await collectStagedImageUploads(prepared.source);
      const files = [
        { path: prepared.repoPath, content: prepared.source, encoding: 'utf-8' as const },
        ...imageUploads.map((img) => ({ path: img.repoPath, content: img.base64, encoding: 'base64' as const })),
      ];
      const result = await publishAtomicCommit(
        config,
        files,
        customMessage.trim() || prepared.commitMessage,
        prepared.repoPath,
        prepared.source,
      );
      await clearStagedImages(imageUploads.map((img) => img.publicPath));
      setPublished(result);
      onPublished(result, { publishAsDraft });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '发布失败，请检查网络或 Token 权限。');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="editor-panel-content editor-publish-panel">
      <div className="editor-publish-summary">
        <div className="editor-publish-row">
          <span>目标仓库</span>
          <strong>
            {config.owner}/{config.repo} ({config.branch})
          </strong>
        </div>
        <div className="editor-publish-row">
          <span>写入路径</span>
          <code>{preview.repoPath}</code>
        </div>
        <div className="editor-publish-row">
          <span>时间戳策略</span>
          <span>{isUpdate ? '自动刷新 updated 为当前时间' : '自动补齐 link 与发布时间'}</span>
        </div>
        {stagedImageCount > 0 && (
          <div className="editor-publish-row">
            <span>随文图片</span>
            <span>检测到 {stagedImageCount} 处 `/img/posts/` 图片，新增图片将打包进同一次 Commit</span>
          </div>
        )}
      </div>

      <label className="editor-field">
        <span>提交说明（Commit Message）</span>
        <input value={customMessage} onChange={(event) => setCustomMessage(event.target.value)} />
      </label>

      <label className="editor-publish-check">
        <input type="checkbox" checked={publishAsDraft} onChange={(event) => setPublishAsDraft(event.target.checked)} />
        <span>以草稿形式提交（保留 `draft: true`，暂不在首页公开）</span>
      </label>

      {error && <p className="editor-error">{error}</p>}

      {published && (
        <output className="editor-publish-success">
          <strong>已推送至 GitHub！</strong>
          <p>GitHub Actions 正在自动构建，约 1 分钟后全网生效。</p>
          <div className="editor-publish-links">
            <a href={published.commitUrl} target="_blank" rel="noreferrer">
              查看 Commit ({published.commitSha.slice(0, 7)}) ↗
            </a>
            <a href={published.actionsUrl} target="_blank" rel="noreferrer">
              查看构建进度 ↗
            </a>
          </div>
        </output>
      )}

      <div className="editor-publish-actions">
        <button type="button" className="editor-button editor-primary" disabled={publishing} onClick={handlePublish}>
          <span>{publishing ? '正在打包推送…' : isUpdate ? '更新并发布到 GitHub' : '立即发布到 GitHub'}</span>
        </button>
        <button type="button" className="editor-button" onClick={() => setShowConfig((v) => !v)}>
          <span>{showConfig ? '收起仓库配置' : config.token ? '修改 GitHub 配置' : '配置 GitHub Token'}</span>
        </button>
      </div>

      {showConfig && (
        <div className="editor-github-config">
          <p className="editor-muted">
            Token 仅保存在当前浏览器的 <code>localStorage</code>，不会进入仓库源码。前往 GitHub → Settings → Developer settings
            → Fine-grained tokens，仅勾选 <code>{config.repo}</code> 并授予 <strong>Contents: Read and write</strong>
            即可。
          </p>
          <div className="editor-field-row">
            <label className="editor-field">
              <span>用户名 / Owner</span>
              <input value={config.owner} onChange={(e) => setConfig({ ...config, owner: e.target.value })} />
            </label>
            <label className="editor-field">
              <span>仓库名</span>
              <input value={config.repo} onChange={(e) => setConfig({ ...config, repo: e.target.value })} />
            </label>
          </div>
          <div className="editor-field-row">
            <label className="editor-field">
              <span>分支</span>
              <input value={config.branch} onChange={(e) => setConfig({ ...config, branch: e.target.value })} />
            </label>
            <label className="editor-field">
              <span>Personal Access Token</span>
              <input
                type="password"
                autoComplete="off"
                placeholder="github_pat_..."
                value={config.token}
                onChange={(e) => setConfig({ ...config, token: e.target.value })}
              />
            </label>
          </div>
          {testResult && <p className={testResult.ok ? 'editor-test-ok' : 'editor-error'}>{testResult.text}</p>}
          <div className="editor-publish-actions">
            <button type="button" className="editor-button editor-soft" onClick={handleSaveConfig}>
              保存配置
            </button>
            <button type="button" className="editor-button" disabled={testing} onClick={handleTest}>
              {testing ? '测试中…' : '测试连接'}
            </button>
            {config.token && (
              <button type="button" className="editor-button editor-danger" onClick={handleClearToken}>
                清除 Token
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
