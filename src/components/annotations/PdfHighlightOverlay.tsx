import { memo, useMemo } from 'react';
import { getHighlightColor } from '@/styles/highlightColors';
import {
  useDrawConfig,
  usePageAnnotations,
  useReaderAnnotationsActions,
} from '@/features/reader/ReaderAnnotationsContext';
import { parseNormalizedRects } from './strokeSmoothing';

interface PdfHighlightOverlayProps {
  locatorKey: string;
}

/**
 * Renderiza grifos e comentários salvos (retângulos normalizados 0..1)
 * diretamente sobre a página correspondente do PDF.
 */
export const PdfHighlightOverlay = memo(function PdfHighlightOverlay({
  locatorKey,
}: PdfHighlightOverlayProps) {
  const pageAnnotations = usePageAnnotations(locatorKey);
  const drawConfig = useDrawConfig();
  const { onAnnotationClick } = useReaderAnnotationsActions();

  const highlights = useMemo(
    () =>
      pageAnnotations.filter(
        (a) => (a.kind === 'highlight' || a.kind === 'note') && a.rectsJson,
      ),
    [pageAnnotations],
  );

  if (highlights.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
      aria-label="Grifos da página"
    >
      {highlights.map((ann) => {
        const rects = parseNormalizedRects(ann.rectsJson);
        const colorHex = getHighlightColor(ann.color).solid;
        const hasNote = Boolean(ann.noteText && ann.noteText.trim().length > 0);

        return rects.map((r, idx) => (
          <div
            key={`${ann.id}-${idx}`}
            role={drawConfig.active ? undefined : 'button'}
            tabIndex={drawConfig.active ? undefined : 0}
            aria-label={
              hasNote
                ? `Grifo com nota: ${ann.noteText}`
                : `Grifo: ${ann.quoteExact ?? 'trecho destacado'}`
            }
            title={ann.noteText ?? ann.quoteExact ?? undefined}
            onClick={(e) => {
              if (drawConfig.active) return;
              e.stopPropagation();
              onAnnotationClick?.(ann);
            }}
            onKeyDown={(e) => {
              if (drawConfig.active) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onAnnotationClick?.(ann);
              }
            }}
            style={{
              left: `${(r.x * 100).toFixed(3)}%`,
              top: `${(r.y * 100).toFixed(3)}%`,
              width: `${(r.width * 100).toFixed(3)}%`,
              height: `${(r.height * 100).toFixed(3)}%`,
              backgroundColor: colorHex,
              opacity: 0.34,
              mixBlendMode: 'multiply',
              borderBottom: hasNote ? `2px solid ${colorHex}` : undefined,
            }}
            className={`absolute rounded-[2px] ${
              drawConfig.active ? 'pointer-events-none' : 'pointer-events-auto cursor-pointer'
            }`}
          />
        ));
      })}
    </div>
  );
});
