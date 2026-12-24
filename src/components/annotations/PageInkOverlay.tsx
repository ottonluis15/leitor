import { memo, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  hasLayoutDiverged,
  normalizePoint,
  type DrawingStroke,
  type LayoutSnapshot,
  type NormalizedPoint,
} from '@/features/poc/anchorEngine';
import {
  useDrawConfig,
  usePageAnnotations,
  useReaderAnnotationsActions,
} from '@/features/reader/ReaderAnnotationsContext';
import { parseDrawingPayload, strokeHitsPoint } from './drawingGeometry';
import { computeEffectiveWidthRatio, isInvertedEraser, isLikelyPalm } from './penInput';
import { buildSmoothSvgPath, smoothNormalizedPoint } from './strokeSmoothing';

interface PageInkOverlayProps {
  locatorKey: string;
  isLightBackground: boolean;
  isReflowable?: boolean;
  fontSizePx?: number;
}

/**
 * Camada vetorial filha direta da própria página (`absolute inset-0`).
 * Coordenadas sempre normalizadas [0..1] relativas ao retângulo da página.
 *
 * Inspirada no `page_ink_layer.dart` do StudyNotes:
 * - Durante o traço, atualiza o `<path>` ao vivo diretamente no DOM (zero re-render da página!).
 * - Estabilizador exponencial + curvas quadráticas suaves.
 * - Rejeição de palma, ponta borracha de stylus e cancelamento automático em multi-toque (pinça).
 * - `mix-blend-mode: multiply` no marca-texto sobre fundos claros.
 * - `touch-action: none` quando ativo (impede rolagem acidental enquanto desenha).
 */
