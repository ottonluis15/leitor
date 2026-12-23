import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  List,
  PenTool,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type { ReaderLocation } from './readerTypes';

interface ReaderHudProps {
  visible: boolean;
  title: string;
  location: ReaderLocation | null;
  isBookmarked: boolean;
  drawMode: boolean;
  onBack: () => void;
  onToggleLeftPanel: () => void;
  onToggleSearch: () => void;
  onToggleBookmark: () => void;
  onToggleDrawMode: () => void;
  onToggleAppearance: () => void;
  onSeekFraction: (fraction: number) => void;
}

export function ReaderHud({
  visible,
  title,
  location,
  isBookmarked,
  drawMode,
  onBack,
  onToggleLeftPanel,
  onToggleSearch,
  onToggleBookmark,
  onToggleDrawMode,
  onToggleAppearance,
  onSeekFraction,
}: ReaderHudProps) {
  const pct = Math.round(location?.percentage ?? 0);

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-bg-elevated/95 px-3 backdrop-blur transition-transform duration-200 ${
          visible ? 'translate-y-0' : '-translate-y-full pointer-events-none'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Voltar"
            className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onToggleLeftPanel}
            aria-label="Abrir sumário e marcadores"
            className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            <List className="h-5 w-5" aria-hidden="true" />
          </button>
          <h1 className="truncate text-sm font-semibold text-text">{title}</h1>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onToggleSearch}
            aria-label="Buscar no livro"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onToggleBookmark}
            aria-label={isBookmarked ? 'Remover marcador' : 'Adicionar marcador'}
            aria-pressed={isBookmarked}
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            {isBookmarked ? (
              <BookmarkCheck className="h-5 w-5 text-accent" aria-hidden="true" />
            ) : (
              <Bookmark className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={onToggleDrawMode}
            aria-label={drawMode ? 'Sair do modo desenho' : 'Ativar modo desenho'}
            aria-pressed={drawMode}
            title="Desenhar (D)"
            className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] ${
              drawMode ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
            }`}
          >
            <PenTool className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onToggleAppearance}
            aria-label="Aparência e configurações de leitura"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
          >
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <footer
        className={`fixed inset-x-0 bottom-0 z-30 border-t border-border bg-bg-elevated/95 px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur transition-transform duration-200 ${
          visible ? 'translate-y-0' : 'translate-y-full pointer-events-none'
        }`}
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round((location?.percentage ?? 0) * 10)}
            aria-label="Progresso de leitura"
            onChange={(e) => onSeekFraction(Number(e.target.value) / 1000)}
            className="w-full accent-[var(--accent-solid)]"
          />
          <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
            <span className="truncate">{location?.chapterTitle ?? title}</span>
            <span className="shrink-0 font-medium">
              {location?.currentPage && location?.totalPages
                ? `Pág. ${location.currentPage} de ${location.totalPages} · `
                : ''}
              {pct}%
            </span>
          </div>
        </div>
      </footer>
    </>
  );
}
