import { useState } from 'react';
import { BookOpen } from 'lucide-react';
import { buildCoverUrl } from '@/services/bookProtocol';
import type { BookItem, CoverSize } from '@/types/domain';

interface CoverImageProps {
  book: BookItem;
  size?: CoverSize;
  className?: string;
}

export function CoverImage({ book, size = 'thumb', className = '' }: CoverImageProps) {
  const coverKey = `${book.id}:${book.coverHash ?? ''}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const hasCover = Boolean(book.coverHash) && failedKey !== coverKey;

  if (hasCover) {
    return (
      <img
        src={buildCoverUrl(book.id, size, undefined, book.coverHash)}
        alt={`Capa de ${book.title}`}
        loading="lazy"
        decoding="async"
        onError={() => setFailedKey(coverKey)}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }

  return (
    <div
      className={`flex h-full w-full flex-col justify-between bg-bg-subtle p-3 text-text ${className}`}
    >
      <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-text-muted">
        <span>{book.format}</span>
        <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      </div>
      <div className="my-auto py-2">
        <p className="line-clamp-4 font-serif text-sm font-semibold leading-snug">{book.title}</p>
        {book.author && (
          <p className="mt-1 line-clamp-2 text-xs text-text-muted">{book.author}</p>
        )}
      </div>
      <div className="h-1 w-8 rounded-[var(--radius-pill)] bg-accent" aria-hidden="true" />
    </div>
  );
}
