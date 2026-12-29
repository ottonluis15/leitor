import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';

export interface FocalPoint {
  x: number;
  y: number;
}

export interface PinchGpuTransform {
  relScale: number;
  targetZoom: number;
  tx: number;
  ty: number;
}

function resetGpuTransform(el: HTMLElement | null | undefined): void {
  if (!el) return;
  el.style.transform = '';
  el.style.transformOrigin = '';
  el.style.willChange = '';
}

function applyGpuTransform(el: HTMLElement | null | undefined, tf: PinchGpuTransform): void {
  if (!el) return;
  el.style.transformOrigin = '0 0';
  el.style.willChange = 'transform';
  el.style.transform = `translate3d(${tf.tx.toFixed(2)}px, ${tf.ty.toFixed(2)}px, 0) scale(${tf.relScale.toFixed(4)})`;
}

/**
 * Calcula novo `scrollLeft`/`scrollTop` para manter exatamente o ponto focal
 * sob os dedos/cursor ao alterar o zoom de `prevZoom` para `nextZoom`.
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
 * Calcula a transformação GPU instantânea durante pinça ou Ctrl+scroll (zero `setState`),
 * mantendo o ponto focal inicial colado exatamente no ponto médio atual dos dedos/cursor.
 */
export function computePinchGpuTransform(
  startZoom: number,
  startDist: number,
  currDist: number,
  startMidInContent: FocalPoint,
  currMidInContent: FocalPoint,
  minZoom: number,
  maxZoom: number,
): PinchGpuTransform {
  const safeStartDist = Math.max(12, startDist);
  const rawZoom = startZoom * (Math.max(12, currDist) / safeStartDist);
  const targetZoom = Math.max(minZoom, Math.min(maxZoom, rawZoom));
  const relScale = targetZoom / Math.max(0.1, startZoom);
  const tx = currMidInContent.x - startMidInContent.x * relScale;
  const ty = currMidInContent.y - startMidInContent.y * relScale;
  return { relScale, targetZoom, tx, ty };
}

/** Calcula o próximo zoom contínuo para Ctrl+rolagem do mouse no PC. */
export function computeWheelZoomTarget(
  currentZoom: number,
  deltaY: number,
  minZoom: number,
  maxZoom: number,
): number {
  const clampedDelta = Math.max(-240, Math.min(240, Number.isFinite(deltaY) ? deltaY : 0));
  const next = currentZoom * Math.exp(-clampedDelta * 0.0018);
  return Math.max(minZoom, Math.min(maxZoom, Math.round(next * 1000) / 1000));
}

/**
 * Detecta se dois toques consecutivos configuram um toque duplo.
 */
export function isDoubleTap(
  prev: { time: number; x: number; y: number } | null,
  next: { time: number; x: number; y: number },
  maxDelayMs = 260,
  maxDistancePx = 32,
): boolean {
  if (!prev) return false;
  const dt = next.time - prev.time;
  if (dt <= 0 || dt > maxDelayMs) return false;
  return Math.hypot(next.x - prev.x, next.y - prev.y) <= maxDistancePx;
}

