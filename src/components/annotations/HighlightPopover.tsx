import { useLayoutEffect, useRef, useState } from 'react';
import { Copy, MessageSquarePlus, X } from 'lucide-react';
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
  onHighlight: (color: HighlightColorId, noteText: string | null) => void;
  onCopy: (text: string) => void;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 10;

export function HighlightPopover({
  selection,
  onHighlight,
  onCopy,
  onClose,
}: HighlightPopoverProps) {
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [selectedColor, setSelectedColor] = useState<HighlightColorId>('amber');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');

  // Posiciona diretamente via DOM após medir tamanho real (sem corte nas bordas e sem loop de re-render).
  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el || !selection) return;

    const box = el.getBoundingClientRect();
    const anchor = selection.selectionRect ?? {
      left: selection.x,
      top: selection.y,
      right: selection.x,
      bottom: selection.y + 18,
    };

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const idealLeft = (anchor.left + anchor.right) / 2 - box.width / 2;
    const clampedLeft = Math.max(
      VIEWPORT_MARGIN,
      Math.min(Math.max(VIEWPORT_MARGIN, vw - box.width - VIEWPORT_MARGIN), idealLeft),
    );

    const topAbove = anchor.top - box.height - ANCHOR_GAP;
    const topBelow = anchor.bottom + ANCHOR_GAP;

    let finalTop: number;
    if (topAbove >= VIEWPORT_MARGIN) {
      finalTop = topAbove;
    } else if (topBelow + box.height <= vh - VIEWPORT_MARGIN) {
      finalTop = topBelow;
    } else {
      finalTop = Math.max(
        VIEWPORT_MARGIN,
        Math.min(Math.max(VIEWPORT_MARGIN, vh - box.height - VIEWPORT_MARGIN), topAbove),
      );
    }

    el.style.left = `${Math.round(clampedLeft)}px`;
    el.style.top = `${Math.round(finalTop)}px`;
    el.style.visibility = 'visible';
  }, [selection, noteOpen]);

  if (!selection) return null;

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Opções de seleção de texto"
      onPointerDown={(e) => {
        // Mantém a seleção de texto viva ao tocar nos botões de cor/nota/copiar.
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        if (!target?.closest('textarea, input')) {
          e.preventDefault();
        }
      }}
      onClick={(e) => e.stopPropagation()}
      style={{ left: '12px', top: '72px', visibility: 'hidden' }}
      className={`fixed z-50 rounded-[var(--radius-lg)] border border-border bg-bg p-2 shadow-xl ${
        noteOpen ? 'w-[min(340px,calc(100vw-24px))]' : 'w-max max-w-[calc(100vw-24px)]'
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
                  onHighlight(c.id, null);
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
            onClick={() => setNoteOpen((v) => !v)}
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
            onClick={() => onCopy(selection.quoteExact)}
            aria-label="Copiar texto selecionado"
            title="Copiar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text hover:bg-bg-subtle"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setNoteOpen(false);
              setNoteText('');
              onClose();
            }}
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
            onHighlight(selectedColor, noteText.trim() || null);
            setNoteOpen(false);
            setNoteText('');
          }}
          className="mt-2 space-y-2 border-t border-border pt-2"
        >
          <textarea
            rows={3}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Escreva um comentário sobre este trecho..."
            autoFocus
            className="w-full rounded-[var(--radius-sm)] border border-border bg-bg-elevated p-2 text-xs text-text placeholder:text-text-muted"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNoteOpen(false)}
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
