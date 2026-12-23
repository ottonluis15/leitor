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
          className={`flex-1 overflow-y-auto px-4 py-6 md:px-6 ${
            isMobile ? 'pb-28' : 'pb-8'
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
              className="fixed bottom-20 right-4 z-30 inline-flex h-14 w-14 items-center justify-center rounded-[var(--radius-pill)] bg-accent-solid text-on-accent shadow-lg transition-transform active:scale-95"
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
