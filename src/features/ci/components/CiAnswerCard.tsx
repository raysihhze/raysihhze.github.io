import type { ReactNode } from 'react';
import { RiArticleLine, RiChatQuoteLine } from 'react-icons/ri';
import type { CiQaResult } from '../types';

interface CiAnswerCardProps {
  result: CiQaResult;
}

function isSafeHref(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = pattern.exec(text);
  let idx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={`${keyPrefix}-c-${idx}`} className="ci-inline-code">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`${keyPrefix}-b-${idx}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        const external = /^https?:\/\//.test(linkMatch[2]);
        nodes.push(
          <a
            key={`${keyPrefix}-a-${idx}`}
            href={linkMatch[2]}
            className="ci-answer-link"
            target={external ? '_blank' : undefined}
            rel={external ? 'noreferrer' : undefined}
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
    idx += 1;
    match = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderSafeMarkdown(markdown: string): ReactNode[] {
  const blocks: ReactNode[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={`pre-${i}`} className="ci-answer-pre">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        <h4 key={`h-${i}`} className="ci-answer-heading">
          {renderInline(headingMatch[2], `h-${i}`)}
        </h4>,
      );
      i += 1;
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: ReactNode[] = [];
      const start = i;
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(<li key={`li-${i}`}>{renderInline(lines[i].trim().replace(/^[-*+]\s+/, ''), `li-${i}`)}</li>);
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${start}`} className="ci-answer-list">
          {items}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: ReactNode[] = [];
      const start = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(<li key={`oli-${i}`}>{renderInline(lines[i].trim().replace(/^\d+\.\s+/, ''), `oli-${i}`)}</li>);
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${start}`} className="ci-answer-list is-ordered">
          {items}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [];
    const start = i;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${start}`} className="ci-answer-para">
        {renderInline(paraLines.join(' '), `p-${start}`)}
      </p>,
    );
  }

  return blocks;
}

export default function CiAnswerCard({ result }: CiAnswerCardProps) {
  return (
    <section className="ci-card ci-answer-card" aria-label="文章问答结果">
      <div className="ci-card-head">
        <div className="ci-card-title-row">
          <RiChatQuoteLine className="size-4 shrink-0" aria-hidden="true" />
          <h3>文章问答</h3>
        </div>
        {result.citations.length > 0 && <span className="ci-pill-meta">引用 {result.citations.length} 篇</span>}
      </div>

      <div className="ci-answer-body">{renderSafeMarkdown(result.answer)}</div>

      {result.citations.length > 0 && (
        <div className="ci-citations">
          {result.citations.map((citation) => {
            const href = citation.url && isSafeHref(citation.url) ? citation.url : `/post/${encodeURIComponent(citation.link)}`;
            return (
              <a key={`${citation.link}-${href}`} href={href} className="ci-citation-pill">
                <RiArticleLine className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{citation.title}</span>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
