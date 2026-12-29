import { FolderPlus, Search, X } from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { getDictionary } from '@/i18n';
import { useAppStore } from '@/state/useAppStore';

interface TopBarProps {
  compact?: boolean;
}

export function TopBar({ compact = false }: TopBarProps) {
  const dict = getDictionary('pt-BR');
  const { searchQuery, setSearchQuery, route, navigate } = useAppStore();

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    if (value.trim().length > 0 && route !== 'library' && route !== 'favorites') {
      navigate('library');
    }
  };

  return (
    <header className="sticky top-0 z-20 flex min-h-[calc(64px+var(--safe-top))] shrink-0 items-center justify-between gap-3 border-b border-border bg-bg/95 pb-2 pl-[calc(16px+var(--safe-left))] pr-[calc(16px+var(--safe-right))] pt-[calc(8px+var(--safe-top))] backdrop-blur">
      {!compact && <div className="hidden w-24 shrink-0 lg:block" aria-hidden="true" />}

      <div className="relative mx-auto w-full max-w-xl">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder={dict.nav.searchPlaceholder}
          aria-label={dict.nav.searchPlaceholder}
          className="h-11 w-full rounded-[var(--radius-pill)] border border-border bg-bg-elevated pl-10 pr-10 text-sm text-text placeholder:text-text-muted focus:border-accent"
        />
        {searchQuery && (
          <ActionTooltip label="Limpar busca">
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Limpar busca"
              className="touch-target absolute right-1 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded-[var(--radius-pill)] text-text-muted transition-colors duration-150 hover:text-text"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </ActionTooltip>
        )}
      </div>

      {!compact && (
        <ActionTooltip label="Importar obras">
          <button
            type="button"
            onClick={() => navigate('import')}
            className="touch-target inline-flex shrink-0 items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent transition-opacity duration-150 hover:opacity-90"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>{dict.nav.import}</span>
          </button>
        </ActionTooltip>
      )}
    </header>
  );
}
