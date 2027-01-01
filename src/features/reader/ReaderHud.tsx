import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  FlipHorizontal2,
  Keyboard,
  List,
  Maximize2,
  Minimize2,
  PenTool,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { formatPageProgressLabel } from './readerProgress';
import { ReaderSegmentedProgressBar } from './ReaderSegmentedProgressBar';
import type { ReaderLocation } from './readerTypes';

interface ReaderTopBarProps {
  visible: boolean;
  title: string;
  isBookmarked: boolean;
  drawMode: boolean;
  peekActive?: boolean;
  isFullscreen?: boolean;
  showShortcutsButton?: boolean;
  onBack: () => void;
  onToggleLeftPanel: () => void;
  onToggleSearch: () => void;
  onToggleBookmark: () => void;
  onToggleDrawMode: () => void;
  onTogglePeek?: () => void;
  onToggleFullscreen?: () => void;
  onOpenShortcuts?: () => void;
  onToggleAppearance: () => void;
}

/**
 * Barra superior no fluxo flex do leitor (nunca sobrepõe a página),
 * com compensação nativa de área segura no Android (--safe-top/left/right).
 */
export function ReaderTopBar({
  visible,
  title,
  isBookmarked,
  drawMode,
  peekActive = false,
  isFullscreen = false,
  showShortcutsButton = false,
  onBack,
  onToggleLeftPanel,
  onToggleSearch,
  onToggleBookmark,
  onToggleDrawMode,
  onTogglePeek,
  onToggleFullscreen,
  onOpenShortcuts,
  onToggleAppearance,
}: ReaderTopBarProps) {
  return (
    <header
      aria-hidden={!visible}
      className={`flex shrink-0 items-center justify-between gap-2 overflow-hidden bg-bg-elevated transition-[max-height,opacity,padding] duration-200 ease-out ${
        visible
          ? 'max-h-[calc(72px+var(--safe-top))] border-b border-border pb-1 pl-[calc(8px+var(--safe-left))] pr-[calc(8px+var(--safe-right))] pt-[calc(4px+var(--safe-top))] opacity-100'
          : 'pointer-events-none max-h-0 border-b-0 p-0 opacity-0'
      }`}
    >
      <div className="flex min-w-0 items-center gap-1">
        <ActionTooltip label="Voltar" shortcut="Esc">
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={onBack}
            aria-label="Voltar"
            className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        </ActionTooltip>
        <ActionTooltip label="Sumário" shortcut="T">
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={onToggleLeftPanel}
            aria-label="Abrir sumário e marcadores"
            className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
          >
            <List className="h-5 w-5" aria-hidden="true" />
          </button>
        </ActionTooltip>
        <h1 className="truncate text-sm font-semibold text-text">{title}</h1>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        <ActionTooltip label="Buscar" shortcut="Ctrl+F">
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={onToggleSearch}
            aria-label="Buscar no livro"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
        </ActionTooltip>
        {onTogglePeek && (
          <ActionTooltip label={peekActive ? 'Encerrar espiada' : 'Folhear (Page Flip)'}>
            <button
              type="button"
              tabIndex={visible ? 0 : -1}
              onClick={onTogglePeek}
              aria-label={peekActive ? 'Encerrar modo folhear' : 'Folhear sem alterar progresso'}
              aria-pressed={peekActive}
              className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
                peekActive ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
              }`}
            >
              <FlipHorizontal2 className="h-5 w-5" aria-hidden="true" />
            </button>
          </ActionTooltip>
        )}
        <ActionTooltip label={isBookmarked ? 'Remover marcador' : 'Marcador'} shortcut="B">
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={onToggleBookmark}
            aria-label={isBookmarked ? 'Remover marcador' : 'Adicionar marcador'}
            aria-pressed={isBookmarked}
            className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
              isBookmarked ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
            }`}
          >
            <Bookmark
              className={`h-5 w-5 ${isBookmarked ? 'fill-current' : ''}`}
              aria-hidden="true"
            />
          </button>
        </ActionTooltip>
        <ActionTooltip label={drawMode ? 'Sair do desenho' : 'Desenhar'} shortcut="D">
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={onToggleDrawMode}
            aria-label={drawMode ? 'Sair do modo desenho' : 'Ativar modo desenho'}
            aria-pressed={drawMode}
            className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
              drawMode ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
            }`}
          >
            <PenTool className="h-5 w-5" aria-hidden="true" />
          </button>
        </ActionTooltip>
        {onToggleFullscreen && (
          <ActionTooltip
            label={isFullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
            shortcut={isFullscreen ? 'Esc' : 'F11'}
          >
            <button
              type="button"
              tabIndex={visible ? 0 : -1}
              onClick={onToggleFullscreen}
              aria-label={isFullscreen ? 'Sair da tela cheia' : 'Entrar em tela cheia'}
              aria-pressed={isFullscreen}
              className={`touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 ${
                isFullscreen ? 'bg-accent-solid text-on-accent' : 'hover:bg-bg-subtle'
              }`}
            >
              {isFullscreen ? (
                <Minimize2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Maximize2 className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </ActionTooltip>
        )}
        {showShortcutsButton && onOpenShortcuts && (
          <ActionTooltip label="Atalhos" shortcut="?">
            <button
              type="button"
              tabIndex={visible ? 0 : -1}
              onClick={onOpenShortcuts}
              aria-label="Atalhos de teclado"
              className="touch-target hidden items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle md:inline-flex"
            >
              <Keyboard className="h-5 w-5" aria-hidden="true" />
            </button>
          </ActionTooltip>
        )}
        <ActionTooltip label="Aparência e ajustes">
          <button
            type="button"
            tabIndex={visible ? 0 : -1}
            onClick={onToggleAppearance}
            aria-label="Aparência e configurações de leitura"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors duration-150 hover:bg-bg-subtle"
          >
            <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
          </button>
        </ActionTooltip>
      </div>
    </header>
  );
}

interface ReaderBottomBarProps {
  visible: boolean;
  title: string;
  location: ReaderLocation | null;
  rtl?: boolean;
  hasChapters?: boolean;
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
  onOpenGoToPage?: () => void;
  getPageThumbnail?: (pageNumber: number) => Promise<string | null>;
  onSeekPage?: (page: number) => void;
  onSeekFraction: (fraction: number) => void;
}

/**
 * Rodapé no fluxo flex do leitor:
 * - Quando os controles estão ocultos: barra ultrafina segmentada (com prévia de miniatura).
 * - Quando visíveis: slider + botões de capítulo anterior/próximo + progresso por capítulo + "Página X de Y · Z%" clicável.
 */
export function ReaderBottomBar({
  visible,
  title,
  location,
  rtl = false,
  hasChapters = false,
  onPrevChapter,
  onNextChapter,
  onOpenGoToPage,
  getPageThumbnail,
  onSeekPage,
  onSeekFraction,
}: ReaderBottomBarProps) {
  const [scrubbing, setScrubbing] = useState(false);
  const [previewThumb, setPreviewThumb] = useState<{ page: number; src: string | null } | null>(null);
  const scrubTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrubTimerRef.current !== null) window.clearTimeout(scrubTimerRef.current);
    };
  }, []);

  const requestScrubPreview = (page: number) => {
    if (!getPageThumbnail) return;
    setPreviewThumb((prev) => (prev?.page === page ? prev : { page, src: null }));
    if (scrubTimerRef.current !== null) window.clearTimeout(scrubTimerRef.current);
    scrubTimerRef.current = window.setTimeout(() => {
      void getPageThumbnail(page).then((src) => {
        if (src) setPreviewThumb({ page, src });
      });
    }, 90);
  };

  if (!visible) {
    return (
      <ReaderSegmentedProgressBar
        location={location}
        rtl={rtl}
        onSeekPage={onSeekPage}
        onSeekFraction={onSeekFraction}
        getPageThumbnail={getPageThumbnail}
      />
    );
  }

  const totalPages = location?.totalPages && location.totalPages > 0 ? location.totalPages : null;
  const currentPage = location?.currentPage && location.currentPage > 0 ? location.currentPage : 1;
  const label = formatPageProgressLabel(location);
  const chapterPct =
    typeof location?.chapterProgress === 'number' && Number.isFinite(location.chapterProgress)
      ? Math.max(0, Math.min(100, Math.round(location.chapterProgress)))
      : null;

  const isReflow = location?.locatorType === 'cfi';
  const bookPct = Math.max(0, Math.min(100, Math.round(location?.percentage ?? 0)));

  return (
    <footer className="relative shrink-0 border-t border-border bg-bg-elevated pb-[calc(10px+var(--safe-bottom))] pl-[calc(16px+var(--safe-left))] pr-[calc(16px+var(--safe-right))] pt-2.5">
      {scrubbing && previewThumb && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 left-1/2 flex -translate-x-1/2 flex-col items-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg p-1.5 shadow-xl"
        >
          {previewThumb.src && (
            <img
              src={previewThumb.src}
              alt=""
              className="h-20 w-auto rounded-[3px] bg-white object-contain"
            />
          )}
          <span className="whitespace-nowrap text-[11px] font-medium tabular-nums text-text">
            Página {previewThumb.page}
            {totalPages ? ` de ${totalPages}` : ''}
          </span>
        </div>
      )}

      <div className="mx-auto flex max-w-3xl flex-col gap-2">
        {isReflow && chapterPct !== null && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-text-muted">
                {location?.chapterTitle ?? title}
              </span>
              <span className="shrink-0 font-medium tabular-nums text-text">
                Capítulo: {chapterPct}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Progresso no capítulo atual"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={chapterPct}
              className="h-1.5 w-full overflow-hidden rounded-[var(--radius-pill)] bg-border"
            >
              <div
                className="h-full rounded-[var(--radius-pill)] bg-[var(--accent)] transition-[width] duration-150 ease-out"
                style={{ width: `${chapterPct}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col gap-1">
          {isReflow && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-text-muted">Livro</span>
              <span className="font-medium tabular-nums text-text">Livro: {bookPct}%</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            {hasChapters && onPrevChapter && (
              <ActionTooltip label="Capítulo anterior" placement="top">
                <button
                  type="button"
                  onClick={onPrevChapter}
                  aria-label="Capítulo anterior"
                  className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
              </ActionTooltip>
            )}

            {isReflow || !totalPages ? (
              <input
                type="range"
                min={0}
                max={1000}
                value={Math.round((location?.percentage ?? 0) * 10)}
                aria-label="Progresso do livro"
                aria-valuetext={isReflow ? `Livro: ${bookPct}%` : label}
                dir={rtl ? 'rtl' : 'ltr'}
                onChange={(e) => {
                  const frac = Number(e.target.value) / 1000;
                  onSeekFraction(frac);
                }}
                className="w-full accent-[var(--accent-solid)]"
              />
            ) : (
              <input
                type="range"
                min={1}
                max={totalPages}
                step={1}
                value={Math.min(totalPages, currentPage)}
                aria-label="Progresso de leitura"
                aria-valuetext={label}
                dir={rtl ? 'rtl' : 'ltr'}
                onPointerDown={() => setScrubbing(true)}
                onPointerUp={() => setScrubbing(false)}
                onPointerCancel={() => setScrubbing(false)}
                onChange={(e) => {
                  const page = Number(e.target.value);
                  requestScrubPreview(page);
                  if (onSeekPage) onSeekPage(page);
                  else onSeekFraction(page / totalPages);
                }}
                className="w-full accent-[var(--accent-solid)]"
              />
            )}

            {hasChapters && onNextChapter && (
              <ActionTooltip label="Próximo capítulo" placement="top">
                <button
                  type="button"
                  onClick={onNextChapter}
                  aria-label="Próximo capítulo"
                  className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </ActionTooltip>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
          <span className="truncate">
            {location?.chapterTitle ?? title}
            {!isReflow && chapterPct !== null && location?.chapterTitle ? (
              <span className="ml-1.5 text-[11px] tabular-nums opacity-80">
                ({chapterPct}% do cap.)
              </span>
            ) : null}
          </span>
          {onOpenGoToPage ? (
            <ActionTooltip label="Ir para página" shortcut="G" placement="top">
              <button
                type="button"
                onClick={onOpenGoToPage}
                className="shrink-0 rounded-[var(--radius-sm)] px-2 py-1 font-medium tabular-nums text-text transition-colors duration-150 hover:bg-bg-subtle"
              >
                {label}
              </button>
            </ActionTooltip>
          ) : (
            <span className="shrink-0 font-medium tabular-nums">{label}</span>
          )}
        </div>
      </div>
    </footer>
  );
}
