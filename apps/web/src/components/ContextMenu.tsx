import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ContextMenuEntry =
  | { kind: 'sep' }
  | { kind: 'label'; label: string }
  | { kind: 'item'; label: string; shortcut?: string; disabled?: boolean; checked?: boolean; onClick: () => void };

interface Props {
  x: number;
  y: number;
  entries: ContextMenuEntry[];
  onClose: () => void;
  label?: string;
}

/** Right-click menu at the pointer, styled like the menu bar dropdowns. Closes on outside click, Escape, scroll or blur. */
export function ContextMenu({ x, y, entries, onClose, label = 'Context menu' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  // Keep the whole menu on screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - height - 4)),
    });
    el.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [x, y]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('blur', onClose);
    window.addEventListener('wheel', onClose, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('wheel', onClose);
    };
  }, [onClose]);

  const moveFocus = (step: number) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
    if (!buttons.length) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length]!.focus();
  };

  return (
    <div
      ref={ref}
      className="ae-menu-dropdown"
      role="menu"
      aria-label={label}
      style={{ left: pos.left, top: pos.top, zIndex: 160 }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          moveFocus(e.key === 'ArrowDown' ? 1 : -1);
        } else if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Tab') {
          // Menu has focus: don't let editor shortcuts fire underneath it.
          e.stopPropagation();
        }
      }}
    >
      {entries.map((entry, idx) => {
        if (entry.kind === 'sep') return <div key={`sep-${idx}`} className="ae-menu-sep" role="separator" />;
        if (entry.kind === 'label') {
          return (
            <div key={`lbl-${idx}`} className="ae-menu-section-label">
              {entry.label}
            </div>
          );
        }
        return (
          <button
            key={`${entry.label}-${idx}`}
            type="button"
            role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
            aria-checked={entry.checked}
            className="ae-menu-item"
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.onClick();
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {entry.checked !== undefined && (
                <span aria-hidden="true" style={{ width: 12, textAlign: 'center', opacity: entry.checked ? 1 : 0 }}>
                  ✓
                </span>
              )}
              <span>{entry.label}</span>
            </span>
            {entry.shortcut && <span className="ae-menu-shortcut wm-mono">{entry.shortcut}</span>}
          </button>
        );
      })}
    </div>
  );
}
