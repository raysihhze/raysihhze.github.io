import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type CiAccessState,
  CiBridgeError,
  type CiBridgeHealth,
  type CiEvolveResult,
  type CiModelTier,
  type CiStatusReason,
  checkCiStatus,
  invokeBlogCip,
} from '@/features/ci';
import { type EvolveApplySelection, extractEvolveBody, hasApplicableEvolveBody, normalizeEvolveList } from '../ci-evolve';
import { parseEditorDocument } from '../document';
import EditorIcon from './EditorIcon';
import '../ci-evolve.css';

type EvolveMode = 'full' | 'metadata';
type MetadataField = 'title' | 'description' | 'categories' | 'tags';

interface Props {
  source: string;
  onApply: (result: CiEvolveResult, selection: EvolveApplySelection) => boolean;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function formatCharDelta(before: number, after: number): string {
  const diff = after - before;
  if (diff === 0) return '字数不变';
  return diff > 0 ? `+${diff.toLocaleString()} 字` : `${diff.toLocaleString()} 字`;
}

function formatMetaValue(value: string | readonly string[]): string {
  if (typeof value === 'string') return value || '（空）';
  return value.length > 0 ? value.join(' / ') : '（空）';
}

export default function CiEvolvePanel({ source, onApply }: Props) {
  const mountedRef = useRef(true);
  const metaMasterRef = useRef<HTMLInputElement>(null);

  const [access, setAccess] = useState<CiAccessState>('checking');
  const [statusReason, setStatusReason] = useState<CiStatusReason | undefined>(undefined);
  const [health, setHealth] = useState<CiBridgeHealth | undefined>(undefined);
  const [checking, setChecking] = useState(false);

  const [modelTier, setModelTier] = useState<CiModelTier>('fast');
  const [mode, setMode] = useState<EvolveMode>('full');
  const [instruction, setInstruction] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [appliedBanner, setAppliedBanner] = useState(false);

  const [result, setResult] = useState<CiEvolveResult | null>(null);
  const [bodyExpanded, setBodyExpanded] = useState(true);
  const [selection, setSelection] = useState<EvolveApplySelection>({
    applyBody: false,
    applyTitle: false,
    applyDescription: false,
    applyCategories: false,
    applyTags: false,
  });

  const refreshStatus = useCallback(async () => {
    setChecking(true);
    try {
      const next = await checkCiStatus();
      if (!mountedRef.current) return;
      setAccess(next.state);
      setStatusReason(next.reason);
      setHealth(next.health);
    } finally {
      if (mountedRef.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStatus();
    return () => {
      mountedRef.current = false;
    };
  }, [refreshStatus]);

  const parsedCurrent = useMemo(() => parseEditorDocument(source), [source]);
  const currentBody = useMemo(() => extractEvolveBody(source), [source]);

  const diffInfo = useMemo(() => {
    if (!result) return null;
    const currentTitle = typeof parsedCurrent.data.title === 'string' ? parsedCurrent.data.title.trim() : '';
    const currentDesc = typeof parsedCurrent.data.description === 'string' ? parsedCurrent.data.description.trim() : '';
    const currentCategories = normalizeEvolveList(parsedCurrent.data.categories);
    const currentTags = normalizeEvolveList(parsedCurrent.data.tags);

    const nextTitle = typeof result.metadata.title === 'string' ? result.metadata.title.trim() : '';
    const nextDesc = typeof result.metadata.description === 'string' ? result.metadata.description.trim() : '';
    const nextCategories = normalizeEvolveList(result.metadata.categories);
    const nextTags = normalizeEvolveList(result.metadata.tags);

    const bodyChanged = hasApplicableEvolveBody(source, result);
    const fields: Record<MetadataField, { changed: boolean; hasNext: boolean }> = {
      title: { changed: Boolean(nextTitle && nextTitle !== currentTitle), hasNext: Boolean(nextTitle) },
      description: { changed: Boolean(nextDesc && nextDesc !== currentDesc), hasNext: Boolean(nextDesc) },
      categories: {
        changed: nextCategories.length > 0 && !sameList(nextCategories, currentCategories),
        hasNext: nextCategories.length > 0,
      },
      tags: { changed: nextTags.length > 0 && !sameList(nextTags, currentTags), hasNext: nextTags.length > 0 },
    };

    return {
      currentTitle,
      currentDesc,
      currentCategories,
      currentTags,
      nextTitle,
      nextDesc,
      nextCategories,
      nextTags,
      bodyChanged,
      fields,
      newCategories: new Set(result.newCategories.map((item) => item.trim()).filter(Boolean)),
      newTags: new Set(result.newTags.map((item) => item.trim()).filter(Boolean)),
    };
  }, [result, parsedCurrent.data, source]);

  const metaFieldKeys: readonly MetadataField[] = ['title', 'description', 'categories', 'tags'];
  const selectionKeyByField: Record<MetadataField, keyof EvolveApplySelection> = {
    title: 'applyTitle',
    description: 'applyDescription',
    categories: 'applyCategories',
    tags: 'applyTags',
  };

  const eligibleMetaKeys = diffInfo ? metaFieldKeys.filter((key) => diffInfo.fields[key].changed) : [];
  const checkedMetaCount = eligibleMetaKeys.filter((key) => selection[selectionKeyByField[key]]).length;
  const allMetaChecked = eligibleMetaKeys.length > 0 && checkedMetaCount === eligibleMetaKeys.length;
  const someMetaChecked = checkedMetaCount > 0 && checkedMetaCount < eligibleMetaKeys.length;

  useEffect(() => {
    if (metaMasterRef.current) metaMasterRef.current.indeterminate = someMetaChecked;
  }, [someMetaChecked]);

  const handleRun = async () => {
    if (running) return;
    if (!currentBody.trim()) {
      setError('当前正文为空，请先写点内容再运行编辑进化。');
      return;
    }
    setRunning(true);
    setError('');
    setAppliedBanner(false);
    setResult(null);

    try {
      const trimmedInstruction = instruction.trim();
      const response = await invokeBlogCip('evolve', {
        modelTier,
        source: '/editor',
        includeManifest: true,
        params: {
          mode,
          markdown: currentBody,
          ...(trimmedInstruction ? { instruction: trimmedInstruction } : {}),
        },
      });
      if (!mountedRef.current) return;

      const curTitle = typeof parsedCurrent.data.title === 'string' ? parsedCurrent.data.title.trim() : '';
      const curDesc = typeof parsedCurrent.data.description === 'string' ? parsedCurrent.data.description.trim() : '';
      const curCategories = normalizeEvolveList(parsedCurrent.data.categories);
      const curTags = normalizeEvolveList(parsedCurrent.data.tags);

      const nextTitle = typeof response.metadata.title === 'string' ? response.metadata.title.trim() : '';
      const nextDesc = typeof response.metadata.description === 'string' ? response.metadata.description.trim() : '';
      const nextCategories = normalizeEvolveList(response.metadata.categories);
      const nextTags = normalizeEvolveList(response.metadata.tags);

      setResult(response);
      setBodyExpanded(true);
      setSelection({
        applyBody: hasApplicableEvolveBody(source, response),
        applyTitle: Boolean(nextTitle && nextTitle !== curTitle),
        applyDescription: Boolean(nextDesc && nextDesc !== curDesc),
        applyCategories: nextCategories.length > 0 && !sameList(nextCategories, curCategories),
        applyTags: nextTags.length > 0 && !sameList(nextTags, curTags),
      });
    } catch (failure) {
      if (!mountedRef.current) return;
      if (failure instanceof CiBridgeError && failure.code === 'auth_rejected') {
        setAccess('visitor');
        setStatusReason('auth_rejected');
        setHealth(undefined);
        return;
      }
      setError(failure instanceof Error ? failure.message : '调用 Ci 失败，请稍后重试。');
    } finally {
      if (mountedRef.current) setRunning(false);
    }
  };

  const toggleAllMetadata = (checked: boolean) => {
    if (!diffInfo) return;
    setSelection((prev) => ({
      ...prev,
      applyTitle: checked && diffInfo.fields.title.changed,
      applyDescription: checked && diffInfo.fields.description.changed,
      applyCategories: checked && diffInfo.fields.categories.changed,
      applyTags: checked && diffInfo.fields.tags.changed,
    }));
  };

  const hasAnySelection = Boolean(
    (diffInfo?.bodyChanged && selection.applyBody) ||
      (diffInfo?.fields.title.changed && selection.applyTitle) ||
      (diffInfo?.fields.description.changed && selection.applyDescription) ||
      (diffInfo?.fields.categories.changed && selection.applyCategories) ||
      (diffInfo?.fields.tags.changed && selection.applyTags),
  );

  const handleApply = () => {
    if (!result || !hasAnySelection) return;
    if (!onApply(result, selection)) return;
    setResult(null);
    setAppliedBanner(true);
  };

  const handleDiscard = () => {
    setResult(null);
    setError('');
  };

  if (access === 'checking') {
    return (
      <div className="editor-panel-content editor-evolve-panel">
        <output className="editor-evolve-gate" aria-live="polite">
          <span className="editor-evolve-gate-icon" aria-hidden="true">
            <EditorIcon name="sparkles" />
          </span>
          <p>正在确认访问状态…</p>
        </output>
      </div>
    );
  }

  if (access === 'visitor') {
    return (
      <div className="editor-panel-content editor-evolve-panel">
        <div className="editor-evolve-gate">
          <span className="editor-evolve-gate-icon" aria-hidden="true">
            <EditorIcon name="sparkles" />
          </span>
          <h3>此功能需要配合 Ci 使用</h3>
          <p>Ci 是站长的本地 AI 工作台，用于协助正文排版与元数据整理。</p>
        </div>
      </div>
    );
  }

  if (access === 'offline') {
    return (
      <div className="editor-panel-content editor-evolve-panel">
        <div className="editor-evolve-gate">
          <span className="editor-evolve-gate-icon" aria-hidden="true">
            <EditorIcon name="sparkles" />
          </span>
          <h3>Ci 不在线</h3>
          <p>
            {statusReason === 'cip_inactive'
              ? '已检测到本机 Ci，但 blog CIP 尚未开启。运行下方命令后点击重新检测。'
              : '请在本机启动 Ci 并运行下方命令，开启后点击重新检测。'}
          </p>
          <code className="editor-evolve-cmd">/cip open blog</code>
          <button
            type="button"
            className="editor-button editor-primary"
            disabled={checking}
            onClick={() => void refreshStatus()}
          >
            <EditorIcon name="sync" />
            <span>{checking ? '检测中…' : '重新检测'}</span>
          </button>
        </div>
      </div>
    );
  }

  const activeModelName = modelTier === 'pro' ? health?.models.pro : health?.models.fast;

  const renderChipList = (items: readonly string[], newSet: ReadonlySet<string>, badgeLabel: string) => {
    if (items.length === 0) return <span className="editor-muted">（空）</span>;
    return items.map((item) => {
      const isNew = newSet.has(item);
      return (
        <span key={item} className={`editor-evolve-chip ${isNew ? 'is-new' : ''}`}>
          <span>{item}</span>
          {isNew && <em className="editor-evolve-new-badge">{badgeLabel}</em>}
        </span>
      );
    });
  };

  return (
    <div className="editor-panel-content editor-evolve-panel">
      <div className="editor-evolve-status-bar">
        <div className="editor-evolve-status-pill" title={activeModelName ? `当前模型：${activeModelName}` : undefined}>
          <span className="editor-evolve-dot" aria-hidden="true" />
          <span>Ci · blog 在线</span>
        </div>
        <div className="editor-evolve-status-controls">
          <fieldset className="editor-evolve-segmented" aria-label="模型档位">
            <button
              type="button"
              className={modelTier === 'fast' ? 'is-active' : undefined}
              aria-pressed={modelTier === 'fast'}
              onClick={() => setModelTier('fast')}
            >
              Fast
            </button>
            <button
              type="button"
              className={modelTier === 'pro' ? 'is-active' : undefined}
              aria-pressed={modelTier === 'pro'}
              onClick={() => setModelTier('pro')}
            >
              Pro
            </button>
          </fieldset>
          <button
            type="button"
            className="editor-icon-button"
            aria-label="重新检测 Ci 状态"
            title="重新检测 Ci 状态"
            disabled={checking}
            onClick={() => void refreshStatus()}
          >
            <span className={checking ? 'editor-evolve-spin' : undefined}>
              <EditorIcon name="sync" />
            </span>
          </button>
        </div>
      </div>

      <div className="editor-evolve-controls">
        <fieldset className="editor-evolve-segmented is-full" aria-label="进化模式">
          <button
            type="button"
            className={mode === 'full' ? 'is-active' : undefined}
            aria-pressed={mode === 'full'}
            disabled={running}
            onClick={() => setMode('full')}
          >
            全文排版 + 元数据
          </button>
          <button
            type="button"
            className={mode === 'metadata' ? 'is-active' : undefined}
            aria-pressed={mode === 'metadata'}
            disabled={running}
            onClick={() => setMode('metadata')}
          >
            仅整理元数据
          </button>
        </fieldset>

        <label className="editor-field">
          <span>补充要求（可选）</span>
          <input
            value={instruction}
            disabled={running}
            placeholder="可选补充要求，如：把对比部分整理成表格、不要动代码块"
            onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !running) {
                event.preventDefault();
                void handleRun();
              }
            }}
          />
        </label>

        <button
          type="button"
          className="editor-button editor-primary editor-evolve-run"
          disabled={running}
          onClick={() => void handleRun()}
        >
          <span className={running ? 'editor-evolve-spin' : undefined}>
            <EditorIcon name="sparkles" />
          </span>
          <span>{running ? '正在生成建议…' : '开始进化'}</span>
        </button>
      </div>

      <p className="editor-muted">结果仅在下方预览，经你勾选应用后写入当前草稿（按 Ctrl+Z 可整步撤回），不会推送到 GitHub。</p>

      {error && (
        <p className="editor-error" role="alert">
          {error}
        </p>
      )}

      {appliedBanner && <output className="editor-evolve-note-banner">已写入当前草稿，按 Ctrl+Z 可整步撤回</output>}

      {result && diffInfo && (
        <section className="editor-evolve-result" aria-label="编辑进化预览">
          {result.notes?.trim() && <p className="editor-evolve-notes">{result.notes.trim()}</p>}

          {diffInfo.bodyChanged && typeof result.body === 'string' && (
            <div className="editor-evolve-block">
              <div className="editor-evolve-block-head">
                <label className="editor-evolve-check">
                  <input
                    type="checkbox"
                    checked={selection.applyBody}
                    onChange={(event) => setSelection((prev) => ({ ...prev, applyBody: event.target.checked }))}
                  />
                  <span>正文排版</span>
                </label>
                <div className="editor-evolve-status-controls">
                  <span className="editor-evolve-delta">
                    {formatCharDelta(currentBody.trim().length, result.body.trim().length)}
                  </span>
                  <button type="button" className="editor-evolve-toggle-link" onClick={() => setBodyExpanded((v) => !v)}>
                    {bodyExpanded ? '收起' : '展开'}
                  </button>
                </div>
              </div>
              {bodyExpanded && <pre className="editor-evolve-body-preview">{result.body}</pre>}
            </div>
          )}

          <div className="editor-evolve-block">
            <div className="editor-evolve-block-head">
              <label className="editor-evolve-check">
                <input
                  ref={metaMasterRef}
                  type="checkbox"
                  checked={allMetaChecked}
                  disabled={eligibleMetaKeys.length === 0}
                  onChange={(event) => toggleAllMetadata(event.target.checked)}
                />
                <span>文章元数据</span>
              </label>
              <span className="editor-evolve-delta">
                {eligibleMetaKeys.length === 0 ? '无变化' : `已选 ${checkedMetaCount}/${eligibleMetaKeys.length}`}
              </span>
            </div>

            <div className="editor-evolve-meta-list">
              {(
                [
                  {
                    key: 'title' as const,
                    label: '标题',
                    oldNode: <span className="editor-evolve-old">{formatMetaValue(diffInfo.currentTitle)}</span>,
                    newNode: <span className="editor-evolve-new-row">{formatMetaValue(diffInfo.nextTitle)}</span>,
                  },
                  {
                    key: 'description' as const,
                    label: '描述',
                    oldNode: <span className="editor-evolve-old">{formatMetaValue(diffInfo.currentDesc)}</span>,
                    newNode: <span className="editor-evolve-new-row">{formatMetaValue(diffInfo.nextDesc)}</span>,
                  },
                  {
                    key: 'categories' as const,
                    label: '分类',
                    oldNode: <span className="editor-evolve-old">{formatMetaValue(diffInfo.currentCategories)}</span>,
                    newNode: (
                      <div className="editor-evolve-new-row">
                        {renderChipList(diffInfo.nextCategories, diffInfo.newCategories, '新增分类')}
                      </div>
                    ),
                  },
                  {
                    key: 'tags' as const,
                    label: '标签',
                    oldNode: <span className="editor-evolve-old">{formatMetaValue(diffInfo.currentTags)}</span>,
                    newNode: (
                      <div className="editor-evolve-new-row">
                        {renderChipList(diffInfo.nextTags, diffInfo.newTags, '新增标签')}
                      </div>
                    ),
                  },
                ] as const
              ).map(({ key, label, oldNode, newNode }) => {
                const fieldState = diffInfo.fields[key];
                const selKey = selectionKeyByField[key];
                return (
                  <div key={key} className={`editor-evolve-meta-item ${fieldState.changed ? '' : 'is-unchanged'}`}>
                    <label className="editor-evolve-check">
                      <input
                        type="checkbox"
                        checked={fieldState.changed && selection[selKey]}
                        disabled={!fieldState.changed}
                        onChange={(event) => setSelection((prev) => ({ ...prev, [selKey]: event.target.checked }))}
                      />
                      <span>{label}</span>
                      {!fieldState.changed && <span className="editor-muted">（无变化）</span>}
                    </label>
                    {fieldState.changed && (
                      <div className="editor-evolve-diff">
                        {oldNode}
                        <span className="editor-muted" aria-hidden="true">
                          →
                        </span>
                        {newNode}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="editor-evolve-actions">
            <button type="button" className="editor-button editor-primary" disabled={!hasAnySelection} onClick={handleApply}>
              应用所选到草稿（可 Ctrl+Z 撤回）
            </button>
            <button type="button" className="editor-button" onClick={handleDiscard}>
              放弃结果
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
