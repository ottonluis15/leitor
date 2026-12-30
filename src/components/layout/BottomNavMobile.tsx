import { Highlighter, Home, Library, Settings, Table2 } from 'lucide-react';
import { getDictionary } from '@/i18n';
import { useAppStore, type AppRoute } from '@/state/useAppStore';

export function BottomNavMobile() {
  const dict = getDictionary('pt-BR');
  const { route, navigate } = useAppStore();

  const items: Array<{ id: AppRoute; label: string; icon: typeof Home; match: AppRoute[] }> = [
    { id: 'home', label: dict.nav.home, icon: Home, match: ['home'] },
    {
      id: 'library',
      label: dict.nav.library,
      icon: Library,
      match: ['library', 'favorites', 'collections'],
    },
    { id: 'tables', label: dict.nav.tables, icon: Table2, match: ['tables'] },
    { id: 'annotations', label: dict.nav.annotations, icon: Highlighter, match: ['annotations'] },
    { id: 'settings', label: dict.nav.settings, icon: Settings, match: ['settings', 'poc'] },
  ];

  return (
    <nav
      aria-label="Navegação inferior"
      className="fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around border-t border-border bg-bg-elevated/95 pb-[var(--safe-bottom)] pl-[var(--safe-left)] pr-[var(--safe-right)] backdrop-blur"
    >
      {items.map(({ id, label, icon: Icon, match }) => {
        const active = match.includes(route);
        return (
          <button
            key={id}
            type="button"
            onClick={() => navigate(id)}
            aria-current={active ? 'page' : undefined}
            className={`touch-target flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium transition-colors ${
              active ? 'text-accent-text' : 'text-text-muted'
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
