import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';

export interface FocalPoint {
  x: number;
  y: number;
}

/**
 * Calcula novo `scrollLeft`/`scrollTop` para manter exatamente o ponto focal
 * sob os dedos ao alterar o zoom de `prevZoom` para `nextZoom`.
 */
export function computeFocalScroll(
  scroll: { left: number; top: number },
  focalInContainer: FocalPoint,
  prevZoom: number,
  nextZoom: number,
): { left: number; top: number } {
  const safePrev = Math.max(0.1, prevZoom);
  const ratio = nextZoom / safePrev;
  const contentX = scroll.left + focalInContainer.x;
  const contentY = scroll.top + focalInContainer.y;
  return {
    left: Math.max(0, contentX * ratio - focalInContainer.x),
    top: Math.max(0, contentY * ratio - focalInContainer.y),
  };
}

/**
 * Detecta se dois toques consecutivos configuram um toque duplo.
 */
export function isDoubleTap(
  prev: { time: number; x: number; y: number } | null,
  next: { time: number; x: number; y: number },
  maxDelayMs = 300,
  maxDistancePx = 32,
): boolean {
  if (!prev) return false;
  const dt = next.time - prev.time;
  if (dt <= 0 || dt > maxDelayMs) return false;
  return Math.hypot(next.x - prev.x, next.y - prev.y) <= maxDistancePx;
}

interface UseViewportZoomPanOptions {
  containerRef: RefObject<HTMLElement | null>;
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  doubleTapZoom?: number;
  drawMode?: boolean;
  onZoomChange?: (nextZoom: number) => void;
}

interface PointerPos {
  x: number;
  y: number;
}

