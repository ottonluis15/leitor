import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { useBreakpoint } from '@/hooks/useBreakpoint';
import { useAppStore } from '@/state/useAppStore';
import { ToastUndo } from '@/components/common/ToastUndo';
import { BookManageModal } from '@/components/book/BookManageModal';
import { SidebarDesktop } from './SidebarDesktop';
import { RailTablet } from './RailTablet';
import { BottomNavMobile } from './BottomNavMobile';
import { TopBar } from './TopBar';

export function AppShell({ children }: { children: ReactNode }) {
  const breakpoint = useBreakpoint();
  const { navigate, route, selectedBook, setSelectedBook, bumpLibrary } = useAppStore();
  const isMobile = breakpoint === 'mobile';

  return (
    <div className="flex h-full w-full overflow-hidden bg-bg text-text">
      {breakpoint === 'desktop' && <SidebarDesktop />}
      {breakpoint === 'tablet' && <RailTablet />}

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar compact={isMobile} />
        <main
          className={`flex-1 overflow-y-auto pl-[calc(16px+var(--safe-left))] pr-[calc(16px+var(--safe-right))] py-6 md:pl-[calc(24px+var(--safe-left))] md:pr-[calc(24px+var(--safe-right))] ${
            isMobile ? 'pb-[calc(112px+var(--safe-bottom))]' : 'pb-[calc(32px+var(--safe-bottom))]'
          }`}
        >
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>

      {isMobile && (
        <>
          {route !== 'import' && (
            <button
              type="button"
              onClick={() => navigate('import')}
              aria-label="Importar livros ou pastas"
              className="fixed bottom-[calc(80px+var(--safe-bottom))] right-[calc(16px+var(--safe-right))] z-30 inline-flex h-14 w-14 items-center justify-center rounded-[var(--radius-pill)] bg-accent-solid text-on-accent shadow-lg transition-transform active:scale-95"
            >
              <Plus className="h-6 w-6" aria-hidden="true" />
            </button>
          )}
          <BottomNavMobile />
        </>
      )}

      <BookManageModal
        book={selectedBook}
        onClose={() => setSelectedBook(null)}
        onChanged={bumpLibrary}
      />

      <ToastUndo />
    </div>
  );
}