interface UseViewportZoomPanOptions {
  containerRef: RefObject<HTMLElement | null>;
  /** Elemento interno que recebe `transform: translate3d(...) scale(...)` via GPU durante pinça/wheel. */
  contentRef?: RefObject<HTMLElement | null>;
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  doubleTapZoom?: number;
  drawMode?: boolean;
  /** Quando `true` (ex.: modo paginado), só captura arraste de 1 dedo se houver zoom > 1 ou overflow horizontal. */
  paginatedMode?: boolean;
  /** Callback de toque simples atrasado em touch/pen para evitar abrir a barra no 1º toque de um toque duplo. */
  onSingleTap?: (clientX: number, clientY: number) => void;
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
 * Controlador unificado de gestos para Android e desktop (v0.5.0):
 * - Pinça contínua (2 dedos) 100% GPU via `transform: translate3d(...) scale(...)` em rAF,
 *   medida contra `contentRef`, mantendo o `transform` até o `useLayoutEffect` do novo zoom
 *   (zero salto ao soltar os dedos!).
 * - PC: `Ctrl + rolagem do mouse` com prévia GPU centrada no cursor e commit debounced.
 * - Arraste (pan) 2D fluido quando ampliado ou com overflow horizontal (sem conflitar com virada de página em HQ).
 * - Toque duplo com atraso cancelável no toque simples (nunca pisca a barra de ferramentas!).
 */
export function useViewportZoomPan({
  containerRef,
  contentRef,
  zoom,
  minZoom = 0.5,
  maxZoom = 4,
  doubleTapZoom = 2,
  drawMode = false,
  paginatedMode = false,
  onSingleTap,
  onZoomChange,
}: UseViewportZoomPanOptions) {
  const [commitSeq, setCommitSeq] = useState(0);
  const pointersRef = useRef<Map<number, PointerPos>>(new Map());
  const pinchRef = useRef<{
    startDist: number;
    startZoom: number;
    startMidInContainer: FocalPoint;
    startMidInContent: FocalPoint;
    startScrollLeft: number;
    startScrollTop: number;
    latestZoom: number;
    latestMidInContainer: FocalPoint;
    latestTransform: PinchGpuTransform;
  } | null>(null);
  const wheelZoomRef = useRef<{
    startZoom: number;
    startCursorInContainer: FocalPoint;
    startCursorInContent: FocalPoint;
    startScrollLeft: number;
    startScrollTop: number;
    latestZoom: number;
    latestTransform: PinchGpuTransform;
  } | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const panRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    pendingDx: number;
    pendingDy: number;
    moved: boolean;
  } | null>(null);
  const pinchRafRef = useRef<number | null>(null);
  const panRafRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const pendingScrollRef = useRef<{ left: number; top: number; clearGpu?: boolean } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const zoomRef = useRef(zoom);
  const onZoomChangeRef = useRef(onZoomChange);
  const onSingleTapRef = useRef(onSingleTap);

  useEffect(() => {
    zoomRef.current = zoom;
    onZoomChangeRef.current = onZoomChange;
    onSingleTapRef.current = onSingleTap;
  }, [zoom, onZoomChange, onSingleTap]);

  useEffect(() => {
    return () => {
      if (pinchRafRef.current !== null) window.cancelAnimationFrame(pinchRafRef.current);
      if (panRafRef.current !== null) window.cancelAnimationFrame(panRafRef.current);
      if (wheelCommitTimerRef.current !== null) window.clearTimeout(wheelCommitTimerRef.current);
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
    };
  }, []);

  // Limpa transform GPU e aplica scroll focal atomicamente APÓS o React atualizar o layout com o novo zoom.
  useLayoutEffect(() => {
    const pending = pendingScrollRef.current;
    const container = containerRef.current;
    if (!pending) return;
    pendingScrollRef.current = null;
    if (pending.clearGpu) {
      resetGpuTransform(contentRef?.current);
    }
    if (container) {
      container.scrollLeft = pending.left;
      container.scrollTop = pending.top;
    }
  }, [zoom, commitSeq, containerRef, contentRef]);

