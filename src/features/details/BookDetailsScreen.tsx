import { useCallback, useEffect, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  Download,
  FolderPlus,
  FolderSearch,
  Heart,
  Highlighter,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { getHighlightColor } from '@/styles/highlightColors';
import { CoverImage } from '@/components/book/CoverImage';
import { StarRating } from '@/components/book/StarRating';
import { DrawingPreview } from '@/components/annotations/DrawingPreview';
import { ErrorState } from '@/components/common/ErrorState';
import type { AnnotationItem, BookDetails, CollectionWithCount, MediaType } from '@/types/domain';

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BookDetailsScreen() {
  const {
    isTauri,
    activeBookId,
    previousRoute,
    navigate,
    openBookReader,
    bumpLibrary,
    showToast,
  } = useAppStore();

  const [details, setDetails] = useState<BookDetails | null>(null);
  const [collections, setCollections] = useState<CollectionWithCount[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [rating, setRating] = useState<number | null>(null);
  const [reviewText, setReviewText] = useState('');
  const [reviewDirty, setReviewDirty] = useState(false);
  const [savingReview, setSavingReview] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [creatingCol, setCreatingCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [colError, setColError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isTauri || !activeBookId) return;
    setLoading(true);
    setError(null);
    try {
      const [det, cols, anns] = await Promise.all([
        tauriApi.getBookDetails(activeBookId),
        tauriApi.listCollections(),
        tauriApi.listAnnotations({ bookId: activeBookId, limit: 200 }),
      ]);
      setDetails(det);
      setCollections(cols);
      setAnnotations(anns);
      setRating(det.review?.rating ?? null);
      setReviewText(det.review?.reviewText ?? '');
      setReviewDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isTauri, activeBookId]);

  useEffect(() => {
    if (!isTauri || !activeBookId) return;
    let active = true;
    Promise.all([
      tauriApi.getBookDetails(activeBookId),
      tauriApi.listCollections(),
      tauriApi.listAnnotations({ bookId: activeBookId, limit: 200 }),
    ])
      .then(([det, cols, anns]) => {
        if (!active) return;
        setDetails(det);
        setCollections(cols);
        setAnnotations(anns);
        setRating(det.review?.rating ?? null);
        setReviewText(det.review?.reviewText ?? '');
        setReviewDirty(false);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isTauri, activeBookId]);

  if (!activeBookId || !isTauri) {
    return (
      <ErrorState
        message="Nenhuma obra selecionada."
        onRetry={() => navigate('library')}
      />
    );
  }

  if (loading && !details) {
    return (
      <div className="space-y-6" aria-busy="true">
        <div className="h-10 w-24 animate-pulse rounded bg-bg-subtle" />
        <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="aspect-[2/3] w-full max-w-[260px] animate-pulse rounded-[var(--radius-lg)] bg-bg-subtle" />
          <div className="space-y-4">
            <div className="h-8 w-2/3 animate-pulse rounded bg-bg-subtle" />
            <div className="h-4 w-1/3 animate-pulse rounded bg-bg-subtle" />
            <div className="h-12 w-48 animate-pulse rounded bg-bg-subtle" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !details) {
    return <ErrorState message={error ?? 'Obra não encontrada.'} onRetry={() => void load()} />;
  }

  const { book, progress, bookmarks } = details;
  const pct = Math.round(book.progressPct);

  const handleToggleFav = async () => {
    const next = await tauriApi.toggleFavorite(book.id);
    setDetails((prev) => (prev ? { ...prev, book: { ...prev.book, isFavorite: next } } : prev));
    bumpLibrary();
  };

  const handleStartEditMeta = () => {
    setEditTitle(book.title);
    setEditAuthor(book.author ?? '');
    setEditingMeta(true);
  };

  const handleSaveMeta = async () => {
    const cleanTitle = editTitle.trim();
    if (!cleanTitle) {
      showToast({ message: 'O título da obra não pode ficar vazio.' });
      return;
    }
    setSavingMeta(true);
    try {
      const updatedBook = await tauriApi.updateBookMetadata(
        book.id,
        cleanTitle,
        editAuthor.trim() || null,
      );
      setDetails((prev) => (prev ? { ...prev, book: updatedBook } : prev));
      setEditingMeta(false);
      bumpLibrary();
      showToast({ message: 'Título e autor atualizados.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleChangeMedia = async (next: MediaType) => {
    await tauriApi.updateBookMediaType(book.id, next);
    setDetails((prev) => (prev ? { ...prev, book: { ...prev.book, mediaType: next } } : prev));
    bumpLibrary();
  };

  const handleToggleCollection = async (colId: string) => {
    const active = details.collectionIds.includes(colId);
    if (active) {
      await tauriApi.removeBookFromCollection(colId, book.id);
      setDetails((prev) =>
        prev
          ? { ...prev, collectionIds: prev.collectionIds.filter((id) => id !== colId) }
          : prev,
      );
    } else {
      await tauriApi.addBookToCollection(colId, book.id);
      setDetails((prev) =>
        prev ? { ...prev, collectionIds: [...prev.collectionIds, colId] } : prev,
      );
    }
    bumpLibrary();
  };

  const handleCreateAndLinkCollection = async () => {
    const trimmed = newColName.trim();
    if (!trimmed) return;
    setColError(null);
    try {
      const created = await tauriApi.createCollection(trimmed);
      await tauriApi.addBookToCollection(created.id, book.id);
      setCollections((prev) => [...prev, { ...created, bookCount: 1 }]);
      setDetails((prev) =>
        prev ? { ...prev, collectionIds: [...prev.collectionIds, created.id] } : prev,
      );
      setNewColName('');
      setCreatingCol(false);
      bumpLibrary();
      showToast({ message: `Coleção "${created.name}" criada e vinculada à obra.` });
    } catch (err) {
      setColError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveRatingImmediate = async (nextRating: number | null) => {
    setRating(nextRating);
    setSavingReview(true);
    try {
      await tauriApi.saveBookReview(book.id, nextRating, reviewText || null);
      setReviewDirty(false);
    } finally {
      setSavingReview(false);
    }
  };

  const handleSaveReview = async () => {
    setSavingReview(true);
    try {
      await tauriApi.saveBookReview(book.id, rating, reviewText || null);
      setReviewDirty(false);
      showToast({ message: 'Resenha salva.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingReview(false);
    }
  };

  const handleDeleteBookmark = async (bmId: string) => {
    await tauriApi.deleteBookmark(bmId);
    setDetails((prev) =>
      prev ? { ...prev, bookmarks: prev.bookmarks.filter((b) => b.id !== bmId) } : prev,
    );
  };

  const handleDeleteAnnotation = async (ann: AnnotationItem) => {
    await tauriApi.softDeleteAnnotation(ann.id);
    setAnnotations((prev) => prev.filter((item) => item.id !== ann.id));
    showToast({
      message: 'Anotação removida.',
      undoLabel: 'Desfazer',
      onUndo: () => {
        void tauriApi.restoreAnnotation(ann.id).then(() => {
          setAnnotations((prev) => [ann, ...prev]);
        });
      },
    });
  };

  const handleExportBookAnnotations = async () => {
    try {
      const safeName = book.title.replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 60) || 'obra';
      const targetPath = await save({
        title: 'Exportar anotações da obra',
        defaultPath: `${safeName}-anotacoes.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (!targetPath) return;
      await tauriApi.exportAnnotationsMarkdown({ bookId: book.id }, targetPath);
      showToast({ message: 'Anotações da obra exportadas em Markdown.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRelocateFile = async () => {
    try {
      const selected = await open({
        title: `Relocalizar "${book.title}"`,
        multiple: false,
        directory: false,
        filters: [
          {
            name: 'Arquivos de leitura',
            extensions: [
              book.format,
              'epub',
              'pdf',
              'mobi',
              'azw3',
              'fb2',
              'txt',
              'cbz',
              'cbr',
              'cb7',
            ],
          },
        ],
      });
      if (typeof selected !== 'string') return;
      const updatedBook = await tauriApi.relocateBookFile(book.id, selected);
      setDetails((prev) => (prev ? { ...prev, book: updatedBook } : prev));
      bumpLibrary();
      showToast({ message: 'Arquivo relocalizado com sucesso.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRemoveBook = async () => {
    await tauriApi.softDeleteBook(book.id);
    bumpLibrary();
    navigate(previousRoute === 'details' ? 'library' : previousRoute);
    showToast({
      message: `"${book.title}" removido da biblioteca (original preservado).`,
      undoLabel: 'Desfazer',
      onUndo: () => {
        void tauriApi.restoreBook(book.id).then(() => bumpLibrary());
      },
    });
  };

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => navigate(previousRoute === 'details' ? 'library' : previousRoute)}
          className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3.5 py-2 text-sm font-medium hover:bg-bg-subtle"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Voltar
        </button>

        <button
          type="button"
          onClick={() => void handleRemoveBook()}
          className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3.5 py-2 text-sm font-medium text-danger hover:bg-bg-subtle"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Remover
        </button>
      </div>

      {/* Desktop: capa à esquerda e conteúdo à direita; Mobile: tudo empilhado */}
      <div className="grid gap-8 lg:grid-cols-[260px_1fr]">
        <div className="mx-auto w-full max-w-[260px] lg:mx-0">
          <div className="aspect-[2/3] w-full overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg-elevated shadow-sm">
            <CoverImage book={book} size="detail" />
          </div>
        </div>

        <div className="min-w-0 space-y-6">
          <header className="space-y-2">
            {editingMeta ? (
              <form
                className="space-y-3 rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSaveMeta();
                }}
              >
                <div className="space-y-1">
                  <label htmlFor="edit-book-title" className="text-xs font-medium text-text-muted">
                    Título
                  </label>
                  <input
                    id="edit-book-title"
                    type="text"
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingMeta(false);
                    }}
                    className="touch-target w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-sm text-text"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="edit-book-author" className="text-xs font-medium text-text-muted">
                    Autor
                  </label>
                  <input
                    id="edit-book-author"
                    type="text"
                    value={editAuthor}
                    placeholder="Autor desconhecido"
                    onChange={(e) => setEditAuthor(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingMeta(false);
                    }}
                    className="touch-target w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-text-muted"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingMeta || !editTitle.trim()}
                    className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-accent-solid px-4 py-2 text-xs font-semibold text-on-accent hover:opacity-90 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    {savingMeta ? 'Salvando...' : 'Salvar'}
                  </button>
                  <button
                    type="button"
                    disabled={savingMeta}
                    onClick={() => setEditingMeta(false)}
                    className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg px-3.5 py-2 text-xs font-medium text-text hover:bg-bg-subtle"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                    Cancelar
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <h1 className="min-w-0 flex-1 text-2xl font-semibold text-text sm:text-3xl">
                    {book.title}
                  </h1>
                  <button
                    type="button"
                    onClick={handleStartEditMeta}
                    aria-label="Editar título e autor"
                    className="touch-target inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-1.5 text-xs font-medium text-text-muted hover:bg-bg-subtle hover:text-text"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Editar
                  </button>
                </div>
                <p className="text-base text-text-muted">
                  {book.author ?? 'Autor desconhecido'}
                  {book.series ? ` · ${book.series}${book.seriesIndex ? ` #${book.seriesIndex}` : ''}` : ''}
                </p>
              </>
            )}
            <p className="text-xs text-text-muted">
              {book.format.toUpperCase()} · {formatSize(book.fileSize)}
              {book.language ? ` · ${book.language}` : ''}
              {book.publishedYear ? ` · ${book.publishedYear}` : ''}
              {book.pageCount ? ` · ${book.pageCount} págs/caps` : ''}
              {book.publisher ? ` · ${book.publisher}` : ''}
            </p>
            {book.fileStatus === 'missing' && (
              <div className="flex flex-wrap items-center gap-2">
                <p className="inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-warning bg-bg-elevated px-3 py-1.5 text-xs font-medium text-warning">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  Arquivo original não encontrado no disco.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRelocateFile()}
                  className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-1.5 text-xs font-medium text-text hover:bg-bg-subtle"
                >
                  <FolderSearch className="h-4 w-4 text-accent-text" aria-hidden="true" />
                  Relocalizar arquivo...
                </button>
              </div>
            )}
          </header>

          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <div
                className="h-2 w-full max-w-sm overflow-hidden rounded-[var(--radius-pill)] bg-bg-subtle"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
              </div>
              <span className="text-xs font-medium text-text-muted">
                {pct}%{progress?.chapterTitle ? ` · ${progress.chapterTitle}` : ''}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={book.fileStatus === 'missing'}
                onClick={() => openBookReader(book.id, progress?.locatorValue ?? null)}
                className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-6 py-3 text-sm font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                {pct > 0 ? 'Continuar leitura' : 'Ler'}
              </button>

              <button
                type="button"
                onClick={() => void handleToggleFav()}
                aria-pressed={book.isFavorite}
                className={`touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] px-4 py-3 text-sm font-medium ${
                  book.isFavorite
                    ? 'bg-bg-subtle text-accent-text ring-1 ring-inset ring-accent/40'
                    : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                }`}
              >
                <Heart
                  className={`h-4 w-4 ${book.isFavorite ? 'fill-[var(--accent)] text-accent' : ''}`}
                  aria-hidden="true"
                />
                {book.isFavorite ? 'Favorito' : 'Favoritar'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t border-border pt-4">
            <div>
              <p className="mb-1 text-xs font-medium text-text-muted">Classificação</p>
              <div className="flex gap-2">
                {(['book', 'comic', 'manga'] as MediaType[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => void handleChangeMedia(m)}
                    aria-pressed={book.mediaType === m}
                    className={`touch-target rounded-[var(--radius-pill)] px-3 py-1.5 text-xs font-medium ${
                      book.mediaType === m
                        ? 'bg-accent-solid text-on-accent'
                        : 'border border-border bg-bg-elevated hover:bg-bg-subtle'
                    }`}
                  >
                    {m === 'book' ? 'Livro' : m === 'comic' ? 'HQ' : 'Mangá'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1 text-xs font-medium text-text-muted">Sua avaliação</p>
              <StarRating
                value={rating}
                onChange={(next) => void handleSaveRatingImmediate(next)}
                disabled={savingReview}
              />
            </div>
          </div>

          {book.description && (
            <section className="space-y-1.5 border-t border-border pt-4">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-text-muted">Sinopse</h2>
              <p className="max-w-2xl text-sm leading-relaxed text-text">{book.description}</p>
            </section>
          )}

          <section className="space-y-2 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                Coleções
              </h2>
              {!creatingCol && (
                <button
                  type="button"
                  onClick={() => {
                    setCreatingCol(true);
                    setColError(null);
                  }}
                  className="touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2.5 py-1 text-xs font-medium text-text hover:bg-bg-subtle"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Nova coleção
                </button>
              )}
            </div>

            {creatingCol && (
              <div className="space-y-1.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateAndLinkCollection();
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={newColName}
                    onChange={(e) => {
                      setNewColName(e.target.value);
                      if (colError) setColError(null);
                    }}
                    placeholder="Nome da nova coleção..."
                    aria-label="Nome da nova coleção"
                    className="h-10 min-w-[180px] flex-1 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-xs text-text"
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={!newColName.trim()}
                    className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-semibold text-on-accent disabled:opacity-45"
                  >
                    Criar e adicionar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingCol(false);
                      setColError(null);
                    }}
                    className="touch-target rounded-[var(--radius-sm)] border border-border px-3 text-xs text-text-muted hover:bg-bg-subtle"
                  >
                    Cancelar
                  </button>
                </form>
                {colError && (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {colError}
                  </p>
                )}
              </div>
            )}

            {collections.length === 0 ? (
              <p className="text-xs text-text-muted">
                Nenhuma coleção criada ainda. Clique em &ldquo;Nova coleção&rdquo; para criar uma.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {collections.map((col) => {
                  const active = details.collectionIds.includes(col.id);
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
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="book-review-input" className="text-xs font-semibold uppercase tracking-wide text-text-muted">
                Sua resenha
              </label>
              <button
                type="button"
                disabled={!reviewDirty || savingReview}
                onClick={() => void handleSaveReview()}
                className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 py-1.5 text-xs font-medium text-on-accent hover:opacity-90 disabled:opacity-40"
              >
                {savingReview ? 'Salvando...' : reviewDirty ? 'Salvar resenha' : 'Salva'}
              </button>
            </div>
            <textarea
              id="book-review-input"
              rows={4}
              value={reviewText}
              onChange={(e) => {
                setReviewText(e.target.value);
                setReviewDirty(true);
              }}
              placeholder="Escreva suas impressões sobre esta obra..."
              className="w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3 text-sm text-text placeholder:text-text-muted"
            />
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              Marcadores ({bookmarks.length})
            </h2>
            {bookmarks.length === 0 ? (
              <p className="text-xs text-text-muted">
                Use o ícone de marcador no leitor para salvar pontos importantes.
              </p>
            ) : (
              <ul className="divide-y divide-border rounded-[var(--radius-md)] border border-border bg-bg-elevated">
                {bookmarks.map((bm) => (
                  <li key={bm.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => openBookReader(book.id, bm.locatorValue)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-medium text-text">
                        {bm.label ?? 'Marcador'}
                      </p>
                      <p className="text-xs text-text-muted">
                        {bm.percentage !== null ? `${Math.round(bm.percentage)}%` : ''}
                        {bm.pageNumber !== null ? ` · Pág. ${bm.pageNumber}` : ''}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteBookmark(bm.id)}
                      aria-label="Excluir marcador"
                      className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
                <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
                Anotações ({annotations.length})
              </h2>
              {annotations.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleExportBookAnnotations()}
                  className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-1.5 text-xs font-medium hover:bg-bg-subtle"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Exportar Markdown
                </button>
              )}
            </div>

            {annotations.length === 0 ? (
              <p className="text-xs text-text-muted">
                Selecione um trecho no leitor para grifar/anotar ou use o modo de desenho livre.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {annotations.map((ann) => {
                  const colorHex = getHighlightColor(ann.color).solid;
                  const locParts = [
                    ann.chapterTitle,
                    ann.pageNumber ? `Pág. ${ann.pageNumber}` : null,
                    ann.percentage !== null ? `${Math.round(ann.percentage)}%` : null,
                  ].filter(Boolean);
                  return (
                    <li
                      key={ann.id}
                      className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3"
                      style={{ borderLeftWidth: '4px', borderLeftColor: colorHex }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openBookReader(book.id, ann.locatorValue)}
                          className="min-w-0 flex-1 space-y-1.5 text-left"
                        >
                          <p className="text-[11px] font-medium text-text-muted">
                            {ann.kind === 'highlight'
                              ? 'Grifo'
                              : ann.kind === 'note'
                                ? 'Nota'
                                : 'Desenho'}
                            {locParts.length > 0 ? ` · ${locParts.join(' · ')}` : ''}
                          </p>
                          {ann.quoteExact && (
                            <blockquote className="text-xs italic text-text">
                              &ldquo;{ann.quoteExact}&rdquo;
                            </blockquote>
                          )}
                          {ann.noteText && <p className="text-xs text-text">{ann.noteText}</p>}
                          {ann.kind === 'drawing' && (
                            <div className="max-w-xs">
                              <DrawingPreview drawingJson={ann.drawingJson} />
                            </div>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAnnotation(ann)}
                          aria-label="Remover anotação"
                          className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
