import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Bookmark,
  ChevronDown,
  ChevronRight,
  FlipHorizontal2,
  Grid,
  List,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import type { BookmarkRecord } from '@/types/domain';
import { computeTocItemEndPage } from './readerProgress';
import type { ReaderLocation, TocItem } from './readerTypes';

interface ReaderLeftPanelProps {
  open: boolean;
  onClose: () => void;
  toc: TocItem[];
  bookmarks: BookmarkRecord[];
  thumbnails?: Array<{ index: number; label: string; src: string }>;
  currentLocation?: ReaderLocation | null;
  totalPages?: number | null;
  getPageThumbnail?: (pageNumber: number) => Promise<string | null>;
  onSelectToc: (href: string, options?: { peek?: boolean }) => void;
  onSelectBookmark: (bm: BookmarkRecord) => void;
  onDeleteBookmark: (id: string) => void;
  onSelectPage?: (index: number, options?: { peek?: boolean }) => void;
}

type LeftTab = 'toc' | 'thumbs' | 'bookmarks';

function safeDecodeHref(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    return decodeURI(raw);
  } catch {
    return raw;
  }
}

function filterTocTree(items: TocItem[], query: string): TocItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const out: TocItem[] = [];
  for (const item of items) {
    const filteredSubs = item.subitems ? filterTocTree(item.subitems, q) : [];
    if (item.label.toLowerCase().includes(q) || filteredSubs.length > 0) {
      out.push({
        ...item,
        subitems: filteredSubs.length > 0 ? filteredSubs : item.subitems,
      });
    }
  }
  return out;
}

function getChapterProgressForItem(
  item: TocItem,
  toc: TocItem[],
  currentLocation: ReaderLocation | null | undefined,
  totalPages: number | null | undefined,
): number | null {
  if (!currentLocation) return null;
  const curPage = currentLocation.currentPage;
  const curPct = currentLocation.percentage;

  if (typeof item.pageNumber === 'number' && curPage && totalPages && totalPages > 0) {
    // Usa o próximo irmão/tio para não truncar capítulos pai no 1º subcapítulo (Item 16).
    const endPage = computeTocItemEndPage(toc, item, totalPages, false);
    if (curPage < item.pageNumber) return 0;
    if (curPage > endPage) return 100;
    const span = Math.max(1, endPage - item.pageNumber + 1);
    return Math.round((Math.min(span, curPage - item.pageNumber + 1) / span) * 100);
  }

  if (typeof item.fraction === 'number') {
    if (currentLocation.chapterHref === item.href && typeof currentLocation.chapterProgress === 'number') {
      return Math.round(currentLocation.chapterProgress);
    }
    const itemPct = item.fraction * 100;
    return curPct >= itemPct ? 100 : 0;
  }

  return null;
}

interface LazyThumbCardProps {
  pageNumber: number;
  initialSrc?: string;
  isActive: boolean;
  isSelected: boolean;
  isLocated?: boolean;
  registerNode?: (pageNumber: number, el: HTMLButtonElement | null) => void;
  getPageThumbnail?: (pageNumber: number) => Promise<string | null>;
  onClick: () => void;
}

function LazyThumbCard({
  pageNumber,
  initialSrc,
  isActive,
  isSelected,
  isLocated = false,
  registerNode,
  getPageThumbnail,
  onClick,
}: LazyThumbCardProps) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const src = initialSrc ?? loadedSrc;

  useEffect(() => {
    if (src || !getPageThumbnail) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      let cancelled = false;
      void getPageThumbnail(pageNumber).then((s) => {
        if (!cancelled && s) setLoadedSrc(s);
      });
      return () => {
        cancelled = true;
      };
    }
    let cancelled = false;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          obs.disconnect();
          void getPageThumbnail(pageNumber).then((s) => {
            if (!cancelled && s) setLoadedSrc(s);
          });
        }
      },
      { rootMargin: '160px' },
    );
    obs.observe(el);
    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [pageNumber, src, getPageThumbnail]);

  return (
    <button
      ref={(el) => {
        ref.current = el;
        registerNode?.(pageNumber, el);
      }}
      type="button"
      onClick={onClick}
      aria-pressed={isSelected}
      className={`flex flex-col items-center gap-1 rounded-[var(--radius-sm)] border p-1 transition-colors ${
        isLocated
          ? 'border-accent bg-bg-subtle ring-2 ring-accent'
          : isSelected
            ? 'border-accent bg-bg-subtle'
            : isActive
              ? 'border-accent/60 bg-bg-elevated'
              : 'border-border bg-bg-elevated hover:border-accent'
      }`}
    >
      {src ? (
        <img
          src={src}
          alt={`Página ${pageNumber}`}
          loading="lazy"
          className="aspect-[2/3] w-full rounded-[4px] bg-white object-cover"
        />
      ) : (
        <div className="flex aspect-[2/3] w-full items-center justify-center rounded-[4px] bg-bg-subtle text-[10px] text-text-muted">
          {pageNumber}
        </div>
      )}
      <span className="text-[10px] text-text-muted">
        {isLocated ? `★ Pág. ${pageNumber}` : `Pág. ${pageNumber}`}
      </span>
    </button>
  );
}

