import { useRef, useState, type PointerEvent } from 'react';
import { formatPageProgressLabel, pageFromFraction } from './readerProgress';
import type { ReaderLocation } from './readerTypes';

interface ReaderSegmentedProgressBarProps {
  location: ReaderLocation | null;
  rtl?: boolean;
  onSeekPage?: (page: number) => void;
  onSeekFraction: (fraction: number) => void;
}

const MAX_EXACT_SEGMENTS = 80;
const FALLBACK_SEGMENTS = 60;

/**
 * Barra ultrafina segmentada no rodapé (exibida quando os controles estão ocultos).
 * Inspirada no visual minimalista solicitado: fina em repouso e interativa ao clique/arraste.
 */
export function ReaderSegmentedProgressBar({
  location,
  rtl = false,
  onSeekPage,
  onSeekFraction,
}: ReaderSegmentedProgressBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [hovered, setHovered] = useState(false);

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

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const rawFrac = (clientX - rect.left) / rect.width;
    const clamped = Math.max(0, Math.min(1, rawFrac));
    const fraction = rtl ? 1 - clamped : clamped;

    if (totalPages && onSeekPage) {
      onSeekPage(pageFromFraction(fraction, totalPages));
    } else {
      onSeekFraction(fraction);
    }
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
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
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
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
      className="group relative flex h-4 w-full shrink-0 cursor-pointer select-none items-end bg-[#18191B] px-1.5 pb-1"
    >
      {hovered && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-5 right-3 rounded-[var(--radius-sm)] bg-black/85 px-2 py-1 text-[11px] font-medium text-white shadow"
        >
          {label}
        </div>
      )}

      <div
        className={`flex w-full items-center gap-[2px] transition-[height] duration-150 ${
          hovered ? 'h-[6px]' : 'h-[3px]'
        } ${rtl ? 'flex-row-reverse' : 'flex-row'}`}
      >
        {Array.from({ length: segmentCount }).map((_, idx) => {
          const filled = idx < activeCount;
          const isCurrent = filled && idx === activeCount - 1;
          return (
            <span
              key={idx}
              className={`h-full flex-1 rounded-[1px] transition-colors duration-150 ${
                isCurrent
                  ? 'bg-[#E58352]'
                  : filled
                    ? 'bg-[var(--accent)]'
                    : 'bg-white/20'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}
