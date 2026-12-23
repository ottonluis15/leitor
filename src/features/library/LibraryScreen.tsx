import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { FolderPlus, LayoutGrid, Library as LibraryIcon, List } from 'lucide-react';
import { getDictionary } from '@/i18n';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { BookCard } from '@/components/book/BookCard';
import { BookRow } from '@/components/book/BookRow';
import { FilterChip } from '@/components/common/FilterChip';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { SkeletonGrid } from '@/components/common/SkeletonGrid';
import { CollectionsScreen } from '@/features/collections/CollectionsScreen';
import { computeGridColumns, defaultSortDirFor } from './libraryFilters';
import type { BookItem, LibrarySortBy, MediaType, ReadStatus } from '@/types/domain';

interface LibraryScreenProps {
  onlyFavorites?: boolean;
}

type MobileTab = 'all' | 'favorites' | 'collections';

export function LibraryScreen({ onlyFavorites = false }: LibraryScreenProps) {
  const dict = getDictionary('pt-BR');
  const breakpoint = useBreakpoint();
  const {
    isTauri,
    settings,
    updateSettings,
    searchQuery,
    libraryVersion,
    navigate,
    openBookDetails,
    bumpLibrary,
  } = useAppStore();

  const [mobileTab, setMobileTab] = useState<MobileTab>(onlyFavorites ? 'favorites' : 'all');
  const [mediaFilter, setMediaFilter] = useState<MediaType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ReadStatus | 'all'>('all');
  const [sortBy, setSortBy] = useState<LibrarySortBy>('recent');
  const [books, setBooks] = useState<BookItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(isTauri);
  const [error, setError] = useState<string | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState(searchQuery);
  const [containerWidth, setContainerWidth] = useState(960);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const effectiveFav = breakpoint === 'mobile' ? mobileTab === 'favorites' : onlyFavorites;
  const viewMode = settings.libraryViewMode;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery), 150);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setContainerWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fetchBooks = useCallback(async () => {
    if (!isTauri) return;
    setLoading(true);
    setError(null);
    try {
      const page = await tauriApi.listBooks({
        search: debouncedSearch.trim() || undefined,
        mediaType: mediaFilter === 'all' ? undefined : mediaFilter,
        readStatus: statusFilter === 'all' ? undefined : statusFilter,
        onlyFavorites: effectiveFav || undefined,
        sortBy,
        sortDir: defaultSortDirFor(sortBy),
        limit: 1000,
        offset: 0,
      });
      setBooks(page.items);
      setTotal(page.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isTauri, debouncedSearch, mediaFilter, statusFilter, effectiveFav, sortBy]);

  useEffect(() => {
    if (!isTauri || (breakpoint === 'mobile' && mobileTab === 'collections')) return;
    let active = true;
    tauriApi
      .listBooks({
        search: debouncedSearch.trim() || undefined,
        mediaType: mediaFilter === 'all' ? undefined : mediaFilter,
        readStatus: statusFilter === 'all' ? undefined : statusFilter,
        onlyFavorites: effectiveFav || undefined,
        sortBy,
        sortDir: defaultSortDirFor(sortBy),
        limit: 1000,
        offset: 0,
      })
      .then((page) => {
        if (!active) return;
        setBooks(page.items);
        setTotal(page.total);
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
  }, [isTauri, debouncedSearch, mediaFilter, statusFilter, effectiveFav, sortBy, libraryVersion, breakpoint, mobileTab]);

  const columns = viewMode === 'grid' ? computeGridColumns(containerWidth) : 1;
  const rows = useMemo(() => {
    const out: BookItem[][] = [];
    for (let i = 0; i < books.length; i += columns) {
      out.push(books.slice(i, i + columns));
    }
    return out;
  }, [books, columns]);

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (viewMode === 'grid' ? 320 : 92),
    overscan: 3,
  });

  const handleToggleFav = async (book: BookItem) => {
    await tauriApi.toggleFavorite(book.id);
    bumpLibrary();
  };

  if (breakpoint === 'mobile' && mobileTab === 'collections') {
    return (
      <div className="space-y-4">
        <div className="flex gap-2 border-b border-border pb-2" role="tablist" aria-label="Seções da Biblioteca">
          {(['all', 'favorites', 'collections'] as MobileTab[]).map((tab) => (
            <FilterChip
              key={tab}
              label={tab === 'all' ? 'Tudo' : tab === 'favorites' ? 'Favoritos' : 'Coleções'}
              active={mobileTab === tab}
              onClick={() => setMobileTab(tab)}
            />
          ))}
        </div>
        <CollectionsScreen />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {breakpoint === 'mobile' && (
        <div className="flex gap-2 border-b border-border pb-2" role="tablist" aria-label="Seções da Biblioteca">
          {(['all', 'favorites', 'collections'] as MobileTab[]).map((tab) => (
            <FilterChip
              key={tab}
              label={tab === 'all' ? 'Tudo' : tab === 'favorites' ? 'Favoritos' : 'Coleções'}
              active={mobileTab === tab}
              onClick={() => setMobileTab(tab)}
            />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">
          {effectiveFav ? dict.nav.favorites : dict.nav.library}
        </h1>
        <span className="text-sm text-text-muted">{total} obra(s)</span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(['all', 'book', 'comic', 'manga'] as const).map((m) => (
            <FilterChip
              key={m}
              label={dict.media[m]}
              active={mediaFilter === m}
              onClick={() => setMediaFilter(m)}
            />
          ))}
          <span className="mx-1 hidden h-5 w-px bg-border sm:inline-block" aria-hidden="true" />
          {(['reading', 'finished', 'unread'] as const).map((st) => (
            <FilterChip
              key={st}
              label={dict.status[st]}
              active={statusFilter === st}
              onClick={() => setStatusFilter((cur) => (cur === st ? 'all' : st))}
            />
          ))}
        </div>

        <div className="flex items-center gap-2">
          <label className="sr-only" htmlFor="library-sort">
            {dict.sort.label}
          </label>
          <select
            id="library-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as LibrarySortBy)}
            className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-2 text-xs font-medium text-text"
          >
            <option value="recent">{dict.sort.recent}</option>
            <option value="added">{dict.sort.added}</option>
            <option value="title">{dict.sort.title}</option>
            <option value="author">{dict.sort.author}</option>
            <option value="progress">{dict.sort.progress}</option>
          </select>

          <div className="inline-flex overflow-hidden rounded-[var(--radius-sm)] border border-border">
            <button
              type="button"
              onClick={() => void updateSettings({ libraryViewMode: 'grid' })}
              aria-label="Visualizar em grade"
              aria-pressed={viewMode === 'grid'}
              className={`touch-target inline-flex items-center justify-center px-2.5 ${
                viewMode === 'grid' ? 'bg-accent-solid text-on-accent' : 'bg-bg-elevated text-text-muted'
              }`}
            >
              <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => void updateSettings({ libraryViewMode: 'list' })}
              aria-label="Visualizar em lista"
              aria-pressed={viewMode === 'list'}
              className={`touch-target inline-flex items-center justify-center px-2.5 ${
                viewMode === 'list' ? 'bg-accent-solid text-on-accent' : 'bg-bg-elevated text-text-muted'
              }`}
            >
              <List className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {!isTauri ? (
        <EmptyState
          icon={<LibraryIcon className="h-6 w-6" aria-hidden="true" />}
          title="Abra no app desktop Tauri"
          description="A listagem virtualizada lê diretamente do banco SQLite local via Rust."
        />
      ) : loading ? (
        <SkeletonGrid count={10} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void fetchBooks()} />
      ) : books.length === 0 ? (
        <EmptyState
          icon={<LibraryIcon className="h-6 w-6" aria-hidden="true" />}
          title={
            effectiveFav
              ? 'Nenhuma obra favorita ainda'
              : debouncedSearch
                ? 'Nenhum resultado encontrado'
                : 'Sua biblioteca está vazia'
          }
          description={
            effectiveFav
              ? 'Toque no ícone de coração em qualquer capa para favoritar.'
              : debouncedSearch
                ? `Nenhuma obra corresponde a "${debouncedSearch}".`
                : 'Importe arquivos avulsos ou pastas inteiras para começar.'
          }
          action={
            !effectiveFav && !debouncedSearch ? (
              <button
                type="button"
                onClick={() => navigate('import')}
                className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90"
              >
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
                Importar obras
              </button>
            ) : undefined
          }
        />
      ) : (
        <div
          ref={scrollRef}
          className="h-[calc(100vh-260px)] min-h-[360px] overflow-y-auto pr-1"
        >
          <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
            {virtualizer.getVirtualItems().map((vRow) => {
              const rowBooks = rows[vRow.index] ?? [];
              return (
                <div
                  key={vRow.key}
                  data-index={vRow.index}
                  ref={virtualizer.measureElement}
                  className="absolute inset-x-0 top-0 pb-4"
                  style={{ transform: `translateY(${vRow.start}px)` }}
                >
                  {viewMode === 'grid' ? (
                    <div
                      className="grid gap-4"
                      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
                    >
                      {rowBooks.map((book) => (
                        <BookCard
                          key={book.id}
                          book={book}
                          onOpen={(b) => openBookDetails(b.id)}
                          onToggleFavorite={(b) => void handleToggleFav(b)}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {rowBooks.map((book) => (
                        <BookRow
                          key={book.id}
                          book={book}
                          onOpen={(b) => openBookDetails(b.id)}
                          onToggleFavorite={(b) => void handleToggleFav(b)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
