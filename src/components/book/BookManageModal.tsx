import { useEffect, useState } from 'react';
import { FolderPlus, Heart, Trash2, X } from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { CoverImage } from './CoverImage';
import type { BookItem, CollectionWithCount, MediaType } from '@/types/domain';

interface BookManageModalProps {
  book: BookItem | null;
  onClose: () => void;
  onChanged: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BookManageModal({ book, onClose, onChanged }: BookManageModalProps) {
  const { isTauri, showToast, bumpLibrary } = useAppStore();
  const [collections, setCollections] = useState<CollectionWithCount[]>([]);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [isFavorite, setIsFavorite] = useState(false);
  const [mediaType, setMediaType] = useState<MediaType>('book');

  useEffect(() => {
    if (!book || !isTauri) return;
    let active = true;
    Promise.all([tauriApi.listCollections(), tauriApi.getBookCollections(book.id)])
      .then(([cols, ids]) => {
        if (!active) return;
        setCollections(cols);
        setMemberIds(ids);
        setIsFavorite(book.isFavorite);
        setMediaType(book.mediaType);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [book, isTauri]);

  useEffect(() => {
    if (!book) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [book, onClose]);

  if (!book) return null;

  const handleToggleFav = async () => {
    const next = await tauriApi.toggleFavorite(book.id);
    setIsFavorite(next);
    bumpLibrary();
    onChanged();
  };

  const handleChangeMedia = async (next: MediaType) => {
    await tauriApi.updateBookMediaType(book.id, next);
    setMediaType(next);
    bumpLibrary();
    onChanged();
  };

  const handleToggleCollection = async (colId: string) => {
    if (memberIds.includes(colId)) {
      await tauriApi.removeBookFromCollection(colId, book.id);
      setMemberIds((prev) => prev.filter((id) => id !== colId));
    } else {
      await tauriApi.addBookToCollection(colId, book.id);
      setMemberIds((prev) => [...prev, colId]);
    }
    bumpLibrary();
    onChanged();
  };

  const handleRemove = async () => {
    const removedBook = book;
    await tauriApi.softDeleteBook(removedBook.id);
    onClose();
    bumpLibrary();
    onChanged();
    showToast({
      message: `"${removedBook.title}" removido da biblioteca (arquivo original intacto).`,
      undoLabel: 'Desfazer',
      onUndo: () => {
        void tauriApi.restoreBook(removedBook.id).then(() => {
          bumpLibrary();
          onChanged();
        });
      },
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="book-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-[var(--radius-lg)] border border-border bg-bg p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-5 sm:flex-row">
            <div className="mx-auto aspect-[2/3] w-36 shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-border sm:mx-0">
              <CoverImage book={book} size="detail" />
            </div>

            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h2 id="book-modal-title" className="text-xl font-semibold text-text">
                  {book.title}
                </h2>
                <p className="text-sm text-text-muted">
                  {book.author ?? 'Autor desconhecido'}
                  {book.series ? ` · ${book.series}${book.seriesIndex ? ` #${book.seriesIndex}` : ''}` : ''}
                </p>
                <p className="mt-1 text-xs text-text-muted">
                  {book.format.toUpperCase()} · {formatSize(book.fileSize)}
                  {book.language ? ` · ${book.language}` : ''}
                  {book.publishedYear ? ` · ${book.publishedYear}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleFav()}
                  aria-pressed={isFavorite}
                  className={`touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] px-3.5 py-2 text-sm font-medium ${
                    isFavorite
                      ? 'bg-accent-solid text-on-accent'
                      : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                  }`}
                >
                  <Heart
                    className={`h-4 w-4 ${isFavorite ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                  {isFavorite ? 'Favorito' : 'Favoritar'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleRemove()}
                  className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3.5 py-2 text-sm font-medium text-danger hover:bg-bg-subtle"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Remover da biblioteca
                </button>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-medium text-text-muted">Classificação</p>
                <div className="flex flex-wrap gap-2">
                  {(['book', 'comic', 'manga'] as MediaType[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => void handleChangeMedia(m)}
                      aria-pressed={mediaType === m}
                      className={`touch-target rounded-[var(--radius-pill)] px-3 py-1.5 text-xs font-medium ${
                        mediaType === m
                          ? 'bg-bg-subtle text-accent-text ring-1 ring-inset ring-border'
                          : 'border border-border bg-bg hover:bg-bg-subtle'
                      }`}
                    >
                      {m === 'book' ? 'Livro' : m === 'comic' ? 'HQ' : 'Mangá'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes da obra"
            className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {book.description && (
          <div className="mt-5 border-t border-border pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Sinopse</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-text">{book.description}</p>
          </div>
        )}

        <div className="mt-5 border-t border-border pt-4">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            Coleções
          </h3>
          {collections.length === 0 ? (
            <p className="mt-2 text-xs text-text-muted">
              Crie coleções na aba Coleções para organizar suas obras.
            </p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {collections.map((col) => {
                const active = memberIds.includes(col.id);
                return (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => void handleToggleCollection(col.id)}
                    aria-pressed={active}
                    className={`touch-target rounded-[var(--radius-pill)] px-3 py-1.5 text-xs font-medium ${
                      active
                        ? 'bg-accent-solid text-on-accent'
                        : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                    }`}
                  >
                    {col.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <p className="mt-5 rounded-[var(--radius-sm)] bg-bg-elevated px-3 py-2 text-xs text-text-muted">
          O leitor completo em tela cheia, avaliação (1–5 estrelas) e resenha escrita serão
          adicionados na <strong>Fase 2</strong>. O arquivo original nunca é alterado:{' '}
          <span className="break-all font-mono">{book.sourceUri}</span>
        </p>
      </div>
    </div>
  );
}
