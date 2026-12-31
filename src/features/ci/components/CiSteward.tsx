import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  RiArrowUpLine,
  RiArticleLine,
  RiChatQuoteLine,
  RiCloseLine,
  RiRefreshLine,
  RiSparkling2Line,
  RiStethoscopeLine,
  RiTerminalBoxLine,
} from 'react-icons/ri';
import { ErrorBoundary } from '../../../components/common/ErrorBoundary';
import { useIsMounted } from '../../../hooks/useIsMounted';
import { CiBridgeError, cancelBlogPlan, checkCiStatus, classifyNaturalIntent, confirmBlogPlan, invokeBlogCip } from '../client';
import type {
  CiAccessState,
  CiBridgeHealth,
  CiConfirmPlanResult,
  CiInputMode,
  CiModelTier,
  CiQaResult,
  CiStatusReason,
  CiTaxonomyAuditResult,
  CiTaxonomyPlanResult,
} from '../types';
import CiAnswerCard from './CiAnswerCard';
import CiAuditCard from './CiAuditCard';
import CiDiffCard, { type CiPlanPhase } from './CiDiffCard';
import '../ci.css';
import '../ci-cards.css';

const PRESET_NORMALIZE_INSTRUCTION = '按现有分类与标签规范检查全部文章，仅对缺失或明显不规范的分类/标签生成补齐与整理计划。';

type StreamItem =
  | { id: string; kind: 'user'; text: string; modeLabel: string }
  | { id: string; kind: 'audit'; audit: CiTaxonomyAuditResult }
  | {
      id: string;
      kind: 'plan';
      plan: CiTaxonomyPlanResult;
      phase: CiPlanPhase;
      confirmResult?: CiConfirmPlanResult;
      error?: string;
    }
  | { id: string; kind: 'qa'; result: CiQaResult }
  | { id: string; kind: 'error'; message: string };

let nextItemId = 1;
function createItemId(): string {
  const id = `ci-item-${nextItemId}`;
  nextItemId += 1;
  return id;
}

function buildFixInstruction(audit: CiTaxonomyAuditResult): string {
  const lines = audit.issues.slice(0, 12).map((item) => `- ${item.repoPath}: ${item.suggestion || item.reason}`);
  return ['请根据以下体检建议生成最小变更的元数据修复计划：', ...lines].join('\n');
}

