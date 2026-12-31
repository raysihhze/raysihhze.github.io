import { useEffect, useState } from 'react';
import { RiArrowRightLine, RiCheckLine, RiCloseLine, RiExternalLinkLine, RiGitCommitLine, RiTimeLine } from 'react-icons/ri';
import type { CiConfirmPlanResult, CiTaxonomyPlanResult } from '../types';

export type CiPlanPhase = 'pending' | 'confirming' | 'canceling' | 'confirmed' | 'canceled' | 'expired';

interface CiDiffCardProps {
  plan: CiTaxonomyPlanResult;
  phase: CiPlanPhase;
  confirmResult?: CiConfirmPlanResult;
  error?: string;
  onConfirm: (planId: string) => void;
  onCancel: (planId: string) => void;
}

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '（空）';
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '（空）';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function formatRemaining(expiresAt: string, nowMs: number): { text: string; expired: boolean } {
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return { text: '', expired: false };
  const diffSec = Math.floor((target - nowMs) / 1000);
  if (diffSec <= 0) return { text: '已过期', expired: true };
  const minutes = Math.floor(diffSec / 60);
  const seconds = diffSec % 60;
  return {
    text: minutes > 0 ? `剩余 ${minutes}:${String(seconds).padStart(2, '0')}` : `剩余 ${seconds}s`,
    expired: false,
  };
}

export default function CiDiffCard({ plan, phase, confirmResult, error, onConfirm, onCancel }: CiDiffCardProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const hasActionablePlan = Boolean(plan.plan_id) && plan.changes.length > 0;

  useEffect(() => {
    if (!hasActionablePlan || phase !== 'pending' || !plan.expires_at) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasActionablePlan, phase, plan.expires_at]);

  const countdown = plan.expires_at && phase === 'pending' ? formatRemaining(plan.expires_at, nowMs) : null;
  const effectivePhase: CiPlanPhase = countdown?.expired && phase === 'pending' ? 'expired' : phase;

  return (
    <section className="ci-card ci-diff-card" aria-label="元数据变更计划">
      <div className="ci-card-head">
        <div className="ci-card-title-row">
          <RiGitCommitLine className="size-4 shrink-0" aria-hidden="true" />
          <h3>元数据变更预览</h3>
        </div>
        <div className="ci-card-head-meta">
          {countdown?.text && (
            <span className={`ci-pill-meta ${countdown.expired ? 'is-expired' : ''}`}>
              <RiTimeLine className="size-3.5" aria-hidden="true" />
              {countdown.text}
            </span>
          )}
          <span className="ci-pill-meta">{plan.changes.length} 篇文章</span>
        </div>
      </div>

      {plan.summary && <p className="ci-card-summary">{plan.summary}</p>}

      {plan.new_categories.length > 0 && (
        <div className="ci-inline-badges">
          <span className="ci-muted-label">涉及新分类：</span>
          {plan.new_categories.map((category) => (
            <span key={category} className="ci-badge-new-cat">
              新增分类 · {category}
            </span>
          ))}
        </div>
      )}

      {plan.changes.length > 0 ? (
        <ul className="ci-change-list">
          {plan.changes.map((change) => (
            <li key={change.repoPath} className="ci-change-item">
              <div className="ci-change-head">
                <strong>{change.title || change.repoPath}</strong>
                {change.newCategories && change.newCategories.length > 0 && <span className="ci-badge-new-cat">新增分类</span>}
              </div>
              <code className="ci-repo-path">{change.repoPath}</code>
              {change.reason && <p className="ci-change-reason">{change.reason}</p>}
              <div className="ci-diff-rows">
                {change.diffs.map((diff, idx) => (
                  <div key={`${diff.field}-${idx}`} className="ci-diff-row">
                    <span className="ci-diff-field">{diff.field}</span>
                    <span className="ci-diff-old">{formatDiffValue(diff.old)}</span>
                    <RiArrowRightLine className="ci-diff-arrow size-3.5 shrink-0" aria-hidden="true" />
                    <span className="ci-diff-new">{formatDiffValue(diff.new)}</span>
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ci-empty-note">当前所有文章均符合规范，无需提交变更。</p>
      )}

      {error && <p className="ci-inline-error">{error}</p>}

      {effectivePhase === 'confirmed' && confirmResult && (
        <output className="ci-commit-result">
          <div className="ci-commit-result-head">
            <RiCheckLine className="size-4 shrink-0" aria-hidden="true" />
            <strong>已原子提交至 GitHub</strong>
          </div>
          <div className="ci-commit-links">
            <a href={confirmResult.commit_url} target="_blank" rel="noreferrer">
              <span>查看 Commit ({confirmResult.commit_sha.slice(0, 7)})</span>
              <RiExternalLinkLine className="size-3.5" aria-hidden="true" />
            </a>
            <a href={confirmResult.actions_url} target="_blank" rel="noreferrer">
              <span>查看 GitHub Actions 构建</span>
              <RiExternalLinkLine className="size-3.5" aria-hidden="true" />
            </a>
          </div>
          {confirmResult.results.some((item) => item.error) && (
            <ul className="ci-commit-warnings">
              {confirmResult.results
                .filter((item) => item.error)
                .map((item) => (
                  <li key={item.repo_path}>
                    <code>{item.repo_path}</code>：{item.error}
                  </li>
                ))}
            </ul>
          )}
        </output>
      )}

      {effectivePhase === 'canceled' && <p className="ci-status-note">已取消此次变更计划，未写入任何文件。</p>}
      {effectivePhase === 'expired' && <p className="ci-status-note">该计划已过期，如需执行请重新生成计划。</p>}

      {hasActionablePlan &&
        (effectivePhase === 'pending' || effectivePhase === 'confirming' || effectivePhase === 'canceling') && (
          <div className="ci-card-actions">
            <button
              type="button"
              className="ci-btn ci-btn-primary"
              disabled={effectivePhase !== 'pending'}
              onClick={() => onConfirm(plan.plan_id)}
            >
              <RiCheckLine className="size-4" aria-hidden="true" />
              <span>{effectivePhase === 'confirming' ? '正在提交…' : '确认提交（1 个原子 Commit）'}</span>
            </button>
            <button
              type="button"
              className="ci-btn ci-btn-ghost"
              disabled={effectivePhase !== 'pending'}
              onClick={() => onCancel(plan.plan_id)}
            >
              <RiCloseLine className="size-4" aria-hidden="true" />
              <span>{effectivePhase === 'canceling' ? '正在取消…' : '取消'}</span>
            </button>
          </div>
        )}
    </section>
  );
}
