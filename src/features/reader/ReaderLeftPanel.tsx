import { useState } from 'react';
import { Bookmark, Grid, List, Trash2, X } from 'lucide-react';
import type { BookmarkRecord } from '@/types/domain';
import type { TocItem } from './readerTypes';

interface ReaderLeftPanelProps {
  open: boolean;
  onClose: () => void;
  toc: TocItem[];
  bookmarks: BookmarkRecord[];
  thumbnails?: Array<{ index: number; label: string; src: string }>;
  onSelectToc: (href: string) => void;
  onSelectBookmark: (bm: BookmarkRecord) => void;
  onDeleteBookmark: (id: string) => void;
  onSelectPage?: (index: number) => void;
}

type LeftTab = 'toc' | 'thumbs' | 'bookmarks';

export function ReaderLeftPanel({
  open,
  onClose,
  toc,
  bookmarks,
  thumbnails,
  onSelectToc,
  onSelectBookmark,
  onDeleteBookmark,
  onSelectPage,
}: ReaderLeftPanelProps) {
  const [tab, setTab] = useState<LeftTab>('toc');
  if (!open) return null;

  const hasThumbs = Boolean(thumbnails && thumbnails.length > 0 && onSelectPage);

  return (
    <div
      role="dialog"
      aria-label="Sumário, miniaturas e marcadores"
      className="fixed inset-0 z-40 flex bg-black/40 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        className="flex h-full w-80 max-w-[86vw] flex-col border-r border-border bg-bg shadow-xl"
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {tab === 'toc' && (
            toc.length === 0 ? (
              <p className="py-8 text-center text-xs text-text-muted">
                Esta obra não possui sumário embutido.
              </p>
            ) : (
              <ul className="space-y-1">
                {toc.map((item, idx) => (
                  <li key={`${item.href}-${idx}`}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectToc(item.href);
                        onClose();
                      }}
                      className="touch-target w-full rounded-[var(--radius-sm)] px-3 py-2 text-left text-sm text-text hover:bg-bg-subtle"
                    >
                      {item.label}
                    </button>
                    {item.subitems && item.subitems.length > 0 && (
                      <ul className="ml-4 space-y-0.5 border-l border-border pl-2">
                        {item.subitems.map((sub, sIdx) => (
                          <li key={`${sub.href}-${sIdx}`}>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectToc(sub.href);
                                onClose();
                              }}
                              className="touch-target w-full rounded-[var(--radius-sm)] px-2 py-1.5 text-left text-xs text-text-muted hover:bg-bg-subtle hover:text-text"
                            >
                              {sub.label}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )
          )}

          {tab === 'thumbs' && hasThumbs && thumbnails && (
            <div className="grid grid-cols-3 gap-2">
              {thumbnails.map((thumb) => (
                <button
                  key={thumb.index}
                  type="button"
                  onClick={() => {
                    onSelectPage?.(thumb.index);
                    onClose();
                  }}
                  className="flex flex-col items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg-elevated p-1 hover:border-accent"
                >
                  <img
                    src={thumb.src}
                    alt={thumb.label}
                    loading="lazy"
                    className="aspect-[2/3] w-full rounded-[4px] object-cover"
                  />
                  <span className="text-[10px] text-text-muted">{thumb.label}</span>
                </button>
              ))}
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
                    <button
                      type="button"
                      onClick={() => onDeleteBookmark(bm.id)}
                      aria-label="Excluir marcador"
                      className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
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
