import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

export interface PanelSplitterProps {
  orientation: 'vertical' | 'horizontal';
  label: string;
  value: number;
  min: number;
  max: number;
  /** Direction multiplier: +1 means dragging right/down increases value; -1 means dragging left/up increases value. */
  direction?: 1 | -1;
  onChange: (nextValue: number) => void;
  onReset: () => void;
  className?: string;
}

function clamp(v: number, min: number, max: number): number {
  const safeMax = Math.max(min, max);
  return Math.max(min, Math.min(safeMax, Math.round(v)));
}

export function PanelSplitter({
  orientation,
  label,
  value,
  min,
  max,
  direction = 1,
  onChange,
  onReset,
  className = '',
}: PanelSplitterProps) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startCoord: number;
    startValue: number;
  } | null>(null);

  useEffect(() => {
    if (!dragging) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = orientation === 'vertical' ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
    };
  }, [dragging, orientation]);

  const endDrag = (el: HTMLDivElement, pointerId: number) => {
    if (dragRef.current?.pointerId !== pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      pointerId: e.pointerId,
      startCoord: orientation === 'vertical' ? e.clientX : e.clientY,
      startValue: value,
    };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const currentCoord = orientation === 'vertical' ? e.clientX : e.clientY;
    const delta = (currentCoord - drag.startCoord) * direction;
    onChange(clamp(drag.startValue + delta, min, max));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 48 : 16;
    if (orientation === 'vertical') {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        onChange(clamp(value + step * direction, min, max));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        onChange(clamp(value - step * direction, min, max));
      }
    } else {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        onChange(clamp(value + step * direction, min, max));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        onChange(clamp(value - step * direction, min, max));
      }
    }
    if (e.key === 'Home' || e.key === 'Enter') {
      e.preventDefault();
      onReset();
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(Math.max(min, max))}
      aria-valuenow={Math.round(value)}
      title={`${label} — Drag to resize · Double-click to reset`}
      className={`ae-splitter is-${orientation} ${dragging ? 'is-dragging' : ''} ${className}`.trim()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => endDrag(e.currentTarget, e.pointerId)}
      onPointerCancel={(e) => endDrag(e.currentTarget, e.pointerId)}
      onLostPointerCapture={(e) => endDrag(e.currentTarget, e.pointerId)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onReset();
      }}
      onKeyDown={handleKeyDown}
    />
  );
}
