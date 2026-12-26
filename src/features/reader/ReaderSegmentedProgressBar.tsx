import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { formatPageProgressLabel, pageFromFraction } from './readerProgress';
import type { ReaderLocation } from './readerTypes';

interface ReaderSegmentedProgressBarProps {
  location: ReaderLocation | null;
  rtl?: boolean;
  onSeekPage?: (page: number) => void;
  onSeekFraction: (fraction: number) => void;
  getPageThumbnail?: (pageNumber: number) => Promise<string | null>;
}

const MAX_EXACT_SEGMENTS = 80;
const FALLBACK_SEGMENTS = 60;

/**
 * Barra ultrafina segmentada no rodapé (exibida quando os controles estão ocultos).
 * Inclui pré-visualização em miniatura flutuante durante hover/arraste (Item 15)
 * e compensação de área segura inferior no Android (Item 5).
 */
export function ReaderSegmentedProgressBar({
  location,
  rtl = false,
  onSeekPage,
  onSeekFraction,
  getPageThumbnail,
}: ReaderSegmentedProgressBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [hoverInfo, setHoverInfo] = useState<{
    page: number | null;
    pct: number;
    leftPct: number;
    thumb: string | null;
  } | null>(null);

  const totalPages = location?.totalPages && location.totalPages > 0 ? location.totalPages : null;
  const currentPage = location?.currentPage && location.currentPage > 0 ? location.currentPage : null;
  const percentage = Math.max(0, Math.min(100, location?.percentage ?? 0));

  const useExactPages = Boolean(totalPages && totalPages <= MAX_EXACT_SEGMENTS);
  const segmentCount = useExactPages && totalPages ? totalPages : FALLBACK_SEGMENTS;
  const activeCount =
    useExactPages && currentPage
      ? Math.max(1, Math.min(segmentCount, currentPage))
      : Math.max(percentage > 0 ? 1 : 0, Math.round((percentage / 100) * segmentCount));

  const label = formatPageProgressLabel(location);

  useEffect(() => {
    const page = hoverInfo?.page;
    if (!page || !getPageThumbnail) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void getPageThumbnail(page).then((src) => {
        if (cancelled || !src) return;
        setHoverInfo((prev) => (prev && prev.page === page ? { ...prev, thumb: src } : prev));
      });
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hoverInfo?.page, getPageThumbnail]);

  const fractionFromClientX = (clientX: number): { raw: number; logical: number } | null => {
    const el = trackRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const raw = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return { raw, logical: rtl ? 1 - raw : raw };
  };

  const updateHover = (clientX: number) => {
    const frac = fractionFromClientX(clientX);
    if (!frac) return;
    const previewPage = totalPages ? pageFromFraction(frac.logical, totalPages) : null;
    setHoverInfo((prev) => ({
      page: previewPage,
      pct: Math.round(frac.logical * 100),
      leftPct: Math.max(6, Math.min(94, frac.raw * 100)),
      thumb: prev && prev.page === previewPage ? prev.thumb : null,
    }));
  };

  const seekFromClientX = (clientX: number) => {
    const frac = fractionFromClientX(clientX);
    if (!frac) return;
    if (totalPages && onSeekPage) {
      onSeekPage(pageFromFraction(frac.logical, totalPages));
    } else {
      onSeekFraction(frac.logical);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateHover(e.clientX);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    updateHover(e.clientX);
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={0}
      aria-label="Progresso de leitura"
      aria-valuemin={totalPages ? 1 : 0}
      aria-valuemax={totalPages ?? 100}
      aria-valuenow={totalPages ? (currentPage ?? 1) : Math.round(percentage)}
      aria-valuetext={label}
      title={label}
      onMouseLeave={() => {
        if (!draggingRef.current) setHoverInfo(null);
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        draggingRef.current = false;
        setHoverInfo(null);
      }}
      onKeyDown={(e) => {
        if (!totalPages || !currentPage || !onSeekPage) return;
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          onSeekPage(Math.min(totalPages, currentPage + (rtl ? -1 : 1)));
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onSeekPage(Math.max(1, currentPage + (rtl ? 1 : -1)));
        }
      }}
      className="group relative flex min-h-[16px] w-full shrink-0 cursor-pointer select-none items-end bg-bg pb-[calc(4px+var(--safe-bottom))] pl-[calc(6px+var(--safe-left))] pr-[calc(6px+var(--safe-right))] pt-1"
    >
      {hoverInfo && (
        <div
          aria-hidden="true"
          style={{ left: `${hoverInfo.leftPct}%` }}
          className="pointer-events-none fixed bottom-[calc(24px+var(--safe-bottom))] z-40 flex -translate-x-1/2 flex-col items-center gap-1 rounded-[var(--radius-sm)] border border-white/15 bg-black/90 p-1.5 text-[11px] font-medium text-white shadow-lg"
        >
          {hoverInfo.thumb && (
            <img
              src={hoverInfo.thumb}
              alt=""
              className="h-24 w-auto rounded-[3px] bg-white object-contain"
            />
          )}
          <span className="whitespace-nowrap">
            {hoverInfo.page && totalPages
              ? `Pág. ${hoverInfo.page} de ${totalPages} · ${hoverInfo.pct}%`
              : `${hoverInfo.pct}%`}
          </span>
        </div>
      )}

      <div
        className={`flex w-full items-center gap-[2px] transition-[height] duration-150 ${
          hoverInfo ? 'h-[6px]' : 'h-[3px]'
        } ${rtl ? 'flex-row-reverse' : 'flex-row'}`}
      >
        {Array.from({ length: segmentCount }).map((_, idx) => {
          const filled = idx < activeCount;
          const isCurrent = filled && idx === activeCount - 1;
          return (
            <span
              key={idx}
              className={`h-full flex-1 rounded-[1px] transition-colors duration-150 ${
                isCurrent ? 'bg-[var(--accent)]' : filled ? 'bg-[var(--accent)]/75' : 'bg-border'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}
