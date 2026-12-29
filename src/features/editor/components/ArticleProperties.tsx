import { Switch } from '@components/ui/switch';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  colophonEntries,
  colophonEntryId,
  customColophonCount,
  type EditorColophonGroup,
  type EditorColophonIcon,
  selectExclusiveColophon,
  toggleColophonMark,
} from '../colophon';
import type { ListEdit } from '../document';
import { formatBlogTimestamp } from '../github-publish';
import ViewSwitch from './ViewSwitch';

interface Props {
  data: Record<string, unknown>;
  error?: string;
  colophon: readonly EditorColophonGroup[];
  availableTags?: readonly string[];
  availableCategories?: readonly string[];
  onChange: (key: string, value: unknown) => void;
  onListChange: (key: string, edit: ListEdit) => void;
}

interface SelectListProps {
  name: 'tags' | 'categories';
  value: unknown;
  options: readonly string[];
  onChange: Props['onChange'];
}

function normalizeValues(value: unknown): string[] {
  if (!Array.isArray(value)) return typeof value === 'string' && value.trim() ? [value.trim()] : [];
  return [
    ...new Set(
      value
        .flat()
        .map((item) => String(item).trim())
        .filter(Boolean),
    ),
  ];
}

function SelectListProperty({ name, value, options, onChange }: SelectListProps) {
  const selected = useMemo(() => normalizeValues(value), [value]);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', closeOutside);
    return () => document.removeEventListener('mousedown', closeOutside);
  }, []);

  const allSuggestions = useMemo(() => {
    const merged = new Set<string>([...options, ...selected]);
    const q = query.trim().toLowerCase();
    return [...merged].filter((item) => !q || item.toLowerCase().includes(q));
  }, [options, selected, query]);

  const toggleItem = (item: string) => {
    const next = selected.includes(item) ? selected.filter((v) => v !== item) : [...selected, item];
    onChange(name, next);
  };

  const addFromInput = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const pieces = trimmed
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const next = [...new Set([...selected, ...pieces])];
    onChange(name, next);
    setQuery('');
  };

  const label = name === 'tags' ? '标签' : '分类';
  const placeholder = name === 'tags' ? '选择或输入新标签，回车添加' : '选择或输入新分类，回车添加';

  return (
    <div ref={rootRef} className="editor-field editor-select-field">
      <span>{label}</span>
      <div className="editor-select-box">
        {selected.map((item) => (
          <span key={item} className="editor-select-chip">
            {item}
            <button
              type="button"
              aria-label={`移除 ${item}`}
              onClick={(event) => {
                event.stopPropagation();
                toggleItem(item);
              }}
            >
              ×
            </button>
          </span>
        ))}
        <input
          value={query}
          placeholder={selected.length ? '继续选择或输入…' : placeholder}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              addFromInput();
            } else if (event.key === 'Backspace' && !query && selected.length > 0) {
              toggleItem(selected[selected.length - 1]);
            } else if (event.key === 'Escape') {
              setOpen(false);
            }
          }}
        />
      </div>
      {open && (
        <div className="editor-select-dropdown" role="listbox" aria-multiselectable="true">
          {allSuggestions.map((item) => {
            const active = selected.includes(item);
            return (
              <button
                key={item}
                type="button"
                role="option"
                aria-selected={active}
                className={`editor-select-option ${active ? 'is-selected' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => toggleItem(item)}
              >
                <span>{item}</span>
                {active && <small>✓</small>}
              </button>
            );
          })}
          {query.trim() && !allSuggestions.some((s) => s.toLowerCase() === query.trim().toLowerCase()) && (
            <button
              type="button"
              className="editor-select-option is-create"
              onMouseDown={(event) => event.preventDefault()}
              onClick={addFromInput}
            >
              <span>+ 新建「{query.trim()}」</span>
            </button>
          )}
          {!allSuggestions.length && !query.trim() && <div className="editor-select-empty">暂无可选项，直接输入回车创建</div>}
        </div>
      )}
    </div>
  );
}

function ColophonIcon({ icon }: { icon?: EditorColophonIcon }) {
  if (!icon) return null;
  return (
    <svg
      viewBox={`0 0 ${icon.width} ${icon.height}`}
      aria-hidden="true"
      className="editor-colophon-icon"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: icon bodies come from bundled Iconify sets at build time, never from the article.
      dangerouslySetInnerHTML={{ __html: icon.body }}
    />
  );
}

// Use a CSS.escape-safe sentinel so ViewSwitch's glide indicator reliably tracks returning to default.
const noMark = '__default__';

interface ColophonPropertyProps {
  value: unknown;
  groups: readonly EditorColophonGroup[];
  onEdit: (edit: ListEdit) => void;
}

function ColophonProperty({ value, groups, onEdit }: ColophonPropertyProps) {
  const selected = new Set(colophonEntries(value).map(colophonEntryId));
  const custom = customColophonCount(value, groups);
  return (
    <fieldset className="editor-colophon">
      <legend>落款</legend>
      {groups.map((group) => {
        if (group.exclusive) {
          const current = group.marks.find((mark) => selected.has(mark.id));
          return (
            <div key={group.id} className="editor-colophon-group">
              <span>{group.label}</span>
              <ViewSwitch
                label={group.label}
                value={current?.id ?? noMark}
                onChange={(id) => onEdit(selectExclusiveColophon(value, group, id === noMark ? null : id))}
                options={[
                  {
                    value: noMark,
                    label: group.defaultLabel ? `默认 · ${group.defaultLabel}` : '不标注',
                    ...(group.defaultLabel ? { title: '不写这一组时，博客按站点默认显示' } : {}),
                  },
                  ...group.marks.map((mark) => ({
                    value: mark.id,
                    label: mark.label,
                    title: mark.description,
                    media: <ColophonIcon icon={mark.icon} />,
                  })),
                ]}
              />
              {current?.description && <small>{current.description}</small>}
            </div>
          );
        }
        return (
          <div key={group.id} className="editor-colophon-group">
            <span>{group.label}</span>
            <fieldset className="editor-chips editor-colophon-chips" aria-label={group.label}>
              {group.marks.map((mark) => (
                <button
                  key={mark.id}
                  type="button"
                  aria-pressed={selected.has(mark.id)}
                  title={mark.description}
                  onClick={() => onEdit(toggleColophonMark(value, mark.id))}
                >
                  <ColophonIcon icon={mark.icon} />
                  {mark.label}
                </button>
              ))}
            </fieldset>
          </div>
        );
      })}
      {custom > 0 && <p className="editor-muted">另有 {custom} 个自定义落款保留在源码中，可直接在 YAML 里修改。</p>}
    </fieldset>
  );
}

const textFields = {
  title: { label: '标题', placeholder: '文章标题' },
  date: { label: '发布时间', placeholder: '2026-01-01 12:00:00' },
  cover: { label: '封面网址', placeholder: 'https://…' },
  description: { label: '摘要', placeholder: '显示在文章开头与列表中' },
} as const;

const toggles = {
  draft: { label: '草稿', hint: '构建时不发布这篇文章' },
  catalog: { label: '计入分类统计', hint: '关闭后不计入分类页的分类树与篇数' },
  tocNumbering: { label: '目录编号', hint: '为目录标题自动编号' },
} as const;

export default function ArticleProperties({
  data,
  error,
  colophon,
  availableTags = [],
  availableCategories = [],
  onChange,
  onListChange,
}: Props) {
  const fieldId = useId();
  const updatedVal = typeof data.updated === 'string' ? data.updated : '';
  const textField = (key: keyof typeof textFields) => (
    <label key={key} className="editor-field">
      <span>{textFields[key].label}</span>
      <input
        value={typeof data[key] === 'string' ? data[key] : ''}
        placeholder={textFields[key].placeholder}
        onChange={(event) => onChange(key, event.target.value)}
      />
    </label>
  );

  return (
    <div className="editor-panel-content">
      <p className="editor-muted">与源码中的 YAML 实时同步；发布更新时会自动刷新「更新时间」。</p>
      {error && <p className="editor-error">{error}</p>}
      {textField('title')}
      <div className="editor-field-row editor-field-stack">
        {textField('date')}
        <div className="editor-field">
          <div className="editor-field-label-row">
            <span>更新时间</span>
            <div className="editor-inline-actions">
              <button type="button" onClick={() => onChange('updated', formatBlogTimestamp())}>
                设为当前
              </button>
              {updatedVal && (
                <button type="button" onClick={() => onChange('updated', '')}>
                  清空
                </button>
              )}
            </div>
          </div>
          <input
            value={updatedVal}
            placeholder="更新发布时自动填入当前时间"
            onChange={(event) => onChange('updated', event.target.value)}
          />
        </div>
      </div>
      {textField('description')}
      {textField('cover')}
      <div className="editor-field-row editor-field-stack">
        <SelectListProperty name="tags" value={data.tags} options={availableTags} onChange={onChange} />
        <SelectListProperty name="categories" value={data.categories} options={availableCategories} onChange={onChange} />
      </div>
      {colophon.length > 0 && (
        <ColophonProperty value={data.colophon} groups={colophon} onEdit={(edit) => onListChange('colophon', edit)} />
      )}
      <div className="editor-toggle-group">
        {(Object.keys(toggles) as (keyof typeof toggles)[]).map((key) => (
          <div key={key} className="editor-toggle">
            <label htmlFor={`${fieldId}-${key}`}>
              <strong>{toggles[key].label}</strong>
              <small>{toggles[key].hint}</small>
            </label>
            <Switch
              id={`${fieldId}-${key}`}
              checked={key === 'draft' ? data[key] === true : data[key] !== false}
              onCheckedChange={(checked) => onChange(key, checked)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