  const cancelSingleTapTimer = useCallback(() => {
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  const applyZoomAtPoint = useCallback(
    (nextRaw: number, clientX: number, clientY: number) => {
      const container = containerRef.current;
      const clamped = Math.max(minZoom, Math.min(maxZoom, Math.round(nextRaw * 1000) / 1000));
      const prev = zoomRef.current;
      if (container && Math.abs(clamped - prev) > 0.002) {
        const rect = container.getBoundingClientRect();
        const pos = computeFocalScroll(
          { left: container.scrollLeft, top: container.scrollTop },
          { x: clientX - rect.left, y: clientY - rect.top },
          prev,
          clamped,
        );
        pendingScrollRef.current = { ...pos, clearGpu: true };
      }
      if (Math.abs(clamped - prev) <= 0.002) {
        resetGpuTransform(contentRef?.current);
        return;
      }
      zoomRef.current = clamped;
      onZoomChangeRef.current?.(clamped);
    },
    [containerRef, contentRef, minZoom, maxZoom],
  );

  const commitWheelZoom = useCallback(() => {
    const wz = wheelZoomRef.current;
    if (!wz) return;
    wheelZoomRef.current = null;
    const finalZoom = Math.max(minZoom, Math.min(maxZoom, Math.round(wz.latestZoom * 1000) / 1000));
    const ratio = finalZoom / Math.max(0.1, wz.startZoom);
    const contentX = wz.startScrollLeft + wz.startCursorInContainer.x;
    const contentY = wz.startScrollTop + wz.startCursorInContainer.y;
    pendingScrollRef.current = {
      left: Math.max(0, contentX * ratio - wz.startCursorInContainer.x),
      top: Math.max(0, contentY * ratio - wz.startCursorInContainer.y),
      clearGpu: true,
    };
    if (Math.abs(finalZoom - wz.startZoom) > 0.002) {
      zoomRef.current = finalZoom;
      onZoomChangeRef.current?.(finalZoom);
    } else {
      setCommitSeq((s) => s + 1);
    }
  }, [minZoom, maxZoom]);

  // Previne zoom nativo do WebView Android em multi-touch e suporta Ctrl+scroll no PC.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleTouchMoveNative = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
      }
    };

    const handleWheelNative = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();

      const cRect = container.getBoundingClientRect();
      const contentEl = contentRef?.current;
      const contentRect = contentEl?.getBoundingClientRect() ?? cRect;
      const cursorInContainer = { x: e.clientX - cRect.left, y: e.clientY - cRect.top };
      const cursorInContent = { x: e.clientX - contentRect.left, y: e.clientY - contentRect.top };

      let wz = wheelZoomRef.current;
      if (!wz) {
        wz = {
          startZoom: zoomRef.current,
          startCursorInContainer: cursorInContainer,
          startCursorInContent: cursorInContent,
          startScrollLeft: container.scrollLeft,
          startScrollTop: container.scrollTop,
          latestZoom: zoomRef.current,
          latestTransform: { relScale: 1, targetZoom: zoomRef.current, tx: 0, ty: 0 },
        };
        wheelZoomRef.current = wz;
      }

      const nextZoom = computeWheelZoomTarget(wz.latestZoom, e.deltaY, minZoom, maxZoom);
      const relScale = nextZoom / Math.max(0.1, wz.startZoom);
      const tx = cursorInContent.x - wz.startCursorInContent.x * relScale;
      const ty = cursorInContent.y - wz.startCursorInContent.y * relScale;
      wz.latestZoom = nextZoom;
      wz.latestTransform = { relScale, targetZoom: nextZoom, tx, ty };

      applyGpuTransform(contentEl, wz.latestTransform);