function dist(a: PointerPos, b: PointerPos): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: PointerPos, b: PointerPos): PointerPos {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Controlador de gestos reutilizável para Android/desktop:
 * - Pinça (2 dedos) centrada exatamente no ponto focal entre os dedos
 * - Arraste (pan) nas 2 direções quando `zoom > 1` ou há overflow
 * - Toque duplo para ampliar (~2x) ou restaurar (1x) sem virar página por engano
 * - Compatível com modo desenho (1 dedo desenha, 2 dedos fazem pinça/zoom)
 */
export function useViewportZoomPan({
  containerRef,
  zoom,
  minZoom = 0.5,
  maxZoom = 4,
  doubleTapZoom = 2,
  drawMode = false,
  onZoomChange,
}: UseViewportZoomPanOptions) {
  const pointersRef = useRef<Map<number, PointerPos>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    lastMid: PointerPos;
  } | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const pendingScrollRef = useRef<{ left: number; top: number } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const zoomRef = useRef(zoom);
  const onZoomChangeRef = useRef(onZoomChange);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    onZoomChangeRef.current = onZoomChange;
  });

  // Aplica scroll focal logo após o React atualizar dimensões com o novo zoom.
  useEffect(() => {
    const pending = pendingScrollRef.current;
    const container = containerRef.current;
    if (!pending || !container) return;
    pendingScrollRef.current = null;
    window.requestAnimationFrame(() => {
      container.scrollLeft = pending.left;
      container.scrollTop = pending.top;
    });
  }, [zoom, containerRef]);

  const applyZoomAtPoint = useCallback(
    (nextRaw: number, clientX: number, clientY: number) => {
      const container = containerRef.current;
      const clamped = Math.max(minZoom, Math.min(maxZoom, Math.round(nextRaw * 100) / 100));
      const prev = zoomRef.current;
      if (container && Math.abs(clamped - prev) > 0.005) {
        const rect = container.getBoundingClientRect();
        pendingScrollRef.current = computeFocalScroll(
          { left: container.scrollLeft, top: container.scrollTop },
          { x: clientX - rect.left, y: clientY - rect.top },
          prev,
          clamped,
        );
      }
      zoomRef.current = clamped;
      onZoomChangeRef.current?.(clamped);
    },
    [containerRef, minZoom, maxZoom],
  );

  const shouldSuppressClick = useCallback(
    () => performance.now() < suppressClickUntilRef.current,
    [],
  );

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      // Nunca interfere com seleção de texto ou botões internos
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-pdf-text], button, input, textarea, a')) return;

      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 2) {
        const [a, b] = Array.from(pointersRef.current.values()) as [PointerPos, PointerPos];
        pinchRef.current = {
          startDist: Math.max(12, dist(a, b)),
          startZoom: zoomRef.current,
          lastMid: midpoint(a, b),
        };
        panRef.current = null;
        suppressClickUntilRef.current = performance.now() + 450;
        return;
      }

      if (drawMode || pointersRef.current.size > 1) return;

      const container = containerRef.current;
      const hasOverflow =
        container !== null &&
        (container.scrollWidth > container.clientWidth + 4 ||
          container.scrollHeight > container.clientHeight + 4);

      if (zoomRef.current > 1.02 || hasOverflow) {
        panRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          moved: false,
        };
      }
    },
    [containerRef, drawMode],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const container = containerRef.current;

      // Pinça com 2 dedos
      if (pinchRef.current && pointersRef.current.size >= 2) {
        const [a, b] = Array.from(pointersRef.current.values()) as [PointerPos, PointerPos];
        const currDist = Math.max(12, dist(a, b));
        const currMid = midpoint(a, b);
        const scale = currDist / pinchRef.current.startDist;
        const targetZoom = pinchRef.current.startZoom * scale;

        if (container) {
          container.scrollLeft -= currMid.x - pinchRef.current.lastMid.x;
          container.scrollTop -= currMid.y - pinchRef.current.lastMid.y;
        }
        pinchRef.current.lastMid = currMid;
        applyZoomAtPoint(targetZoom, currMid.x, currMid.y);
        suppressClickUntilRef.current = performance.now() + 450;
        return;
      }

      // Pan com 1 dedo / mouse quando ampliado
      const pan = panRef.current;
      if (!pan || pan.pointerId !== e.pointerId || !container) return;

      const totalDist = Math.hypot(e.clientX - pan.startX, e.clientY - pan.startY);
      if (!pan.moved && totalDist < 8) return;

      pan.moved = true;
      const dx = e.clientX - pan.lastX;
      const dy = e.clientY - pan.lastY;
      pan.lastX = e.clientX;
      pan.lastY = e.clientY;
      container.scrollLeft -= dx;
      container.scrollTop -= dy;
      suppressClickUntilRef.current = performance.now() + 260;
    },
    [applyZoomAtPoint, containerRef],
  );

  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const wasPinching = pinchRef.current !== null;
      const pan = panRef.current;
      const didPanMove = Boolean(pan && pan.pointerId === e.pointerId && pan.moved);

      pointersRef.current.delete(e.pointerId);
      if (pointersRef.current.size < 2) {
        pinchRef.current = null;
      }
      if (pan && pan.pointerId === e.pointerId) {
        panRef.current = null;
      }

      if (wasPinching || didPanMove || drawMode || e.button !== 0) return;

      // Toque duplo (amplia para ~2x centrado no toque ou volta para 1x)
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        const now = performance.now();
        const current = { time: now, x: e.clientX, y: e.clientY };
        if (isDoubleTap(lastTapRef.current, current)) {
          lastTapRef.current = null;
          suppressClickUntilRef.current = now + 450;
          const nextZoom = zoomRef.current > 1.25 ? 1 : doubleTapZoom;
          applyZoomAtPoint(nextZoom, e.clientX, e.clientY);
        } else {
          lastTapRef.current = current;
        }
      }
    },
    [applyZoomAtPoint, doubleTapZoom, drawMode],
  );

  const onPointerCancel = useCallback((e: PointerEvent<HTMLElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
  }, []);

  return {
    shouldSuppressClick,
    gestureHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}
