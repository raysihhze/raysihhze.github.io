import { type CSSProperties, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { SlashCommandItem } from '../slash-commands';
import EditorIcon from './EditorIcon';

export interface SlashMenuPosition {
  left: number;
  top: number;
  bottom: number;
}

interface SlashCommandMenuProps {
  items: readonly SlashCommandItem[];
  activeIndex: number;
  position: SlashMenuPosition;
  onSelect: (item: SlashCommandItem) => void;
  onHoverIndex: (index: number) => void;
}

const MENU_WIDTH = 308;
const MENU_MAX_HEIGHT = 248;
const FLIP_THRESHOLD = 268;
const VIEWPORT_PADDING = 12;
const CURSOR_GAP = 6;

function computeMenuStyle(position: SlashMenuPosition): CSSProperties {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - MENU_WIDTH - VIEWPORT_PADDING);
  const left = Math.min(Math.max(VIEWPORT_PADDING, position.left), maxLeft);
  const spaceBelow = viewportHeight - position.bottom;

  if (spaceBelow < FLIP_THRESHOLD && position.top > spaceBelow) {
    return {
      left,
      bottom: Math.max(VIEWPORT_PADDING, viewportHeight - position.top + CURSOR_GAP),
      maxHeight: Math.min(MENU_MAX_HEIGHT, Math.max(150, position.top - VIEWPORT_PADDING - CURSOR_GAP)),
    };
  }

  return {
    left,
    top: Math.max(VIEWPORT_PADDING, position.bottom + CURSOR_GAP),
    maxHeight: Math.min(MENU_MAX_HEIGHT, Math.max(150, spaceBelow - VIEWPORT_PADDING - CURSOR_GAP)),
  };
}

export default function SlashCommandMenu({ items, activeIndex, position, onSelect, onHoverIndex }: SlashCommandMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-slash-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (typeof document === 'undefined') return null;

  const uniqueCategories = new Set(items.map((item) => item.category));
  const showGroupHeaders = uniqueCategories.size > 1;
  const style = computeMenuStyle(position);

  return createPortal(
    <div className="editor-slash-menu" role="listbox" aria-label="插入 Markdown 语法" style={style}>
      <div ref={listRef} className="editor-slash-list">
        {items.length === 0 ? (
          <div className="editor-slash-empty">没有匹配的语法</div>
        ) : (
          items.map((item, index) => {
            const isActive = index === activeIndex;
            const showHeader = showGroupHeaders && (index === 0 || items[index - 1]?.category !== item.category);
            return (
              <div key={item.id}>
                {showHeader && <div className="editor-slash-group">{item.category}</div>}
                <button
                  type="button"
                  role="option"
                  data-slash-index={index}
                  aria-selected={isActive}
                  className={isActive ? 'editor-slash-item is-active' : 'editor-slash-item'}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => onHoverIndex(index)}
                  onClick={() => onSelect(item)}
                >
                  <span className="editor-slash-icon">
                    <EditorIcon name={item.id} />
                  </span>
                  <span className="editor-slash-copy">
                    <span className="editor-slash-label">{item.label}</span>
                    <span className="editor-slash-desc">{item.description}</span>
                  </span>
                  {item.hint && <kbd className="editor-slash-hint">{item.hint}</kbd>}
                </button>
              </div>
            );
          })
        )}
      </div>
      <div className="editor-slash-footer" aria-hidden="true">
        ↑↓ / 滚轮选择 · 支持拼音缩写 · Enter 插入 · Esc 关闭
      </div>
    </div>,
    document.body,
  );
}
