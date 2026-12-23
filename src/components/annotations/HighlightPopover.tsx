import { useState } from 'react';
import { Copy, MessageSquarePlus, X } from 'lucide-react';
import { HIGHLIGHT_COLORS } from '@/styles/highlightColors';
import type { HighlightColorId } from '@/types/domain';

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
}

interface HighlightPopoverProps {
  selection: TextSelectionInfo | null;
  onHighlight: (color: HighlightColorId, noteText: string | null) => void;
  onCopy: (text: string) => void;
  onClose: () => void;
}

export function HighlightPopover({
  selection,
  onHighlight,
  onCopy,
  onClose,
}: HighlightPopoverProps) {
  const [selectedColor, setSelectedColor] = useState<HighlightColorId>('amber');
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');

  if (!selection) return null;

  const clampedX = Math.max(16, Math.min(window.innerWidth - 310, selection.x - 140));
  const clampedY = Math.max(72, Math.min(window.innerHeight - (noteOpen ? 210 : 96), selection.y - 56));

  return (
    <div
      role="dialog"
      aria-label="Opções de seleção de texto"
      className="fixed z-50 w-[296px] rounded-[var(--radius-lg)] border border-border bg-bg p-2.5 shadow-xl"
      style={{ left: `${clampedX}px`, top: `${clampedY}px` }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5" role="group" aria-label="Cores de grifo">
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
              className={`h-7 w-7 rounded-[var(--radius-pill)] border transition-transform hover:scale-110 ${
                selectedColor === c.id && noteOpen ? 'ring-2 ring-text ring-offset-1' : 'border-border'
              }`}
              style={{ backgroundColor: c.solid }}
            />
          ))}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setNoteOpen((v) => !v)}
            aria-label="Adicionar nota ao grifo"
            title="Nota"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text hover:bg-bg-subtle"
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
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle"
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
            rows={2}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder="Escreva uma nota sobre este trecho..."
            autoFocus
            className="w-full rounded-[var(--radius-sm)] border border-border bg-bg-elevated p-2 text-xs text-text"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setNoteOpen(false)}
              className="rounded-[var(--radius-sm)] px-2.5 py-1 text-xs text-text-muted hover:bg-bg-subtle"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-[var(--radius-sm)] bg-accent-solid px-3 py-1 text-xs font-medium text-on-accent"
            >
              Salvar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
