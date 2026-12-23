import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ChevronRight, FolderPlus, Heart } from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { BookCard } from '@/components/book/BookCard';
import { CoverImage } from '@/components/book/CoverImage';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { SkeletonGrid } from '@/components/common/SkeletonGrid';
import type { BookItem, HomeSummary } from '@/types/domain';

export function HomeScreen() {
  const { isTauri, libraryVersion, navigate, openBookDetails, openBookReader, bumpLibrary } =
    useAppStore();
  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [loading, setLoading] = useState(isTauri);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isTauri) return;
    setLoading(true);
    setError(null);
    try {
      const data = await tauriApi.getHomeSummary();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .getHomeSummary()
      .then((data) => {
        if (!active) return;
        setSummary(data);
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
  }, [isTauri, libraryVersion]);

  const handleToggleFav = async (book: BookItem) => {
    await tauriApi.toggleFavorite(book.id);
    bumpLibrary();
  };

  if (!isTauri) {
    return (
      <EmptyState
        icon={<BookOpen className="h-6 w-6" aria-hidden="true" />}
        title="Abra no aplicativo desktop Tauri"
        description="A biblioteca SQLite e a importação de arquivos funcionam localmente no shell Tauri. Execute `npm.cmd run tauri dev` para usar sua biblioteca offline."
      />
    );
  }

  if (loading && !summary) return <SkeletonGrid count={10} />;
  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  if (!summary || summary.totalCount === 0) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold">Início</h1>
        <EmptyState
          icon={<FolderPlus className="h-6 w-6" aria-hidden="true" />}
          title="Sua estante ainda está vazia"
          description="Importe uma pasta ou arquivos avulsos (EPUB, PDF, MOBI, AZW3, FB2, TXT, CBZ, CBR ou CB7). Seus arquivos originais nunca são alterados."
          action={
            <button
              type="button"
              onClick={() => navigate('import')}
              className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-5 py-2.5 text-sm font-medium text-on-accent hover:opacity-90"
            >
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              Importar agora
            </button>
          }
        />
      </div>
    );
  }

  const featured = summary.continueReading[0];
  const secondaryContinue = summary.continueReading.slice(1, 4);

  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">Início</h1>
        <span className="text-sm text-text-muted">{summary.totalCount} obra(s) na biblioteca</span>
      </div>

      {featured && (
        <section className="space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Continuar lendo
          </h2>
          <div className="flex flex-col gap-5 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={() => openBookDetails(featured.id)}
              className="aspect-[2/3] w-28 shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-border"
            >
              <CoverImage book={featured} size="detail" />
            </button>
            <div className="min-w-0 flex-1 space-y-2">
              <h3 className="text-xl font-semibold text-text">{featured.title}</h3>
              <p className="text-sm text-text-muted">
                {featured.author ?? 'Autor desconhecido'} · {featured.format.toUpperCase()}
              </p>
              <div className="flex items-center gap-3 pt-1">
                <div className="h-2 w-full max-w-xs overflow-hidden rounded-[var(--radius-pill)] bg-bg-subtle">
                  <div
                    className="h-full bg-accent"
                    style={{ width: `${Math.round(featured.progressPct)}%` }}
                  />
                </div>
                <span className="text-xs font-medium text-text-muted">
                  {Math.round(featured.progressPct)}%
                </span>
              </div>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => openBookReader(featured.id)}
                  className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90"
                >
                  Continuar leitura
                </button>
              </div>
            </div>
          </div>

          {secondaryContinue.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {secondaryContinue.map((book) => (
                <button
                  key={book.id}
                  type="button"
                  onClick={() => openBookDetails(book.id)}
                  className="flex items-center gap-3 rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3 text-left hover:bg-bg-subtle"
                >
                  <div className="h-14 w-10 shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-border">
                    <CoverImage book={book} size="thumb" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-text">{book.title}</p>
                    <p className="text-xs text-text-muted">{Math.round(book.progressPct)}%</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-text-muted">
            Adicionados recentemente
          </h2>
          <button
            type="button"
            onClick={() => navigate('library')}
            className="touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-accent-text hover:underline"
          >
            Ver tudo
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {summary.recentlyAdded.slice(0, 6).map((book) => (
            <BookCard
              key={book.id}
              book={book}
              onOpen={(b) => openBookDetails(b.id)}
              onToggleFavorite={(b) => void handleToggleFav(b)}
            />
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
            <Heart className="h-3.5 w-3.5" aria-hidden="true" />
            Favoritos
          </h2>
          <button
            type="button"
            onClick={() => navigate('favorites')}
            className="touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs font-medium text-accent-text hover:underline"
          >
            Ver tudo
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        {summary.favorites.length === 0 ? (
          <p className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4 text-sm text-text-muted">
            Toque no coração em qualquer obra para deixá-la aqui.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {summary.favorites.slice(0, 6).map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onOpen={(b) => openBookDetails(b.id)}
                onToggleFavorite={(b) => void handleToggleFav(b)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
