import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  List,
  PenTool,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { formatPageProgressLabel, pageFromFraction } from './readerProgress';
import { ReaderSegmentedProgressBar } from './ReaderSegmentedProgressBar';
import type { ReaderLocation } from './readerTypes';

interface ReaderTopBarProps {
  visible: boolean;
  title: string;
  isBookmarked: boolean;
  drawMode: boolean;
  onBack: () => void;
  onToggleLeftPanel: () => void;
  onToggleSearch: () => void;
  onToggleBookmark: () => void;
  onToggleDrawMode: () => void;
  onToggleAppearance: () => void;
}

/**
 * Barra superior no fluxo flex do leitor (nunca sobrepõe a página).
 */
export function ReaderTopBar({
  visible,
  title,
  isBookmarked,
  drawMode,
  onBack,
  onToggleLeftPanel,
  onToggleSearch,
  onToggleBookmark,
  onToggleDrawMode,
  onToggleAppearance,
}: ReaderTopBarProps) {
  return (
    <header
      aria-hidden={!visible}
      className={`flex shrink-0 items-center justify-between gap-2 overflow-hidden bg-bg-elevated px-3 transition-[height,opacity] duration-200 ease-out ${
        visible
          ? 'h-14 border-b border-border opacity-100'
          : 'pointer-events-none h-0 border-b-0 opacity-0'
      }`}
    >
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          tabIndex={visible ? 0 : -1}
          onClick={onBack}
          aria-label="Voltar"
          className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          tabIndex={visible ? 0 : -1}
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
          tabIndex={visible ? 0 : -1}
          onClick={onToggleSearch}
          aria-label="Buscar no livro"
          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
        >
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          tabIndex={visible ? 0 : -1}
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
          tabIndex={visible ? 0 : -1}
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
          tabIndex={visible ? 0 : -1}
          onClick={onToggleAppearance}
          aria-label="Aparência e configurações de leitura"
          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
        >
          <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

interface ReaderBottomBarProps {
  visible: boolean;
  title: string;
  location: ReaderLocation | null;
  rtl?: boolean;
  onSeekPage?: (page: number) => void;
  onSeekFraction: (fraction: number) => void;
}

/**
 * Rodapé no fluxo flex do leitor:
 * - Quando os controles estão ocultos: barra ultrafina segmentada.
 * - Quando visíveis: slider completo + capítulo + "Página X de Y · Z%".
 */
export function ReaderBottomBar({
  visible,
  title,
  location,
  rtl = false,
  onSeekPage,
  onSeekFraction,
}: ReaderBottomBarProps) {
  if (!visible) {
    return (
      <ReaderSegmentedProgressBar
        location={location}
        rtl={rtl}
        onSeekPage={onSeekPage}
        onSeekFraction={onSeekFraction}
      />
    );
  }

  const totalPages = location?.totalPages && location.totalPages > 0 ? location.totalPages : null;
  const currentPage = location?.currentPage && location.currentPage > 0 ? location.currentPage : 1;
  const label = formatPageProgressLabel(location);

  return (
    <footer className="shrink-0 border-t border-border bg-bg-elevated px-4 py-2.5 pb-[calc(10px+env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-3xl flex-col gap-1.5">
        {totalPages ? (
          <input
            type="range"
            min={1}
            max={totalPages}
            step={1}
            value={Math.min(totalPages, currentPage)}
            aria-label="Progresso de leitura"
            aria-valuetext={label}
            dir={rtl ? 'rtl' : 'ltr'}
            onChange={(e) => {
              const page = Number(e.target.value);
              if (onSeekPage) onSeekPage(page);
              else onSeekFraction(page / totalPages);
            }}
            className="w-full accent-[var(--accent-solid)]"
          />
        ) : (
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round((location?.percentage ?? 0) * 10)}
            aria-label="Progresso de leitura"
            aria-valuetext={label}
            dir={rtl ? 'rtl' : 'ltr'}
            onChange={(e) => {
              const frac = Number(e.target.value) / 1000;
              if (totalPages && onSeekPage) onSeekPage(pageFromFraction(frac, totalPages));
              else onSeekFraction(frac);
            }}
            className="w-full accent-[var(--accent-solid)]"
          />
        )}
        <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
          <span className="truncate">{location?.chapterTitle ?? title}</span>
          <span className="shrink-0 font-medium">{label}</span>
        </div>
      </div>
    </footer>
  );
}
