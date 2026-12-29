import { useState } from 'react';
import { Search, X } from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import type { ReaderSearchHit } from './readerTypes';

interface ReaderSearchPanelProps {
  open: boolean;
  onClose: () => void;
  supported: boolean;
  onSearch: (query: string) => Promise<ReaderSearchHit[]>;
  onSelectHit: (locator: string) => void;
  onClear: () => void;
}

export function ReaderSearchPanel({
  open,
  onClose,
  supported,
  onSearch,
  onSelectHit,
  onClear,
}: ReaderSearchPanelProps) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ReaderSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);

  if (!open) return null;

  const handleSubmit = async () => {
    const q = query.trim();
    if (!q || !supported) return;
    setSearching(true);
    setSearched(true);
    try {
      const results = await onSearch(q);
      setHits(results);
    } finally {
      setSearching(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Buscar dentro da obra"
      className="fixed inset-x-0 top-16 z-40 mx-auto w-[calc(100%-24px)] max-w-lg rounded-[var(--radius-lg)] border border-border bg-bg p-4 shadow-xl"
    >
      <div className="flex items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
          className="relative flex flex-1 items-center gap-2"
        >
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-muted" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={supported ? 'Buscar palavra ou trecho...' : 'Busca indisponível neste formato'}
            disabled={!supported}
            autoFocus
            className="h-11 flex-1 rounded-[var(--radius-md)] border border-border bg-bg-elevated pl-9 pr-3 text-sm text-text"
          />
          <button
            type="submit"
            disabled={!supported || searching || !query.trim()}
            className="touch-target rounded-[var(--radius-md)] bg-accent-solid px-4 text-xs font-medium text-on-accent disabled:opacity-40"
          >
            {searching ? '...' : 'Buscar'}
          </button>
        </form>
        <ActionTooltip label="Fechar busca" shortcut="Esc">
          <button
            type="button"
            onClick={() => {
              onClear();
              onClose();
            }}
            aria-label="Fechar busca"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </ActionTooltip>
      </div>

      {searched && (
        <div className="mt-3 max-h-64 overflow-y-auto border-t border-border pt-2">
          {hits.length === 0 ? (
            <p className="py-4 text-center text-xs text-text-muted">Nenhum resultado encontrado.</p>
          ) : (
            <ul className="divide-y divide-border">
              {hits.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelectHit(hit.locator);
                      onClose();
                    }}
                    className="w-full rounded-[var(--radius-sm)] px-2 py-2 text-left hover:bg-bg-subtle"
                  >
                    <p className="text-[11px] font-semibold text-accent-text">{hit.label}</p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-text">{hit.excerpt}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
