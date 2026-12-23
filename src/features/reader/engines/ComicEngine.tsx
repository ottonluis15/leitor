import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from 'react';
import { AlertCircle } from 'lucide-react';
import { buildComicPageUrl } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import type { BookItem, ComicFitMode, ComicMetadata, ReaderFlowMode } from '@/types/domain';
import type { ReaderHandle, ReaderLocation } from '../readerTypes';

interface ComicEngineProps {
  book: BookItem;
  flowMode: ReaderFlowMode;
  pageTurnAnimation: boolean;
  rtl: boolean;
  doublePage: boolean;
  fitMode: ComicFitMode;
  zoom: number;
  initialLocator: string | null;
  onLocationChange: (loc: ReaderLocation) => void;
  onThumbnailsLoaded: (thumbs: Array<{ index: number; label: string; src: string }>) => void;
}

export const ComicEngine = forwardRef<ReaderHandle, ComicEngineProps>(function ComicEngine(
  {
    book,
    flowMode,
    pageTurnAnimation,
    rtl,
    doublePage,
    fitMode,
    zoom,
    initialLocator,
    onLocationChange,
    onThumbnailsLoaded,
  },
  ref,
) {
  const [meta, setMeta] = useState<ComicMetadata | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [prevIdx, setPrevIdx] = useState<number | null>(null);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const emitLocation = useCallback(
    (idx: number, total: number) => {
      if (total <= 0) return;
      onLocationChange({
        locatorType: 'comic_page',
        locatorValue: String(idx),
        chapterTitle: null,
        currentPage: idx + 1,
        totalPages: total,
        percentage: ((idx + 1) / total) * 100,
      });
    },
    [onLocationChange],
  );

  const step = doublePage ? 2 : 1;
  const total = meta?.pageCount ?? 0;

  const goToIndex = useCallback(
    (next: number) => {
      if (total <= 0) return;
      const clamped = Math.max(0, Math.min(total - 1, next));
      setPrevIdx(pageIdx);
      setDirection(clamped >= pageIdx ? 'next' : 'prev');
      setPageIdx(clamped);
      emitLocation(clamped, total);
    },
    [total, pageIdx, emitLocation],
  );

  useImperativeHandle(ref, () => ({
    prev: () => goToIndex(pageIdx - step),
    next: () => goToIndex(pageIdx + step),
    goToLocator: (locator: string) => {
      const parsed = Number.parseInt(locator, 10);
      if (Number.isFinite(parsed)) goToIndex(parsed);
    },
    goToFraction: (fraction: number) => {
      if (total <= 0) return;
      goToIndex(Math.round(fraction * (total - 1)));
    },
  }));

  useEffect(() => {
    let active = true;
    tauriApi
      .getComicMetadata(book.id)
      .then((loaded) => {
        if (!active) return;
        setMeta(loaded);
        const start = (() => {
          const parsed = initialLocator ? Number.parseInt(initialLocator, 10) : 0;
          return Number.isFinite(parsed)
            ? Math.max(0, Math.min(Math.max(0, loaded.pageCount - 1), parsed))
            : 0;
        })();
        setPageIdx(start);
        emitLocation(start, loaded.pageCount);
        setLoading(false);

        const thumbs = loaded.pageNames.slice(0, 60).map((_, idx) => ({
          index: idx,
          label: `Pág. ${idx + 1}`,
          src: buildComicPageUrl(book.id, idx),
        }));
        onThumbnailsLoaded(thumbs);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Pré-carrega páginas adjacentes em background
  useEffect(() => {
    if (!meta) return;
    const neighbors = [pageIdx - 1, pageIdx + 1, pageIdx + 2];
    for (const idx of neighbors) {
      if (idx >= 0 && idx < meta.pageCount) {
        const img = new Image();
        img.src = buildComicPageUrl(book.id, idx);
      }
    }
  }, [book.id, meta, pageIdx]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-bg text-sm text-text-muted">
        Abrindo {book.format.toUpperCase()}...
      </div>
    );
  }

  if (error || !meta || meta.pageCount === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
        <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
        <p className="max-w-md text-sm text-danger">
          {error ?? 'Nenhuma página de imagem encontrada neste arquivo.'}
        </p>
      </div>
    );
  }

  const sizeClass =
    fitMode === 'height'
      ? 'max-h-[calc(100vh-24px)] w-auto object-contain'
      : fitMode === 'width'
        ? 'w-full max-w-4xl h-auto object-contain'
        : 'max-w-none h-auto';

  if (flowMode === 'scrolled') {
    return (
      <div className="h-full w-full overflow-y-auto bg-black/95 px-2 py-4">
        <div className="mx-auto flex max-w-4xl flex-col items-center gap-2">
          {meta.pageNames.map((_, idx) => (
            <img
              key={idx}
              src={buildComicPageUrl(book.id, idx)}
              alt={`Página ${idx + 1} de ${meta.pageCount}`}
              loading="lazy"
              decoding="async"
              style={{ width: fitMode === 'width' ? `${Math.round(zoom * 100)}%` : undefined }}
              className="max-w-full rounded-[2px] bg-black"
              onClick={() => emitLocation(idx, meta.pageCount)}
            />
          ))}
        </div>
      </div>
    );
  }

  const renderSpread = (startIdx: number) => {
    const indices =
      !doublePage || startIdx >= meta.pageCount - 1
        ? [startIdx]
        : rtl
          ? [startIdx + 1, startIdx]
          : [startIdx, startIdx + 1];

    return (
      <div
        className="flex items-center justify-center gap-1"
        style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
      >
        {indices.map((idx) => (
          <img
            key={`${book.id}-${idx}`}
            src={buildComicPageUrl(book.id, idx)}
            alt={`Página ${idx + 1} de ${meta.pageCount}`}
            className={sizeClass}
          />
        ))}
      </div>
    );
  };

  return (
    <div className="flex h-full w-full items-center justify-center overflow-auto bg-black/95 p-2">
      <PageTurnAnimator
        pageKey={pageIdx}
        direction={rtl ? (direction === 'next' ? 'prev' : 'next') : direction}
        enabled={pageTurnAnimation}
        previousContent={prevIdx !== null ? renderSpread(prevIdx) : undefined}
      >
        {renderSpread(pageIdx)}
      </PageTurnAnimator>
    </div>
  );
});
