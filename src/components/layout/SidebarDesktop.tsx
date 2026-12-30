import {
  BookMarked,
  FolderKanban,
  Heart,
  Highlighter,
  Home,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Table2,
} from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { getDictionary } from '@/i18n';
import { useAppStore, type AppRoute } from '@/state/useAppStore';

export function SidebarDesktop() {
  const dict = getDictionary('pt-BR');
  const { route, navigate, settings, updateSettings } = useAppStore();
  const collapsed = settings.sidebarCollapsed;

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
      className={`flex h-full shrink-0 flex-col border-r border-border bg-bg-elevated pb-[var(--safe-bottom)] pl-[var(--safe-left)] pt-[var(--safe-top)] transition-[width] duration-200 ${
        collapsed ? 'w-[72px]' : 'w-[240px]'
      }`}
    >
      <div className="flex h-16 items-center justify-between gap-2 px-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-accent-solid text-on-accent">
            <BookMarked className="h-5 w-5" aria-hidden="true" />
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-text">{dict.app.title}</p>
              <p className="truncate text-[11px] text-text-muted">{dict.app.subtitle}</p>
            </div>
          )}
        </div>
        {!collapsed && (
          <ActionTooltip label={dict.nav.collapseSidebar}>
            <button
              type="button"
              onClick={() => void updateSettings({ sidebarCollapsed: true })}
              aria-label={dict.nav.collapseSidebar}
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          </ActionTooltip>
        )}
      </div>

      {collapsed && (
        <div className="flex justify-center pb-2">
          <ActionTooltip label={dict.nav.expandSidebar}>
            <button
              type="button"
              onClick={() => void updateSettings({ sidebarCollapsed: false })}
              aria-label={dict.nav.expandSidebar}
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          </ActionTooltip>
        </div>
      )}

      <nav className="flex-1 space-y-1 px-2 py-2">
        {items.map(({ id, label, icon: Icon }) => {
          const active = route === id;
          return (
            <ActionTooltip key={id} label={label} disabled={!collapsed}>
              <button
                type="button"
                onClick={() => navigate(id)}
                aria-current={active ? 'page' : undefined}
                aria-label={label}
                className={`touch-target flex w-full items-center gap-3 rounded-[var(--radius-md)] px-3 py-2.5 text-sm font-medium transition-colors duration-150 ${
                  collapsed ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'bg-bg-subtle text-accent-text'
                    : 'text-text-muted hover:bg-bg-subtle hover:text-text'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {!collapsed && <span className="truncate">{label}</span>}
              </button>
            </ActionTooltip>
          );
        })}
      </nav>

      <div className="border-t border-border p-2">
        <ActionTooltip label={dict.nav.settings} disabled={!collapsed}>
          <button
            type="button"
            onClick={() => navigate('settings')}
            aria-current={route === 'settings' || route === 'poc' ? 'page' : undefined}
            aria-label={dict.nav.settings}
            className={`touch-target flex w-full items-center gap-3 rounded-[var(--radius-md)] px-3 py-2.5 text-sm font-medium transition-colors duration-150 ${
              collapsed ? 'justify-center px-0' : ''
            } ${
              route === 'settings' || route === 'poc'
                ? 'bg-bg-subtle text-accent-text'
                : 'text-text-muted hover:bg-bg-subtle hover:text-text'
            }`}
          >
            <Settings className="h-5 w-5 shrink-0" aria-hidden="true" />
            {!collapsed && <span className="truncate">{dict.nav.settings}</span>}
          </button>
        </ActionTooltip>
      </div>
    </aside>
  );
}
