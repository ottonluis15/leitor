import { AlertTriangle, Heart } from 'lucide-react';
import { CoverImage } from './CoverImage';
import type { BookItem } from '@/types/domain';

interface BookRowProps {
  book: BookItem;
  onOpen: (book: BookItem) => void;
  onToggleFavorite: (book: BookItem) => void;
}

const MEDIA_LABELS: Record<BookItem['mediaType'], string> = {
  book: 'Livro',
  comic: 'HQ',
  manga: 'Mangá',
};

export function BookRow({ book, onOpen, onToggleFavorite }: BookRowProps) {
  const pct = Math.round(book.progressPct);

  return (
    <div className="flex items-center gap-3 rounded-[var(--radius-md)] border border-border bg-bg-elevated p-2 transition-colors hover:bg-bg-subtle">
      <button
        type="button"
        onClick={() => onOpen(book)}
        aria-label={`Abrir detalhes de ${book.title}`}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        <div className="h-16 w-11 shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-border">
          <CoverImage book={book} size="thumb" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-text">{book.title}</h3>
            {book.fileStatus === 'missing' && (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-label="Arquivo ausente" />
            )}
          </div>
          <p className="truncate text-xs text-text-muted">
            {book.author ?? 'Autor desconhecido'} · {MEDIA_LABELS[book.mediaType]} ·{' '}
            {book.format.toUpperCase()}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1.5 w-24 overflow-hidden rounded-[var(--radius-pill)] bg-bg-subtle">
              <div className="h-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
            <span className="text-xs text-text-muted">{pct}%</span>
          </div>
        </div>
      </button>

      <button
        type="button"
        onClick={() => onToggleFavorite(book)}
        aria-label={book.isFavorite ? `Remover ${book.title} dos favoritos` : `Favoritar ${book.title}`}
        aria-pressed={book.isFavorite}
        className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-pill)] hover:bg-bg"
      >
        <Heart
          className={`h-4 w-4 ${book.isFavorite ? 'fill-[var(--accent)] text-accent' : 'text-text-muted'}`}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