export const PageInkOverlay = memo(function PageInkOverlay({
  locatorKey,
  isLightBackground,
  isReflowable = false,
  fontSizePx = 18,
}: PageInkOverlayProps) {
  const pageAnnotations = usePageAnnotations(locatorKey);
  const drawConfig = useDrawConfig();
  const { commitPageStrokes } = useReaderAnnotationsActions();

  const svgRef = useRef<SVGSVGElement | null>(null);
  const livePathRef = useRef<SVGPathElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activeTouchesRef = useRef<Set<number>>(new Set());
  const livePointsRef = useRef<NormalizedPoint[]>([]);
  const liveStrokeMetaRef = useRef<{
    tool: 'pen' | 'highlighter';
    color: string;
    widthRatio: number;
  } | null>(null);

  const [box, setBox] = useState({ width: 670, height: 950 });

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

  const drawingAnn = useMemo(
    () => pageAnnotations.find((a) => a.kind === 'drawing') ?? null,
    [pageAnnotations],
  );
  const payload = useMemo(
    () => parseDrawingPayload(drawingAnn?.drawingJson ?? null),
    [drawingAnn?.drawingJson],
  );
  const strokes = payload.strokes;

  const currentLayout: LayoutSnapshot = {
    containerWidth: box.width,
    containerHeight: box.height,
    fontSizePx,
  };

  const diverged =
    isReflowable &&
    strokes.length > 0 &&
    Boolean(payload.originLayout) &&
    hasLayoutDiverged(currentLayout, payload.originLayout!);

  const clearLivePath = () => {
    livePointsRef.current = [];
    liveStrokeMetaRef.current = null;
    const pathEl = livePathRef.current;
    if (pathEl) {
      pathEl.setAttribute('d', '');
    }
  };

  const paintLivePath = () => {
    const pathEl = livePathRef.current;
    const meta = liveStrokeMetaRef.current;
    if (!pathEl || !meta) return;
    const d = buildSmoothSvgPath(livePointsRef.current, box.width, box.height);
    pathEl.setAttribute('d', d);
    pathEl.setAttribute('stroke', meta.color);
    pathEl.setAttribute('stroke-opacity', meta.tool === 'highlighter' ? '0.36' : '0.95');
    pathEl.setAttribute('stroke-width', String(Math.max(1.5, meta.widthRatio * box.width)));
    pathEl.style.mixBlendMode =
      meta.tool === 'highlighter' && isLightBackground ? 'multiply' : 'normal';
  };

  const eraseAt = (clientX: number, clientY: number) => {
    const el = svgRef.current;
    if (!el || !commitPageStrokes) return;
    const rect = el.getBoundingClientRect();
    const p = normalizePoint(clientX, clientY, rect);
    const filtered = strokes.filter((s) => !strokeHitsPoint(s, p, 0.032));
    if (filtered.length !== strokes.length) {
      commitPageStrokes(locatorKey, filtered, currentLayout);
    }
  };

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!drawConfig.active) return;
    if (isLikelyPalm(e)) return;

    if (e.pointerType === 'touch') {
      activeTouchesRef.current.add(e.pointerId);
      // Dois ou mais dedos simultâneos: cancela traço em andamento para liberar pinça/pan.
      if (activeTouchesRef.current.size >= 2) {
        activePointerIdRef.current = null;
        clearLivePath();
        return;
      }
    }

    if (e.button !== 0 && !isInvertedEraser(e)) return;

    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignora se captura falhar em webviews específicos
    }

    const useEraser = drawConfig.tool === 'eraser' || isInvertedEraser(e);
    if (useEraser) {
      activePointerIdRef.current = e.pointerId;
      eraseAt(e.clientX, e.clientY);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const rawPoint = normalizePoint(e.clientX, e.clientY, rect);
    const baseRatio =
      (drawConfig.tool === 'pen' ? 0.0042 : 0.026) * drawConfig.widthScale;
    const widthRatio = computeEffectiveWidthRatio(baseRatio, e.pointerType, e.pressure);

    activePointerIdRef.current = e.pointerId;
    livePointsRef.current = [{ ...rawPoint, pressure: e.pressure || 0.55 }];
    liveStrokeMetaRef.current = {
      tool: drawConfig.tool === 'highlighter' ? 'highlighter' : 'pen',
      color: drawConfig.color,
      widthRatio,
    };
    paintLivePath();
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!drawConfig.active || activePointerIdRef.current !== e.pointerId) return;
    if (isLikelyPalm(e)) return;
    if (e.pointerType === 'touch' && activeTouchesRef.current.size >= 2) {
      activePointerIdRef.current = null;
      clearLivePath();
      return;
    }

    e.stopPropagation();
    const useEraser = drawConfig.tool === 'eraser' || isInvertedEraser(e);
    if (useEraser) {
      eraseAt(e.clientX, e.clientY);
      return;
    }

    const meta = liveStrokeMetaRef.current;
    const el = svgRef.current;
    if (!meta || !el) return;

    const rect = el.getBoundingClientRect();
    const raw = normalizePoint(e.clientX, e.clientY, rect);
    const prev = livePointsRef.current[livePointsRef.current.length - 1] ?? null;
    const smoothed = smoothNormalizedPoint(
      prev,
      { ...raw, pressure: e.pressure || 0.55 },
      drawConfig.stabilizer,
    );

    if (prev && Math.hypot(smoothed.x - prev.x, smoothed.y - prev.y) < 0.0018) {
      return;
    }

    livePointsRef.current.push(smoothed);
    paintLivePath();
  };

  const finalizePointer = (e: PointerEvent<SVGSVGElement>, cancelled: boolean) => {
    if (e.pointerType === 'touch') {
      activeTouchesRef.current.delete(e.pointerId);
    }
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;

    const meta = liveStrokeMetaRef.current;
    const pts = livePointsRef.current;
    clearLivePath();

    if (cancelled || !meta || pts.length === 0 || !commitPageStrokes) return;

    const newStroke: DrawingStroke = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      tool: meta.tool,
      color: meta.color,
      widthRatio: meta.widthRatio,
      points: pts,
    };
    commitPageStrokes(locatorKey, [...strokes, newStroke], currentLayout);
  };

  const handleClick = (e: MouseEvent<SVGSVGElement>) => {
    if (drawConfig.active) {
      e.stopPropagation();
    }
  };

  if (!drawConfig.active && strokes.length === 0) return null;

  return (
    <>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${box.width} ${box.height}`}
        preserveAspectRatio="none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finalizePointer(e, false)}
        onPointerCancel={(e) => finalizePointer(e, true)}
        onClick={handleClick}
        aria-label="Camada de desenho livre da página"
        className={`absolute inset-0 z-20 h-full w-full ${
          drawConfig.active
            ? 'pointer-events-auto cursor-crosshair touch-none select-none'
            : 'pointer-events-none'
        }`}
      >
        {strokes.map((stroke) => {
          const d = buildSmoothSvgPath(stroke.points, box.width, box.height);
          if (!d) return null;
          return (
            <path
              key={stroke.id}
              d={d}
              fill="none"
              stroke={stroke.color}
              strokeOpacity={stroke.tool === 'highlighter' ? 0.36 : 0.95}
              strokeWidth={Math.max(1.5, stroke.widthRatio * box.width)}
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                mixBlendMode:
                  stroke.tool === 'highlighter' && isLightBackground ? 'multiply' : 'normal',
              }}
            />
          );
        })}
        <path
          ref={livePathRef}
          d=""
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>

      {diverged && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-3 z-30 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-[var(--radius-pill)] border border-warning bg-bg-elevated/95 px-2.5 py-1 text-[11px] font-medium text-warning shadow"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Desenhado em outro layout
        </div>
      )}
    </>
  );
});