      if (wheelCommitTimerRef.current !== null) {
        window.clearTimeout(wheelCommitTimerRef.current);
      }
      wheelCommitTimerRef.current = window.setTimeout(() => {
        wheelCommitTimerRef.current = null;
        commitWheelZoom();
      }, 120);
    };

    container.addEventListener('touchmove', handleTouchMoveNative, { passive: false });
    container.addEventListener('wheel', handleWheelNative, { passive: false });
    return () => {
      container.removeEventListener('touchmove', handleTouchMoveNative);
      container.removeEventListener('wheel', handleWheelNative);
    };
  }, [containerRef, contentRef, minZoom, maxZoom, commitWheelZoom]);

  const commitPinch = useCallback(() => {
    const pinch = pinchRef.current;
    if (!pinch) return;
    pinchRef.current = null;
    if (pinchRafRef.current !== null) {
      window.cancelAnimationFrame(pinchRafRef.current);
      pinchRafRef.current = null;
    }

    const finalZoom = Math.max(
      minZoom,
      Math.min(maxZoom, Math.round(pinch.latestZoom * 1000) / 1000),
    );
    const ratio = finalZoom / Math.max(0.1, pinch.startZoom);
    const contentX = pinch.startScrollLeft + pinch.startMidInContainer.x;
    const contentY = pinch.startScrollTop + pinch.startMidInContainer.y;

    // NÃO limpa transform GPU aqui: mantém até o `useLayoutEffect` do React atualizar o tamanho real!
    pendingScrollRef.current = {
      left: Math.max(0, contentX * ratio - pinch.latestMidInContainer.x),
      top: Math.max(0, contentY * ratio - pinch.latestMidInContainer.y),
      clearGpu: true,
    };

    if (Math.abs(finalZoom - pinch.startZoom) > 0.002) {
      zoomRef.current = finalZoom;
      onZoomChangeRef.current?.(finalZoom);
    } else {
      setCommitSeq((s) => s + 1);
    }
  }, [minZoom, maxZoom]);

  const shouldSuppressClick = useCallback(
    () => performance.now() < suppressClickUntilRef.current,
    [],
  );

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-pdf-text], button, input, textarea, a')) return;

      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size >= 2) {
        cancelSingleTapTimer();
        const container = containerRef.current;
        const cRect = container?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const contentRect = contentRef?.current?.getBoundingClientRect() ?? cRect;
        const scrollLeft = container?.scrollLeft ?? 0;
        const scrollTop = container?.scrollTop ?? 0;
        const [a, b] = Array.from(pointersRef.current.values()) as [PointerPos, PointerPos];
        const mid = midpoint(a, b);
        const startMidInContainer = { x: mid.x - cRect.left, y: mid.y - cRect.top };
        const startMidInContent = { x: mid.x - contentRect.left, y: mid.y - contentRect.top };

        pinchRef.current = {
          startDist: Math.max(12, dist(a, b)),
          startZoom: zoomRef.current,
          startMidInContainer,
          startMidInContent,
          startScrollLeft: scrollLeft,
          startScrollTop: scrollTop,
          latestZoom: zoomRef.current,
          latestMidInContainer: startMidInContainer,
          latestTransform: { relScale: 1, targetZoom: zoomRef.current, tx: 0, ty: 0 },
        };
        panRef.current = null;
        suppressClickUntilRef.current = performance.now() + 550;
        return;
      }

      if (drawMode || pointersRef.current.size > 1) return;

      const container = containerRef.current;
      const hasHorizontalOverflow =
        container !== null && container.scrollWidth > container.clientWidth + 4;
      const hasVerticalOverflow =
        container !== null && container.scrollHeight > container.clientHeight + 4;

      // Em modo paginado com zoom 100% sem overflow horizontal, não captura pan para liberar arraste de página (Item 7).
      const shouldPan = paginatedMode
        ? zoomRef.current > 1.02 || hasHorizontalOverflow
        : zoomRef.current > 1.02 || hasHorizontalOverflow || hasVerticalOverflow;

      if (shouldPan) {
        panRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          pendingDx: 0,
          pendingDy: 0,
          moved: false,
        };
      }
    },
    [containerRef, contentRef, drawMode, paginatedMode, cancelSingleTapTimer],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const container = containerRef.current;

      // Pinça com 2 dedos: APENAS transform GPU contínuo via rAF (zero re-render React!).
      const pinch = pinchRef.current;
      if (pinch && pointersRef.current.size >= 2) {
        const cRect = container?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const contentRect = contentRef?.current?.getBoundingClientRect() ?? cRect;
        const [a, b] = Array.from(pointersRef.current.values()) as [PointerPos, PointerPos];
        const currDist = Math.max(12, dist(a, b));
        const currMid = midpoint(a, b);
        const currMidInContainer = { x: currMid.x - cRect.left, y: currMid.y - cRect.top };
        const currMidInContent = {
          x: currMid.x - contentRect.left,
          y: currMid.y - contentRect.top,
        };

        const tf = computePinchGpuTransform(
          pinch.startZoom,
          pinch.startDist,
          currDist,
          pinch.startMidInContent,
          currMidInContent,
          minZoom,
          maxZoom,
        );
        pinch.latestZoom = tf.targetZoom;
        pinch.latestMidInContainer = currMidInContainer;
        pinch.latestTransform = tf;
        suppressClickUntilRef.current = performance.now() + 550;

        if (pinchRafRef.current === null) {
          pinchRafRef.current = window.requestAnimationFrame(() => {
            pinchRafRef.current = null;
            const activePinch = pinchRef.current;
            if (!activePinch) return;
            applyGpuTransform(contentRef?.current, activePinch.latestTransform);
          });
        }
        return;
      }

      // Pan com 1 dedo / mouse quando ampliado (batched em rAF).
      const pan = panRef.current;
      if (!pan || pan.pointerId !== e.pointerId || !container) return;

      const totalDist = Math.hypot(e.clientX - pan.startX, e.clientY - pan.startY);
      if (!pan.moved && totalDist < 8) return;

      pan.moved = true;
      cancelSingleTapTimer();
      pan.pendingDx += e.clientX - pan.lastX;
      pan.pendingDy += e.clientY - pan.lastY;
      pan.lastX = e.clientX;
      pan.lastY = e.clientY;
      suppressClickUntilRef.current = performance.now() + 300;

      if (panRafRef.current === null) {
        panRafRef.current = window.requestAnimationFrame(() => {
          panRafRef.current = null;
          const activePan = panRef.current;
          const c = containerRef.current;
          if (!activePan || !c) return;
          c.scrollLeft -= activePan.pendingDx;
          c.scrollTop -= activePan.pendingDy;
          activePan.pendingDx = 0;
          activePan.pendingDy = 0;
        });
      }
    },
    [containerRef, contentRef, minZoom, maxZoom, cancelSingleTapTimer],
  );

  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const wasPinching = pinchRef.current !== null;
      const pan = panRef.current;
      const didPanMove = Boolean(pan && pan.pointerId === e.pointerId && pan.moved);

      pointersRef.current.delete(e.pointerId);
      if (wasPinching && pointersRef.current.size < 2) {
        commitPinch();
      }
      if (pan && pan.pointerId === e.pointerId) {
        panRef.current = null;
      }

      if (wasPinching || didPanMove || drawMode || e.button !== 0) return;

      // Em touch/pen: adia toque simples por 240 ms para toque duplo NUNCA abrir/fechar a barra (Item 11).
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        const now = performance.now();
        const current = { time: now, x: e.clientX, y: e.clientY };
        if (isDoubleTap(lastTapRef.current, current)) {
          lastTapRef.current = null;
          cancelSingleTapTimer();
          suppressClickUntilRef.current = now + 480;
          const nextZoom = zoomRef.current > 1.2 ? 1 : doubleTapZoom;
          applyZoomAtPoint(nextZoom, e.clientX, e.clientY);
        } else {
          lastTapRef.current = current;
          if (onSingleTapRef.current) {
            suppressClickUntilRef.current = now + 450;
            const tapX = e.clientX;
            const tapY = e.clientY;
            cancelSingleTapTimer();
            singleTapTimerRef.current = window.setTimeout(() => {
              singleTapTimerRef.current = null;
              onSingleTapRef.current?.(tapX, tapY);
            }, 240);
          }
        }
      }
    },
    [applyZoomAtPoint, commitPinch, doubleTapZoom, drawMode, cancelSingleTapTimer],
  );

  const onPointerCancel = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      pointersRef.current.delete(e.pointerId);
      if (pinchRef.current && pointersRef.current.size < 2) {
        commitPinch();
      }
      if (panRef.current?.pointerId === e.pointerId) panRef.current = null;
      cancelSingleTapTimer();
    },
    [commitPinch, cancelSingleTapTimer],
  );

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
