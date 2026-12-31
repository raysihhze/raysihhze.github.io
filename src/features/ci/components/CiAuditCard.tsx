import { RiSparkling2Line, RiToolsLine } from 'react-icons/ri';
import type { CiTaxonomyAuditResult } from '../types';

interface CiAuditCardProps {
  audit: CiTaxonomyAuditResult;
  disabled?: boolean;
  onGenerateFixPlan: (audit: CiTaxonomyAuditResult) => void;
}

function severityMeta(severity: string): { label: string; className: string } {
  const normalized = severity.trim().toLowerCase();
  if (normalized === 'high' || normalized === 'error' || normalized === 'critical') {
    return { label: '高', className: 'ci-sev-high' };
  }
  if (normalized === 'medium' || normalized === 'warn' || normalized === 'warning') {
    return { label: '中', className: 'ci-sev-medium' };
  }
  return { label: '低', className: 'ci-sev-low' };
}

export default function CiAuditCard({ audit, disabled, onGenerateFixPlan }: CiAuditCardProps) {
  return (
    <section className="ci-card ci-audit-card" aria-label="分类标签体检结果">
      <div className="ci-card-head">
        <div className="ci-card-title-row">
          <RiSparkling2Line className="size-4 shrink-0" aria-hidden="true" />
          <h3>分类标签体检</h3>
        </div>
        <span className="ci-pill-meta">{audit.issues.length} 项建议</span>
      </div>

      {audit.summary && <p className="ci-card-summary">{audit.summary}</p>}

      {audit.proposedNewCategories.length > 0 && (
        <div className="ci-inline-badges">
          <span className="ci-muted-label">建议新增分类：</span>
          {audit.proposedNewCategories.map((category) => (
            <span key={category} className="ci-badge-new-cat">
              新增分类 · {category}
            </span>
          ))}
        </div>
      )}

      {audit.issues.length > 0 ? (
        <ul className="ci-audit-list">
          {audit.issues.map((issue, idx) => {
            const sev = severityMeta(issue.severity);
            return (
              <li key={`${issue.repoPath}-${idx}`} className="ci-audit-item">
                <div className="ci-audit-item-head">
                  <span className={`ci-sev-badge ${sev.className}`}>{sev.label}</span>
                  <strong className="ci-audit-title">{issue.title || issue.repoPath}</strong>
                </div>
                <code className="ci-repo-path">{issue.repoPath}</code>
                <p className="ci-audit-reason">{issue.reason}</p>
                {issue.suggestion && <p className="ci-audit-suggestion">建议：{issue.suggestion}</p>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="ci-empty-note">当前未发现需要处理的分类或标签问题。</p>
      )}

      {audit.issues.length > 0 && (
        <div className="ci-card-actions">
          <button type="button" className="ci-btn ci-btn-primary" disabled={disabled} onClick={() => onGenerateFixPlan(audit)}>
            <RiToolsLine className="size-4" aria-hidden="true" />
            <span>生成修复计划</span>
          </button>
        </div>
      )}
    </section>
  );
}