export function ReaderLeftPanel({
  open,
  onClose,
  toc,
  bookmarks,
  thumbnails,
  currentLocation,
  totalPages,
  getPageThumbnail,
  onSelectToc,
  onSelectBookmark,
  onDeleteBookmark,
  onSelectPage,
}: ReaderLeftPanelProps) {
  const [tab, setTab] = useState<LeftTab>('toc');
  const [tocQuery, setTocQuery] = useState('');
  const [pageSearchInput, setPageSearchInput] = useState('');
  const [pageSearchError, setPageSearchError] = useState<string | null>(null);
  const [locatedPage, setLocatedPage] = useState<number | null>(null);
  const thumbNodesRef = useRef<Map<number, HTMLButtonElement>>(new Map());
  const scrollAreaRef = useRef<HTMLDivElement | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [previewPage, setPreviewPage] = useState<{ pageNumber: number; src: string | null } | null>(null);

  const pageCount =
    totalPages && totalPages > 0
      ? totalPages
      : thumbnails && thumbnails.length > 0
        ? thumbnails.length
        : 0;
  const thumbRowCount = Math.ceil(pageCount / 3);
  const thumbVirtualizer = useVirtualizer({
    count: tab === 'thumbs' ? thumbRowCount : 0,
    getScrollElement: () => scrollAreaRef.current,
    estimateSize: () => 152,
    overscan: 3,
  });

  // Calcula via useMemo os nós pais que contêm o capítulo ativo (sem setState em effect).
  const autoExpandedKeys = useMemo(() => {
    const out = new Set<string>();
    if (!open || !currentLocation?.chapterTitle) return out;
    const walk = (items: TocItem[], prefix: string): boolean => {
      let matched = false;
      items.forEach((item, idx) => {
        const key = `${prefix}${item.href}-${idx}`;
        const childMatched = item.subitems ? walk(item.subitems, `${key}/`) : false;
        const selfMatched =
          (currentLocation.chapterHref &&
            safeDecodeHref(item.href) === safeDecodeHref(currentLocation.chapterHref)) ||
          item.label === currentLocation.chapterTitle;
        if (childMatched) out.add(key);
        if (selfMatched || childMatched) matched = true;
      });
      return matched;
    };
    walk(toc, '');
    return out;
  }, [open, toc, currentLocation?.chapterHref, currentLocation?.chapterTitle]);

  const filteredToc = useMemo(() => filterTocTree(toc, tocQuery), [toc, tocQuery]);

  if (!open) return null;

  const hasThumbs = Boolean(
    onSelectPage && (pageCount > 0 || (thumbnails && thumbnails.length > 0)),
  );

  const thumbByPage = new Map<number, string>();
  for (const t of thumbnails ?? []) {
    thumbByPage.set(t.index + 1, t.src);
  }

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const registerThumbNode = (pageNumber: number, el: HTMLButtonElement | null) => {
    if (el) thumbNodesRef.current.set(pageNumber, el);
    else thumbNodesRef.current.delete(pageNumber);
  };

  const handleLocatePage = () => {
    const parsed = Number.parseInt(pageSearchInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setPageSearchError('Digite um número de página válido.');
      return;
    }
    if (pageCount > 0 && parsed > pageCount) {
      setPageSearchError(`Esta obra possui ${pageCount} páginas.`);
      return;
    }
    setPageSearchError(null);
    setLocatedPage(parsed);
    const targetRow = Math.floor((parsed - 1) / 3);
    thumbVirtualizer.scrollToIndex(targetRow, { align: 'center', behavior: 'smooth' });
    window.setTimeout(() => {
      const node = thumbNodesRef.current.get(parsed);
      node?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
  };

  const openThumbPreview = (pageNumber: number) => {
    const initial = thumbByPage.get(pageNumber) ?? null;
    setPreviewPage({ pageNumber, src: initial });
    if (!initial && getPageThumbnail) {
      void getPageThumbnail(pageNumber).then((s) => {
        if (s) setPreviewPage((prev) => (prev?.pageNumber === pageNumber ? { pageNumber, src: s } : prev));
      });
    }
  };

  const renderTocItems = (items: TocItem[], prefix = '', depth = 0) => (
    <ul className={depth === 0 ? 'space-y-1' : 'ml-4 space-y-0.5 border-l border-border pl-2'}>
      {items.map((item, idx) => {
        const key = `${prefix}${item.href}-${idx}`;
        const hasChildren = Boolean(item.subitems && item.subitems.length > 0);
        const isExpanded =
          Boolean(tocQuery.trim()) || expandedKeys.has(key) || autoExpandedKeys.has(key);
        const isCurrent = Boolean(
          (currentLocation?.chapterHref &&
            safeDecodeHref(item.href) === safeDecodeHref(currentLocation.chapterHref)) ||
            (currentLocation?.chapterTitle && item.label === currentLocation.chapterTitle),
        );
        const progress = getChapterProgressForItem(item, toc, currentLocation, totalPages);

        return (
          <li key={key}>
            <div className="flex items-start gap-0.5">
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => toggleExpand(key)}
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? 'Recolher subcapítulos' : 'Expandir subcapítulos'}
                  className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle"
                >
                  {isExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              ) : (
                <span className="w-2 shrink-0" aria-hidden="true" />
              )}

              <button
                type="button"
                aria-current={isCurrent ? 'location' : undefined}
                onClick={() => {
                  onSelectToc(item.href);
                  onClose();
                }}
                className={`touch-target min-w-0 flex-1 rounded-[var(--radius-sm)] px-2.5 py-2 text-left transition-colors ${
                  isCurrent
                    ? 'bg-bg-subtle font-semibold text-accent-text ring-1 ring-inset ring-accent/40'
                    : depth === 0
                      ? 'text-sm text-text hover:bg-bg-subtle'
                      : 'text-xs text-text-muted hover:bg-bg-subtle hover:text-text'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate">{item.label}</span>
                  <span className="shrink-0 text-[10px] font-normal text-text-muted">
                    {typeof item.pageNumber === 'number' ? `p.${item.pageNumber}` : ''}
                    {progress !== null ? `${typeof item.pageNumber === 'number' ? ' · ' : ''}${progress}%` : ''}
                  </span>
                </div>
                {progress !== null && progress > 0 && progress < 100 && (
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-[var(--radius-pill)] bg-border">
                    <div
                      className="h-full bg-[var(--accent)]"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                )}
              </button>
            </div>

            {hasChildren && isExpanded && item.subitems && (
              <div className="mt-0.5">{renderTocItems(item.subitems, `${key}/`, depth + 1)}</div>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <div
      role="dialog"
      aria-label="Sumário, miniaturas e marcadores"
      className="fixed inset-0 z-40 flex bg-black/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-80 max-w-[88vw] flex-col border-r border-border bg-bg pb-[var(--safe-bottom)] pl-[var(--safe-left)] pt-[var(--safe-top)] shadow-xl md:w-96"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <div className="flex gap-1" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'toc'}
              onClick={() => setTab('toc')}
              className={`touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium ${
                tab === 'toc' ? 'bg-bg-subtle text-accent-text' : 'text-text-muted hover:bg-bg-subtle'
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              Sumário
            </button>
            {hasThumbs && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'thumbs'}
                onClick={() => setTab('thumbs')}
                className={`touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium ${
                  tab === 'thumbs'
                    ? 'bg-bg-subtle text-accent-text'
                    : 'text-text-muted hover:bg-bg-subtle'
                }`}
              >
                <Grid className="h-3.5 w-3.5" aria-hidden="true" />
                Páginas
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'bookmarks'}
              onClick={() => setTab('bookmarks')}
              className={`touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 text-xs font-medium ${
                tab === 'bookmarks'
                  ? 'bg-bg-subtle text-accent-text'
                  : 'text-text-muted hover:bg-bg-subtle'
              }`}
            >
              <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
              ({bookmarks.length})
            </button>
          </div>
          <ActionTooltip label="Fechar painel" shortcut="Esc">
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar painel"
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </ActionTooltip>
        </div>

        <div ref={scrollAreaRef} className="flex-1 overflow-y-auto p-3">
          {tab === 'toc' && (
            <div className="space-y-3">
              {toc.length > 0 && (
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={tocQuery}
                    onChange={(e) => setTocQuery(e.target.value)}
                    placeholder="Buscar no sumário..."
                    aria-label="Buscar no sumário"
                    className="h-9 w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated pl-8 pr-3 text-xs text-text placeholder:text-text-muted focus:border-accent"
                  />
                </div>
              )}

              {toc.length === 0 ? (
                <p className="py-8 text-center text-xs text-text-muted">
                  Esta obra não possui sumário embutido.
                </p>
              ) : filteredToc.length === 0 ? (
                <p className="py-8 text-center text-xs text-text-muted">
                  Nenhum capítulo encontrado para &ldquo;{tocQuery}&rdquo;.
                </p>
              ) : (
                renderTocItems(filteredToc)
              )}
            </div>
          )}

          {tab === 'thumbs' && hasThumbs && (
            <div className="space-y-3">
              {/* Campo com lupa para localizar a página na grade sem abri-la (Item 4) */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleLocatePage();
                }}
                className="space-y-1"
              >
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={pageCount || undefined}
                      value={pageSearchInput}
                      onChange={(e) => {
                        setPageSearchInput(e.target.value);
                        setPageSearchError(null);
                      }}
                      placeholder={`Localizar página (1–${pageCount})...`}
                      aria-label="Localizar página nas miniaturas"
                      className="h-9 w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated pl-8 pr-2 text-xs text-text placeholder:text-text-muted focus:border-accent"
                    />
                  </div>
                  <ActionTooltip label="Localizar na grade">
                    <button
                      type="submit"
                      aria-label="Localizar miniatura"
                      className="touch-target inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-border bg-bg-elevated text-text transition-colors duration-150 hover:bg-bg-subtle"
                    >
                      <Search className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </ActionTooltip>
                </div>
                {pageSearchError && <p className="text-[11px] text-danger">{pageSearchError}</p>}
                {locatedPage !== null && !pageSearchError && (
                  <p className="text-[11px] text-accent-text">
                    Página {locatedPage} destacada na grade. Toque na miniatura para abrir.
                  </p>
                )}
              </form>

              {previewPage && (
                <div className="space-y-2 rounded-[var(--radius-md)] border border-accent/50 bg-bg-elevated p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-text">
                      Prévia · Página {previewPage.pageNumber}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewPage(null)}
                      aria-label="Fechar prévia"
                      className="rounded-[var(--radius-sm)] p-1 text-text-muted hover:bg-bg-subtle"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {previewPage.src ? (
                    <img
                      src={previewPage.src}
                      alt={`Prévia da página ${previewPage.pageNumber}`}
                      className="mx-auto max-h-56 w-auto rounded-[4px] bg-white object-contain shadow"
                    />
                  ) : (
                    <div className="flex h-36 items-center justify-center rounded-[4px] bg-bg-subtle text-xs text-text-muted">
                      Carregando prévia...
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage?.(previewPage.pageNumber - 1, { peek: true });
                        onClose();
                      }}
                      className="touch-target inline-flex flex-1 items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg text-xs font-medium text-text hover:bg-bg-subtle"
                    >
                      <FlipHorizontal2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Espiar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage?.(previewPage.pageNumber - 1);
                        onClose();
                      }}
                      className="touch-target flex-1 rounded-[var(--radius-sm)] bg-accent-solid text-xs font-medium text-on-accent hover:opacity-90"
                    >
                      Ir para pág. {previewPage.pageNumber}
                    </button>
                  </div>
                </div>
              )}

              <div
                style={{
                  height: `${thumbVirtualizer.getTotalSize()}px`,
                  width: '100%',
                  position: 'relative',
                }}
              >
                {thumbVirtualizer.getVirtualItems().map((vRow) => {
                  const startPage = vRow.index * 3 + 1;
                  const rowPages = [startPage, startPage + 1, startPage + 2].filter(
                    (p) => p <= pageCount,
                  );
                  return (
                    <div
                      key={vRow.key}
                      data-index={vRow.index}
                      ref={thumbVirtualizer.measureElement}
                      style={{
                        position: 'absolute',
                        top: 0,
                        left: 0,
                        width: '100%',
                        transform: `translateY(${vRow.start}px)`,
                      }}
                      className="grid grid-cols-3 gap-2 pb-2"
                    >
                      {rowPages.map((p) => (
                        <LazyThumbCard
                          key={p}
                          pageNumber={p}
                          initialSrc={thumbByPage.get(p)}
                          isActive={currentLocation?.currentPage === p}
                          isSelected={previewPage?.pageNumber === p}
                          isLocated={locatedPage === p}
                          registerNode={registerThumbNode}
                          getPageThumbnail={getPageThumbnail}
                          onClick={() => openThumbPreview(p)}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'bookmarks' && (
            bookmarks.length === 0 ? (
              <p className="py-8 text-center text-xs text-text-muted">
                Nenhum marcador salvo nesta obra.
              </p>
            ) : (
              <ul className="space-y-2">
                {bookmarks.map((bm) => (
                  <li
                    key={bm.id}
                    className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-border bg-bg-elevated p-2"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectBookmark(bm);
                        onClose();
                      }}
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
                    <ActionTooltip label="Excluir marcador">
                      <button
                        type="button"
                        onClick={() => onDeleteBookmark(bm.id)}
                        aria-label="Excluir marcador"
                        className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:text-danger"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </ActionTooltip>
                  </li>
                ))}
              </ul>
            )
          )}
        </div>
      </aside>
    </div>
  );
}
