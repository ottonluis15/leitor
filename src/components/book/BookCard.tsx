import { AlertTriangle, Heart } from 'lucide-react';
import { CoverImage } from './CoverImage';
import type { BookItem } from '@/types/domain';

interface BookCardProps {
  book: BookItem;
  onOpen: (book: BookItem) => void;
  onToggleFavorite: (book: BookItem) => void;
}

export function BookCard({ book, onOpen, onToggleFavorite }: BookCardProps) {
  const pct = Math.round(book.progressPct);

  return (
    <article className="group flex flex-col">
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-[var(--radius-md)] border border-border bg-bg-elevated transition-transform duration-150 group-hover:-translate-y-0.5">
        <button
          type="button"
          onClick={() => onOpen(book)}
          aria-label={`Abrir detalhes de ${book.title}`}
          className="block h-full w-full text-left focus-visible:outline-offset-[-2px]"
        >
          <CoverImage book={book} size="thumb" />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(book);
          }}
          aria-label={book.isFavorite ? `Remover ${book.title} dos favoritos` : `Favoritar ${book.title}`}
          aria-pressed={book.isFavorite}
          className="touch-target absolute right-1 top-1 inline-flex items-center justify-center rounded-[var(--radius-pill)] bg-bg/85 text-text backdrop-blur transition-colors hover:bg-bg"
        >
          <Heart
            className={`h-4 w-4 ${book.isFavorite ? 'fill-[var(--accent)] text-accent' : 'text-text-muted'}`}
            aria-hidden="true"
          />
        </button>

        {book.fileStatus === 'missing' && (
          <span
            title="Arquivo original não encontrado"
            className="absolute bottom-3 left-2 inline-flex items-center gap-1 rounded-[var(--radius-sm)] bg-bg/90 px-2 py-0.5 text-[11px] font-medium text-warning"
          >
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            Ausente
          </span>
        )}

        {pct > 0 && (
          <div
            className="absolute inset-x-0 bottom-0 h-1.5 bg-bg/70"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Progresso de leitura: ${pct}%`}
          >
            <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => onOpen(book)}
        className="mt-2 min-w-0 text-left focus-visible:rounded-[4px]"
      >
        <h3 className="truncate text-sm font-medium text-text">{book.title}</h3>
        <p className="truncate text-xs text-text-muted">
          {book.author ?? book.format.toUpperCase()}
          {pct > 0 ? ` · ${pct}%` : ''}
        </p>
      </button>
    </article>
  );
}
