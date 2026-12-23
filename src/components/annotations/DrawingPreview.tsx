import { projectPoint } from '@/features/poc/anchorEngine';
import { parseDrawingPayload } from './drawingGeometry';

interface DrawingPreviewProps {
  drawingJson: string | null;
}

export function DrawingPreview({ drawingJson }: DrawingPreviewProps) {
  const { strokes } = parseDrawingPayload(drawingJson);
  const w = 240;
  const h = 120;

  if (strokes.length === 0) {
    return (
      <p className="text-xs italic text-text-muted">Desenho vazio (0 traços).</p>
    );
  }

  return (
    <div className="overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg p-1">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-24 w-full"
        role="img"
        aria-label={`Miniatura de desenho livre com ${strokes.length} traço(s)`}
      >
        {strokes.map((stroke) => {
          const d = stroke.points
            .map((p, idx) => {
              const pt = projectPoint(p, w, h);
              return `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <path
              key={stroke.id}
              d={d}
              fill="none"
              stroke={stroke.color}
              strokeOpacity={stroke.tool === 'highlighter' ? 0.4 : 0.95}
              strokeWidth={Math.max(1.5, stroke.widthRatio * w)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
      </svg>
      <p className="px-1 pt-0.5 text-[11px] text-text-muted">{strokes.length} traço(s)</p>
    </div>
  );
}
