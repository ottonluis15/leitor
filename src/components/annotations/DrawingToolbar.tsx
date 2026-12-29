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
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { HIGHLIGHT_COLORS } from '@/styles/highlightColors';
import type { StabilizerLevel } from './strokeSmoothing';

export type DrawingTool = 'pen' | 'highlighter' | 'eraser';

interface DrawingToolbarProps {
  tool: DrawingTool;
  color: string;
  widthScale: number;
  stabilizer: StabilizerLevel;
  canUndo: boolean;
  canRedo: boolean;
  onToolChange: (tool: DrawingTool) => void;
  onColorChange: (color: string) => void;
  onWidthScaleChange: (scale: number) => void;
  onStabilizerChange: (level: StabilizerLevel) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDone: () => void;
}

const WIDTH_PRESETS = [
  { scale: 0.65, label: 'Fino', dotPx: 6 },
  { scale: 1.0, label: 'Médio', dotPx: 10 },
  { scale: 1.65, label: 'Grosso', dotPx: 15 },
];

const STABILIZER_OPTIONS: Array<{ id: StabilizerLevel; label: string }> = [
  { id: 'off', label: 'Livre' },
  { id: 'smooth', label: 'Suave' },
  { id: 'strong', label: 'Forte' },
];

/** Barra flutuante e móvel (arrastável), visível apenas no modo de desenho livre. */
export function DrawingToolbar({
  tool,
  color,
  widthScale,
  stabilizer,
  canUndo,
  canRedo,
  onToolChange,
  onColorChange,
  onWidthScaleChange,
  onStabilizerChange,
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
    const width = barRef.current?.offsetWidth ?? 320;
    const height = barRef.current?.offsetHeight ?? 56;
    const nextX = Math.max(
      8,
      Math.min(Math.max(8, window.innerWidth - width - 8), origin.baseX + (e.clientX - origin.startX)),
    );
    const nextY = Math.max(
      8,
      Math.min(Math.max(8, window.innerHeight - height - 8), origin.baseY + (e.clientY - origin.startY)),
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
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={`fixed z-50 flex max-w-[calc(100vw-16px)] flex-wrap items-center justify-center gap-1 rounded-[var(--radius-lg)] border border-border bg-bg-elevated/95 p-1.5 shadow-xl backdrop-blur ${
        pos ? '' : 'bottom-16 left-1/2 -translate-x-1/2'
      }`}
    >
      <ActionTooltip label="Arrastar barra">
        <button
          type="button"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          aria-label="Arrastar barra de desenho"
          className="touch-target inline-flex cursor-grab items-center justify-center rounded-[var(--radius-sm)] text-text-muted active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
      </ActionTooltip>

      <ActionTooltip label="Caneta">
        <button
          type="button"
          onClick={() => onToolChange('pen')}
          aria-label="Caneta"
          aria-pressed={tool === 'pen'}
          className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
            tool === 'pen' ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
          }`}
        >
          <PenLine className="h-4 w-4" aria-hidden="true" />
        </button>
      </ActionTooltip>

      <ActionTooltip label="Marca-texto">
        <button
          type="button"
          onClick={() => onToolChange('highlighter')}
          aria-label="Marca-texto"
          aria-pressed={tool === 'highlighter'}
          className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
            tool === 'highlighter' ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
          }`}
        >
          <Highlighter className="h-4 w-4" aria-hidden="true" />
        </button>
      </ActionTooltip>

      <ActionTooltip label="Borracha">
        <button
          type="button"
          onClick={() => onToolChange('eraser')}
          aria-label="Borracha"
          aria-pressed={tool === 'eraser'}
          className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
            tool === 'eraser' ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
          }`}
        >
          <Eraser className="h-4 w-4" aria-hidden="true" />
        </button>
      </ActionTooltip>

      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />

      <div className="flex items-center gap-1" role="group" aria-label="Cor do traço">
        {HIGHLIGHT_COLORS.map((c) => (
          <ActionTooltip key={c.id} label={`Cor ${c.label}`}>
            <button
              type="button"
              aria-label={`Cor ${c.label}`}
              onClick={() => onColorChange(c.solid)}
              className={`h-6 w-6 rounded-[var(--radius-pill)] border border-border ${
                color === c.solid ? 'ring-2 ring-text ring-offset-1' : ''
              }`}
              style={{ backgroundColor: c.solid }}
            />
          </ActionTooltip>
        ))}
      </div>

      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />

      <div className="flex items-center gap-0.5" role="group" aria-label="Espessura do traço">
        {WIDTH_PRESETS.map((preset) => {
          const active = Math.abs(widthScale - preset.scale) < 0.05;
          return (
            <ActionTooltip key={preset.label} label={`Espessura ${preset.label}`}>
              <button
                type="button"
                aria-label={`Espessura ${preset.label}`}
                aria-pressed={active}
                onClick={() => onWidthScaleChange(preset.scale)}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
                  active ? 'bg-bg-subtle ring-1 ring-inset ring-accent/50' : 'hover:bg-bg-subtle'
                }`}
              >
                <span
                  className="rounded-full bg-text"
                  style={{ width: `${preset.dotPx}px`, height: `${preset.dotPx}px` }}
                />
              </button>
            </ActionTooltip>
          );
        })}
      </div>

      <div className="flex items-center gap-0.5" role="group" aria-label="Estabilização do traço">
        {STABILIZER_OPTIONS.map((opt) => (
          <ActionTooltip key={opt.id} label={`Estabilizador ${opt.label}`}>
            <button
              type="button"
              aria-pressed={stabilizer === opt.id}
              onClick={() => onStabilizerChange(opt.id)}
              className={`rounded-[var(--radius-sm)] px-2 py-1 text-[11px] font-medium transition-colors duration-150 ${
                stabilizer === opt.id
                  ? 'bg-bg-subtle text-accent-text ring-1 ring-inset ring-accent/40'
                  : 'text-text-muted hover:bg-bg-subtle hover:text-text'
              }`}
            >
              {opt.label}
            </button>
          </ActionTooltip>
        ))}
      </div>

      <span className="mx-0.5 h-5 w-px bg-border" aria-hidden="true" />

      <ActionTooltip label="Desfazer" shortcut="Ctrl+Z">
        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Desfazer traço"
          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle disabled:opacity-35"
        >
          <Undo2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </ActionTooltip>
      <ActionTooltip label="Refazer" shortcut="Ctrl+Y">
        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Refazer traço"
          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle disabled:opacity-35"
        >
          <Redo2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </ActionTooltip>

      <ActionTooltip label="Concluir desenho" shortcut="Esc">
        <button
          type="button"
          onClick={onDone}
          aria-label="Concluir desenho"
          className="touch-target ml-1 inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-medium text-on-accent"
        >
          <Check className="h-4 w-4" aria-hidden="true" />
          Concluir
        </button>
      </ActionTooltip>
    </div>
  );
}
