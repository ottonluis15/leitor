import { useRef, useState, type PointerEvent } from 'react';
import {
  Check,
  Eraser,
  GripVertical,
  Highlighter,
  PenLine,
  Redo2,
  Undo2,
} from 'lucide-react';
import { HIGHLIGHT_COLORS } from '@/styles/highlightColors';

export type DrawingTool = 'pen' | 'highlighter' | 'eraser';

interface DrawingToolbarProps {
  tool: DrawingTool;
  color: string;
  canUndo: boolean;
  canRedo: boolean;
  onToolChange: (tool: DrawingTool) => void;
  onColorChange: (color: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDone: () => void;
}

/** Barra flutuante e móvel (arrastável), visível apenas no modo de desenho livre. */
export function DrawingToolbar({
  tool,
  color,
  canUndo,
  canRedo,
  onToolChange,
  onColorChange,
  onUndo,
  onRedo,
  onDone,
}: DrawingToolbarProps) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragOrigin = useRef<{ startX: number; startY: number; baseX: number; baseY: number } | null>(
    null,
  );
  const barRef = useRef<HTMLDivElement | null>(null);

  const handleDragStart = (e: PointerEvent<HTMLButtonElement>) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOrigin.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseX: rect.left,
      baseY: rect.top,
    };
  };

  const handleDragMove = (e: PointerEvent<HTMLButtonElement>) => {
    const origin = dragOrigin.current;
    if (!origin) return;
    const nextX = Math.max(
      8,
      Math.min(window.innerWidth - 320, origin.baseX + (e.clientX - origin.startX)),
    );
    const nextY = Math.max(
      8,
      Math.min(window.innerHeight - 64, origin.baseY + (e.clientY - origin.startY)),
    );
    setPos({ x: nextX, y: nextY });
  };

  const handleDragEnd = () => {
    dragOrigin.current = null;
  };

  const positionStyle = pos
    ? { left: `${pos.x}px`, top: `${pos.y}px`, transform: 'none' }
    : undefined;

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Ferramentas de desenho livre"
      style={positionStyle}
      className={`fixed z-50 flex flex-wrap items-center gap-1 rounded-[var(--radius-lg)] border border-border bg-bg-elevated/95 p-1.5 shadow-xl backdrop-blur ${
        pos ? '' : 'bottom-24 left-1/2 -translate-x-1/2'
      }`}
    >
      <button
        type="button"
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        aria-label="Arrastar barra de desenho"
        title="Arrastar barra"
        className="touch-target inline-flex cursor-grab items-center justify-center rounded-[var(--radius-sm)] text-text-muted active:cursor-grabbing"
      >
        <GripVertical className="h-4 w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={() => onToolChange('pen')}
        aria-label="Caneta"
        aria-pressed={tool === 'pen'}
        title="Caneta"
        className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] ${
          tool === 'pen' ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
        }`}
      >
        <PenLine className="h-4 w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={() => onToolChange('highlighter')}
        aria-label="Marca-texto"
        aria-pressed={tool === 'highlighter'}
        title="Marca-texto"
        className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] ${
          tool === 'highlighter' ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
        }`}
      >
        <Highlighter className="h-4 w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={() => onToolChange('eraser')}
        aria-label="Borracha"
        aria-pressed={tool === 'eraser'}
        title="Borracha"
        className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] ${
          tool === 'eraser' ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
        }`}
      >
        <Eraser className="h-4 w-4" aria-hidden="true" />
      </button>

      <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />

      <div className="flex items-center gap-1" role="group" aria-label="Cor do traço">
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-label={`Cor ${c.label}`}
            title={c.label}
            onClick={() => onColorChange(c.solid)}
            className={`h-6 w-6 rounded-[var(--radius-pill)] border border-border ${
              color === c.solid ? 'ring-2 ring-text ring-offset-1' : ''
            }`}
            style={{ backgroundColor: c.solid }}
          />
        ))}
      </div>

      <span className="mx-1 h-5 w-px bg-border" aria-hidden="true" />

      <button
        type="button"
        onClick={onUndo}
        disabled={!canUndo}
        aria-label="Desfazer traço"
        title="Desfazer (Ctrl+Z)"
        className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle disabled:opacity-35"
      >
        <Undo2 className="h-4 w-4" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onRedo}
        disabled={!canRedo}
        aria-label="Refazer traço"
        title="Refazer (Ctrl+Y)"
        className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle disabled:opacity-35"
      >
        <Redo2 className="h-4 w-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        onClick={onDone}
        aria-label="Concluir desenho"
        className="touch-target ml-1 inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-medium text-on-accent"
      >
        <Check className="h-4 w-4" aria-hidden="true" />
        Concluir
      </button>
    </div>
  );
}
