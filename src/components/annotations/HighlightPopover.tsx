import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BookA, Copy, MessageSquarePlus, X } from 'lucide-react';
import { HIGHLIGHT_COLORS } from '@/styles/highlightColors';
import type { HighlightColorId, NormalizedRect } from '@/types/domain';

export interface TextSelectionInfo {
  locatorType: 'cfi' | 'pdf_page';
  locatorValue: string;
  quoteExact: string;
  quotePrefix: string;
  quoteSuffix: string;
  chapterTitle: string | null;
  pageNumber: number | null;
  percentage: number | null;
  x: number;
  y: number;
  selectionRect?: {
    left: number;
    top: number;
    right: number;
    bottom: number;
  };
  rects?: NormalizedRect[];
}

interface HighlightPopoverProps {
  selection: TextSelectionInfo | null;
  onHighlight: (
    color: HighlightColorId,
    noteText: string | null,
    targetSelection?: TextSelectionInfo,
  ) => void;
  onCopy: (text: string) => void;
  onLookupDictionary?: (word: string) => void;
  onClose: () => void;
  onNoteModeChange?: (open: boolean) => void;
  initialNoteOpen?: boolean;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 10;

interface PopoverCoords {
  left: number;
  top: number;
  ready: boolean;
}

function getViewportBounds(): { width: number; height: number; offsetTop: number } {
  if (typeof window === 'undefined') return { width: 1024, height: 768, offsetTop: 0 };
  const vv = window.visualViewport;
  if (vv) {
    return {
      width: vv.width,
      height: vv.height,
      offsetTop: vv.offsetTop,
    };
  }
  return { width: window.innerWidth, height: window.innerHeight, offsetTop: 0 };
}

export function HighlightPopover({
  selection,
  onHighlight,
  onCopy,
  onLookupDictionary,
  onClose,
  onNoteModeChange,
  initialNoteOpen = false,
}: HighlightPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectedColor, setSelectedColor] = useState<HighlightColorId>('amber');
  const [noteOpen, setNoteOpen] = useState(initialNoteOpen);
  const [noteText, setNoteText] = useState('');
  const [frozenSelection, setFrozenSelection] = useState<TextSelectionInfo | null>(null);
  const [coords, setCoords] = useState<PopoverCoords>({ left: 12, top: 72, ready: false });
  const [viewportTick, setViewportTick] = useState(0);

  const activeSelection = noteOpen ? (frozenSelection ?? selection) : selection;

  useEffect(() => {
    onNoteModeChange?.(noteOpen);
  }, [noteOpen, onNoteModeChange]);

  // Recalcula posição quando o teclado virtual do Android/iOS redimensiona o viewport.
  useEffect(() => {
    const vv = window.visualViewport;
    const onViewportChange = () => setViewportTick((t) => t + 1);
    window.addEventListener('resize', onViewportChange);
    vv?.addEventListener('resize', onViewportChange);
    vv?.addEventListener('scroll', onViewportChange);
    return () => {
      window.removeEventListener('resize', onViewportChange);
      vv?.removeEventListener('resize', onViewportChange);
      vv?.removeEventListener('scroll', onViewportChange);
    };
  }, []);

