import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  hasLayoutDiverged,
  normalizePoint,
  projectPoint,
  type DrawingStroke,
  type LayoutSnapshot,
} from '@/features/poc/anchorEngine';
import { strokeHitsPoint } from './drawingGeometry';
import type { DrawingTool } from './DrawingToolbar';

interface DrawingOverlayProps {
  active: boolean;
  tool: DrawingTool;
  color: string;
  strokes: DrawingStroke[];
  originLayout?: LayoutSnapshot;
  isReflowable: boolean;
  fontSizePx: number;
  onChangeStrokes: (next: DrawingStroke[], snapshot: LayoutSnapshot) => void;
}

export function DrawingOverlay({
  active,
  tool,
  color,
  strokes,
  originLayout,
  isReflowable,
  fontSizePx,
  onChangeStrokes,
}: DrawingOverlayProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [box, setBox] = useState({ width: 800, height: 600 });
  const [draft, setDraft] = useState<DrawingStroke | null>(null);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setBox({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const currentLayout: LayoutSnapshot = {
    containerWidth: box.width,
    containerHeight: box.height,
    fontSizePx,
  };

  const diverged =
    isReflowable &&
    strokes.length > 0 &&
    Boolean(originLayout) &&
    hasLayoutDiverged(currentLayout, originLayout!);

  const eraseAt = (clientX: number, clientY: number) => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const p = normalizePoint(clientX, clientY, rect);
    const filtered = strokes.filter((s) => !strokeHitsPoint(s, p));
    if (filtered.length !== strokes.length) {
      onChangeStrokes(filtered, currentLayout);
    }
  };

  const handleDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!active) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    if (tool === 'eraser') {
      eraseAt(e.clientX, e.clientY);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const point = normalizePoint(e.clientX, e.clientY, rect);
    setDraft({
      id: `${Date.now()}-${Math.random()}`,
      tool,
      color,
      widthRatio: tool === 'pen' ? 0.004 : 0.024,
      points: [point],
    });
  };

  const handleMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!active) return;
    if (tool === 'eraser' && e.buttons === 1) {
      eraseAt(e.clientX, e.clientY);
      return;
    }
    if (!draft) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const point = normalizePoint(e.clientX, e.clientY, rect);
    setDraft({ ...draft, points: [...draft.points, point] });
  };

  const handleUp = () => {
    if (!draft) return;
    const next = [...strokes, draft];
    setDraft(null);
    onChangeStrokes(next, currentLayout);
  };

  const allStrokes = draft ? [...strokes, draft] : strokes;

  if (!active && allStrokes.length === 0) return null;

  return (
    <>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${box.width} ${box.height}`}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        aria-label="Camada de desenho livre sobre a página"
        className={`fixed inset-0 z-20 h-full w-full ${
          active ? 'pointer-events-auto cursor-crosshair touch-none' : 'pointer-events-none'
        }`}
      >
        {allStrokes.map((stroke) => {
          const d = stroke.points
            .map((p, idx) => {
              const pt = projectPoint(p, box.width, box.height);
              return `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <path
              key={stroke.id}
              d={d}
              fill="none"
              stroke={stroke.color}
              strokeOpacity={stroke.tool === 'highlighter' ? 0.38 : 0.95}
              strokeWidth={Math.max(2, stroke.widthRatio * box.width)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
      </svg>

      {diverged && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-20 z-30 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-[var(--radius-pill)] border border-warning bg-bg-elevated/95 px-3 py-1 text-xs font-medium text-warning shadow"
        >
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          Desenhado em outro layout (fonte/tela alterada)
        </div>
      )}
    </>
  );
}
