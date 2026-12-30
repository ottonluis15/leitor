import { BookMarked, FolderKanban, Heart, Highlighter, Home, Library, Settings, Table2 } from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { getDictionary } from '@/i18n';
import { useAppStore, type AppRoute } from '@/state/useAppStore';

export function RailTablet() {
  const dict = getDictionary('pt-BR');
  const { route, navigate } = useAppStore();

  const items: Array<{ id: AppRoute; label: string; icon: typeof Home }> = [
    { id: 'home', label: dict.nav.home, icon: Home },
    { id: 'library', label: dict.nav.library, icon: Library },
    { id: 'favorites', label: dict.nav.favorites, icon: Heart },
    { id: 'collections', label: dict.nav.collections, icon: FolderKanban },
    { id: 'tables', label: dict.nav.tables, icon: Table2 },
    { id: 'annotations', label: dict.nav.annotations, icon: Highlighter },
  ];

  return (
    <aside
      aria-label="Navegação principal"
      className="flex h-full w-[calc(64px+var(--safe-left))] shrink-0 flex-col items-center border-r border-border bg-bg-elevated pb-[calc(12px+var(--safe-bottom))] pl-[var(--safe-left)] pt-[calc(12px+var(--safe-top))]"
    >
      <span
        className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-[var(--radius-md)] bg-accent-solid text-on-accent"
        aria-hidden="true"
      >
        <BookMarked className="h-5 w-5" />
      </span>

      <nav className="flex flex-1 flex-col items-center gap-1">
        {items.map(({ id, label, icon: Icon }) => {
          const active = route === id;
          return (
            <ActionTooltip key={id} label={label}>
              <button
                type="button"
                onClick={() => navigate(id)}
                aria-current={active ? 'page' : undefined}
                aria-label={label}
                className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-md)] transition-colors duration-150 ${
                  active
                    ? 'bg-bg-subtle text-accent-text'
                    : 'text-text-muted hover:bg-bg-subtle hover:text-text'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </button>
            </ActionTooltip>
          );
        })}
      </nav>

      <ActionTooltip label={dict.nav.settings}>
        <button
          type="button"
          onClick={() => navigate('settings')}
          aria-current={route === 'settings' || route === 'poc' ? 'page' : undefined}
          aria-label={dict.nav.settings}
          className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-md)] transition-colors duration-150 ${
            route === 'settings' || route === 'poc'
              ? 'bg-bg-subtle text-accent-text'
              : 'text-text-muted hover:bg-bg-subtle hover:text-text'
          }`}
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
        </button>
      </ActionTooltip>
    </aside>
  );
}