  // Posiciona com coordenadas em estado estável (nunca reaplica visibility: hidden ao digitar!).
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el || !activeSelection) return;

    const box = el.getBoundingClientRect();
    const anchor = activeSelection.selectionRect ?? {
      left: activeSelection.x,
      top: activeSelection.y,
      right: activeSelection.x,
      bottom: activeSelection.y + 18,
    };

    const { width: vw, height: vh, offsetTop } = getViewportBounds();
    const minTop = offsetTop + VIEWPORT_MARGIN;
    const maxBottom = offsetTop + vh - VIEWPORT_MARGIN;

    const idealLeft = (anchor.left + anchor.right) / 2 - box.width / 2;
    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(Math.max(VIEWPORT_MARGIN, vw - box.width - VIEWPORT_MARGIN), idealLeft),
    );

    const topAbove = anchor.top - box.height - ANCHOR_GAP;
    const topBelow = anchor.bottom + ANCHOR_GAP;

    let finalTop: number;
    if (noteOpen) {
      // No modo comentário, prioriza manter "Salvar comentário" 100% visível acima do teclado.
      if (topBelow + box.height <= maxBottom) {
        finalTop = topBelow;
      } else if (topAbove >= minTop) {
        finalTop = topAbove;
      } else {
        finalTop = Math.max(minTop, maxBottom - box.height);
      }
    } else if (topAbove >= minTop) {
      finalTop = topAbove;
    } else if (topBelow + box.height <= maxBottom) {
      finalTop = topBelow;
    } else {
      finalTop = Math.max(minTop, Math.min(Math.max(minTop, maxBottom - box.height), topAbove));
    }

    const nextLeft = Math.round(clampedLeft);
    const nextTop = Math.round(finalTop);
    setCoords((prev) =>
      prev.ready && prev.left === nextLeft && prev.top === nextTop
        ? prev
        : { left: nextLeft, top: nextTop, ready: true },
    );
  }, [activeSelection, noteOpen, viewportTick]);

  const openNoteEditor = () => {
    if (!activeSelection) return;
    if (!noteOpen) {
      // Congela uma cópia da seleção para que a perda de foco/seleção do navegador não feche o campo.
      setFrozenSelection({ ...activeSelection });
      setNoteOpen(true);
      onNoteModeChange?.(true);
      window.requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    } else {
      setNoteOpen(false);
      setNoteText('');
      onNoteModeChange?.(false);
    }
  };

  const resetAndClose = () => {
    setNoteOpen(false);
    setNoteText('');
    setFrozenSelection(null);
    onNoteModeChange?.(false);
    onClose();
  };

  if (!activeSelection) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Opções de seleção de texto"
      onPointerDown={(e) => {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        // Apenas botões de ação mantêm a seleção viva; o botão de comentar congela antes de focar o campo.
        if (!target?.closest('textarea, input, button[data-allow-focus]')) {
          e.preventDefault();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      style={{
        left: `${coords.left}px`,
        top: `${coords.top}px`,
        visibility: coords.ready ? 'visible' : 'hidden',
      }}
      className={`fixed z-50 rounded-[var(--radius-lg)] border border-border bg-bg p-2.5 shadow-xl ${
        noteOpen ? 'w-[min(360px,calc(100vw-24px))]' : 'w-max max-w-[calc(100vw-24px)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex shrink-0 items-center gap-1.5" role="group" aria-label="Cores de grifo">
          {HIGHLIGHT_COLORS.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-label={`Grifar em ${c.label}`}
              title={c.label}
              onClick={() => {
                setSelectedColor(c.id);
                if (!noteOpen) {
                  onHighlight(c.id, null, activeSelection);
                }
              }}
              className={`h-8 w-8 shrink-0 rounded-[var(--radius-pill)] border transition-transform hover:scale-110 ${
                selectedColor === c.id && noteOpen ? 'ring-2 ring-text ring-offset-1' : 'border-border'
              }`}
              style={{ backgroundColor: c.solid }}
            />
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            data-allow-focus="true"
            onPointerDown={() => {
              if (!noteOpen && activeSelection) {
                setFrozenSelection({ ...activeSelection });
                onNoteModeChange?.(true);
              }
            }}
            onClick={openNoteEditor}
            aria-label="Adicionar comentário ao grifo"
            aria-pressed={noteOpen}
            title="Comentar"
            className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] ${
              noteOpen ? 'bg-bg-subtle text-accent-text' : 'text-text hover:bg-bg-subtle'
            }`}
          >
            <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onCopy(activeSelection.quoteExact)}
            aria-label="Copiar texto selecionado"
            title="Copiar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text hover:bg-bg-subtle"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </button>
          {onLookupDictionary && (
            <button
              type="button"
              onClick={() => onLookupDictionary(activeSelection.quoteExact)}
              aria-label="Consultar no dicionário"
              title="Dicionário"
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text hover:bg-bg-subtle"
            >
              <BookA className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Fechar menu de seleção"
            title="Fechar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {noteOpen && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const target = frozenSelection ?? activeSelection;
            const trimmed = noteText.trim();
            onHighlight(selectedColor, trimmed || null, target);
            setNoteOpen(false);
            setNoteText('');
            setFrozenSelection(null);
            onNoteModeChange?.(false);
          }}
          className="mt-2 space-y-2 border-t border-border pt-2"
        >
          <p className="line-clamp-2 rounded-[var(--radius-sm)] bg-bg-subtle px-2 py-1 text-[11px] italic text-text-muted">
            &ldquo;{activeSelection.quoteExact}&rdquo;
          </p>
          <textarea
            ref={textareaRef}
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Escreva um comentário sobre este trecho..."
            aria-label="Texto do comentário"
            className="w-full rounded-[var(--radius-sm)] border border-border bg-bg-elevated p-2 text-xs text-text placeholder:text-text-muted focus:border-accent"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setNoteOpen(false);
                setNoteText('');
                setFrozenSelection(null);
                onNoteModeChange?.(false);
              }}
              className="touch-target rounded-[var(--radius-sm)] px-3 text-xs text-text-muted hover:bg-bg-subtle"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 text-xs font-medium text-on-accent hover:opacity-90"
            >
              Salvar comentário
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