function CiStewardInner() {
  const isMounted = useIsMounted();
  const [access, setAccess] = useState<CiAccessState>('checking');
  const [statusReason, setStatusReason] = useState<CiStatusReason | undefined>(undefined);
  const [health, setHealth] = useState<CiBridgeHealth | undefined>(undefined);
  const [checking, setChecking] = useState(false);

  const [modelTier, setModelTier] = useState<CiModelTier>('fast');
  const [inputMode, setInputMode] = useState<CiInputMode>('auto');
  const [input, setInput] = useState('');
  const [postContext, setPostContext] = useState<string | null>(null);

  const [items, setItems] = useState<StreamItem[]>([]);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);

  const refreshStatus = useCallback(async () => {
    setChecking(true);
    try {
      const result = await checkCiStatus();
      setAccess(result.state);
      setStatusReason(result.reason);
      setHealth(result.health);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!isMounted) return;
    const params = new URLSearchParams(window.location.search);
    const postParam = params.get('post')?.trim();
    if (postParam) setPostContext(postParam);
    void refreshStatus();
  }, [isMounted, refreshStatus]);

  useEffect(() => {
    if (items.length === 0 && !busyLabel) return;
    streamEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [items.length, busyLabel]);

  const handleBridgeFailure = (failure: unknown) => {
    if (failure instanceof CiBridgeError && failure.code === 'auth_rejected') {
      setAccess('visitor');
      setStatusReason('auth_rejected');
      setHealth(undefined);
      return;
    }
    const message = failure instanceof Error ? failure.message : '调用 Ci 失败，请稍后重试。';
    setItems((prev) => [...prev, { id: createItemId(), kind: 'error', message }]);
  };

  const runAudit = async (userPrompt = '分类标签体检') => {
    if (busyLabel) return;
    setItems((prev) => [...prev, { id: createItemId(), kind: 'user', text: userPrompt, modeLabel: '体检' }]);
    setBusyLabel('正在审计全站分类与标签…');
    try {
      const audit = await invokeBlogCip('taxonomy_audit', { modelTier, source: '/ci' });
      setItems((prev) => [...prev, { id: createItemId(), kind: 'audit', audit }]);
    } catch (failure) {
      handleBridgeFailure(failure);
    } finally {
      setBusyLabel(null);
    }
  };

  const runPlan = async (instruction: string, userLabel = instruction) => {
    if (busyLabel) return;
    const scopedInstruction = postContext ? `优先关注文章（link: ${postContext}）。\n${instruction}` : instruction;
    setItems((prev) => [...prev, { id: createItemId(), kind: 'user', text: userLabel, modeLabel: '整理元数据' }]);
    setBusyLabel('正在生成元数据变更预览…');
    try {
      const plan = await invokeBlogCip('taxonomy_plan', {
        modelTier,
        source: '/ci',
        params: { instruction: scopedInstruction },
      });
      setItems((prev) => [...prev, { id: createItemId(), kind: 'plan', plan, phase: 'pending' }]);
    } catch (failure) {
      handleBridgeFailure(failure);
    } finally {
      setBusyLabel(null);
    }
  };

  const runQa = async (question: string) => {
    if (busyLabel) return;
    const scopedQuestion = postContext ? `围绕文章（link: ${postContext}）：${question}` : question;
    setItems((prev) => [...prev, { id: createItemId(), kind: 'user', text: question, modeLabel: '问文章' }]);
    setBusyLabel('正在检索相关文章并生成回答…');
    try {
      const result = await invokeBlogCip('qa', {
        modelTier,
        source: '/ci',
        params: { question: scopedQuestion },
      });
      setItems((prev) => [...prev, { id: createItemId(), kind: 'qa', result }]);
    } catch (failure) {
      handleBridgeFailure(failure);
    } finally {
      setBusyLabel(null);
    }
  };

  const updatePlanItem = (
    planId: string,
    updater: (item: Extract<StreamItem, { kind: 'plan' }>) => Extract<StreamItem, { kind: 'plan' }>,
  ) => {
    setItems((prev) => prev.map((item) => (item.kind === 'plan' && item.plan.plan_id === planId ? updater(item) : item)));
  };

  const handleConfirmPlan = async (planId: string) => {
    updatePlanItem(planId, (item) => ({ ...item, phase: 'confirming', error: undefined }));
    try {
      const result = await confirmBlogPlan(planId);
      updatePlanItem(planId, (item) => ({ ...item, phase: 'confirmed', confirmResult: result }));
    } catch (failure) {
      if (failure instanceof CiBridgeError && failure.code === 'auth_rejected') {
        handleBridgeFailure(failure);
        return;
      }
      const message = failure instanceof Error ? failure.message : '提交计划失败，请重试。';
      updatePlanItem(planId, (item) => ({ ...item, phase: 'pending', error: message }));
    }
  };

  const handleCancelPlan = async (planId: string) => {
    updatePlanItem(planId, (item) => ({ ...item, phase: 'canceling', error: undefined }));
    try {
      await cancelBlogPlan(planId);
      updatePlanItem(planId, (item) => ({ ...item, phase: 'canceled' }));
    } catch (failure) {
      if (failure instanceof CiBridgeError && failure.code === 'auth_rejected') {
        handleBridgeFailure(failure);
        return;
      }
      const message = failure instanceof Error ? failure.message : '取消计划失败，请重试。';
      updatePlanItem(planId, (item) => ({ ...item, phase: 'pending', error: message }));
    }
  };

  const submitInput = () => {
    const trimmed = input.trim();
    if (!trimmed || busyLabel) return;
    setInput('');
    const action = inputMode === 'auto' ? classifyNaturalIntent(trimmed) : inputMode;
    if (action === 'taxonomy_audit') {
      void runAudit(trimmed);
    } else if (action === 'taxonomy_plan') {
      void runPlan(trimmed);
    } else {
      void runQa(trimmed);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitInput();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submitInput();
    }
  };

  const focusQaInput = () => {
    setInputMode('qa');
    inputRef.current?.focus();
  };

  if (!isMounted || access === 'checking') {
    return (
      <output className="ci-gate-card" aria-live="polite">
        <span className="ci-stream-orb" aria-hidden="true" />
        <p className="ci-gate-title">正在确认访问状态…</p>
      </output>
    );
  }

  if (access === 'visitor') {
    return (
      <div className="ci-gate-card ci-prism-top">
        <span className="ci-gate-icon" aria-hidden="true">
          <RiSparkling2Line className="size-5" />
        </span>
        <h2 className="ci-gate-title">此功能需要配合 Ci 使用</h2>
        <p className="ci-gate-desc">Ci 是站长的本地 AI 工作台，用于文章检索问答、分类标签体检与元数据批量维护。</p>
      </div>
    );
  }

  if (access === 'offline') {
    return (
      <div className="ci-gate-card ci-prism-top">
        <span className="ci-gate-icon" aria-hidden="true">
          <RiTerminalBoxLine className="size-5" />
        </span>
        <h2 className="ci-gate-title">Ci 不在线</h2>
        <p className="ci-gate-desc">
          {statusReason === 'cip_inactive'
            ? '已检测到本机 Ci，但 blog CIP 尚未开启。请在本机启动 Ci 并运行 /cip open blog，开启后点击重新检测。'
            : '请在本机启动 Ci 并运行 /cip open blog，开启后点击重新检测。'}
        </p>
        <code className="ci-command-chip">/cip open blog</code>
        <button type="button" className="ci-btn ci-btn-primary" disabled={checking} onClick={() => void refreshStatus()}>
          <RiRefreshLine className={`size-4 ${checking ? 'ci-spin' : ''}`} aria-hidden="true" />
          <span>{checking ? '检测中…' : '重新检测'}</span>
        </button>
      </div>
    );
  }

  const activeModelName = modelTier === 'pro' ? health?.models.pro : health?.models.fast;

  return (
    <div className="ci-workspace">
      <header className="ci-status-bar">
        <div className="ci-status-capsule" title={activeModelName ? `当前模型：${activeModelName}` : undefined}>
          <span className="ci-online-dot" aria-hidden="true" />
          <span className="ci-status-label">Ci · blog 在线</span>
          {activeModelName && <span className="ci-model-name">{activeModelName}</span>}
        </div>

        <div className="ci-status-controls">
          <fieldset className="ci-segmented" aria-label="模型档位">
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
            className="ci-btn ci-btn-subtle"
            disabled={checking}
            onClick={() => void refreshStatus()}
            title="刷新状态"
          >
            <RiRefreshLine className={`size-4 ${checking ? 'ci-spin' : ''}`} aria-hidden="true" />
            <span>刷新状态</span>
          </button>
        </div>
      </header>

      {postContext && (
        <div className="ci-context-chip">
          <RiArticleLine className="size-3.5 shrink-0" aria-hidden="true" />
          <span>当前文章上下文：</span>
          <code>{postContext}</code>
          <button type="button" className="ci-chip-close" aria-label="清除文章上下文" onClick={() => setPostContext(null)}>
            <RiCloseLine className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <fieldset className="ci-quick-chips" aria-label="快捷操作">
        <button type="button" className="ci-quick-chip" disabled={Boolean(busyLabel)} onClick={() => void runAudit()}>
          <RiStethoscopeLine className="size-4 shrink-0" aria-hidden="true" />
          <span>分类标签体检</span>
        </button>
        <button
          type="button"
          className="ci-quick-chip"
          disabled={Boolean(busyLabel)}
          onClick={() => void runPlan(PRESET_NORMALIZE_INSTRUCTION, '按规范补齐标签')}
        >
          <RiSparkling2Line className="size-4 shrink-0" aria-hidden="true" />
          <span>按规范补齐标签</span>
        </button>
        <button type="button" className="ci-quick-chip" disabled={Boolean(busyLabel)} onClick={focusQaInput}>
          <RiChatQuoteLine className="size-4 shrink-0" aria-hidden="true" />
          <span>问我的文章</span>
        </button>
      </fieldset>

      <div className="ci-stream" aria-live="polite">
        {items.length === 0 && !busyLabel && (
          <div className="ci-empty-stage">
            <p className="ci-empty-title">准备就绪，可以体检分类标签、生成元数据变更计划，或直接向全站文章提问。</p>
            <p className="ci-empty-hint">所有修改都会先生成预览差异，经你确认后以单个原子 Commit 提交。</p>
          </div>
        )}

        {items.map((item) => {
          if (item.kind === 'user') {
            return (
              <div key={item.id} className="ci-user-row">
                <div className="ci-user-bubble">
                  <span className="ci-user-mode">{item.modeLabel}</span>
                  <p>{item.text}</p>
                </div>
              </div>
            );
          }
          if (item.kind === 'audit') {
            return (
              <CiAuditCard
                key={item.id}
                audit={item.audit}
                disabled={Boolean(busyLabel)}
                onGenerateFixPlan={(audit) => void runPlan(buildFixInstruction(audit), '根据体检结果生成修复计划')}
              />
            );
          }
          if (item.kind === 'plan') {
            return (
              <CiDiffCard
                key={item.id}
                plan={item.plan}
                phase={item.phase}
                confirmResult={item.confirmResult}
                error={item.error}
                onConfirm={(planId) => void handleConfirmPlan(planId)}
                onCancel={(planId) => void handleCancelPlan(planId)}
              />
            );
          }
          if (item.kind === 'qa') {
            return <CiAnswerCard key={item.id} result={item.result} />;
          }
          return (
            <div key={item.id} className="ci-card ci-error-card" role="alert">
              <p>{item.message}</p>
            </div>
          );
        })}

        {busyLabel && (
          <div className="ci-thinking-row">
            <span className="ci-stream-orb" aria-hidden="true" />
            <span className="ci-thinking-text">{busyLabel}</span>
          </div>
        )}
        <div ref={streamEndRef} />
      </div>

      <form className="ci-composer" onSubmit={handleSubmit}>
        <div className="ci-composer-top">
          <fieldset className="ci-segmented" aria-label="输入模式">
            <button
              type="button"
              className={inputMode === 'auto' ? 'is-active' : undefined}
              aria-pressed={inputMode === 'auto'}
              onClick={() => setInputMode('auto')}
            >
              自动
            </button>
            <button
              type="button"
              className={inputMode === 'qa' ? 'is-active' : undefined}
              aria-pressed={inputMode === 'qa'}
              onClick={() => setInputMode('qa')}
            >
              问文章
            </button>
            <button
              type="button"
              className={inputMode === 'taxonomy_plan' ? 'is-active' : undefined}
              aria-pressed={inputMode === 'taxonomy_plan'}
              onClick={() => setInputMode('taxonomy_plan')}
            >
              整理元数据
            </button>
          </fieldset>
        </div>

        <div className="ci-composer-box">
          <textarea
            ref={inputRef}
            rows={2}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              inputMode === 'qa'
                ? '向你的文章提问，例如：我之前记过哪些关于 Astro 的踩坑？'
                : inputMode === 'taxonomy_plan'
                  ? '描述整理规则，例如：把 python.md 改到笔记分类并补齐标签'
                  : '提问文章、要求体检，或描述元数据整理指令…'
            }
          />
          <button type="submit" className="ci-send-btn" disabled={!input.trim() || Boolean(busyLabel)} aria-label="发送">
            <RiArrowUpLine className="size-4.5" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}

export default function CiSteward() {
  return (
    <ErrorBoundary>
      <CiStewardInner />
    </ErrorBoundary>
  );
}
