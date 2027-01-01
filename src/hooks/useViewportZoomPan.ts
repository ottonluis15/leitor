import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from 'react';
import {
  applyRubberBand,
  clampCamera,
  computeCameraBounds,
  computeFocalScroll,
  computePinchGpuTransform,
  computeWheelZoomTarget,
  isDoubleTap,
  SPATIAL_DOUBLE_TAP_ZOOM,
  SPATIAL_MAX_ZOOM,
  SPATIAL_MIN_ZOOM,
  stepCameraInertia,
  zoomCameraAroundPoint,
  type CameraBounds,
  type CameraState,
  type FocalPoint,
  type PinchGpuTransform,
} from '@/features/reader/zoomController';

export {
  computeFocalScroll,
  computePinchGpuTransform,
  computeWheelZoomTarget,
  isDoubleTap,
  type CameraBounds,
  type CameraState,
  type FocalPoint,
  type PinchGpuTransform,
};

function applyCameraTransform(el: HTMLElement | null | undefined, cam: CameraState): void {
  if (!el) return;
  const isIdentity =
    Math.abs(cam.scale - 1) <= 0.001 && Math.abs(cam.tx) <= 0.25 && Math.abs(cam.ty) <= 0.25;
  if (isIdentity) {
    el.style.transform = '';
    el.style.transformOrigin = '';
    el.style.willChange = '';
    return;
  }
  el.style.transformOrigin = '0 0';
  el.style.willChange = 'transform';
  el.style.transform = `translate3d(${cam.tx.toFixed(2)}px, ${cam.ty.toFixed(2)}px, 0) scale(${cam.scale.toFixed(4)})`;
}

interface UseViewportZoomPanOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null>;
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  doubleTapZoom?: number;
  drawMode?: boolean;
  /** Quando `true` (paginado), câmera 2D pura GPU (tx/ty/scale). Quando `false` (rolagem), tx GPU + scrollTop vertical. */
  paginatedMode?: boolean;
  awaitRenderReady?: boolean;
  /** Mantém o layout CSS base em escala 100% e dirige zoom/movimento 100% pela câmera GPU. */
  gpuCameraMode?: boolean;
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
 * Controlador unificado de câmera 2D GPU (zoom contínuo + pan livre + inércia + bordas elásticas):
 * - Acompanha o dedo 1:1 em todas as direções (incluindo diagonal) sem re-renderizar o React.
 * - Transição perfeita entre pinça (2 dedos) e arraste (1 dedo) sem levantar a mão nem dar saltos.
 * - Resistência elástica (rubber-band) nas bordas, retorno suave e inércia exponencial ao soltar.
 * - Ao reduzir até ~100%, retorna suavemente centralizada.
 * - Com zoom ativo (`isZoomed === true`), arrastar nunca vira a página.
 * - Desktop: arrastar com o mouse, roda comum para mover quando ampliado, Ctrl+roda centrado no cursor.
 */
export function useViewportZoomPan({
  containerRef,
  contentRef,
  zoom,
  minZoom = SPATIAL_MIN_ZOOM,
  maxZoom = SPATIAL_MAX_ZOOM,
  doubleTapZoom = SPATIAL_DOUBLE_TAP_ZOOM,
  drawMode = false,
  paginatedMode = false,
  onSingleTap,
  onZoomChange,
}: UseViewportZoomPanOptions) {
  const [containerEl, setContainerEl] = useState<HTMLElement | null>(null);
  const [isZoomed, setIsZoomed] = useState(zoom > 1.02);
  const [isDragging, setIsDragging] = useState(false);

  const cameraRef = useRef<CameraState>({ scale: Math.max(minZoom, Math.min(maxZoom, zoom)), tx: 0, ty: 0 });
  const pointersRef = useRef<Map<number, PointerPos>>(new Map());
  const pinchAnchorRef = useRef<{
    startDist: number;
    startMid: FocalPoint;
    startCamera: CameraState;
    startScrollTop: number;
  } | null>(null);
  const panAnchorRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTx: number;
    startTy: number;
    startScrollTop: number;
    moved: boolean;
  } | null>(null);
  const velocitySamplesRef = useRef<Array<{ t: number; x: number; y: number }>>([]);
  const velocityRef = useRef<{ vx: number; vy: number }>({ vx: 0, vy: 0 });
  const animRafRef = useRef<number | null>(null);
  const drawRafRef = useRef<number | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const zoomEmitTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef(0);
  const lastCommittedZoomRef = useRef(zoom);

  const onZoomChangeRef = useRef(onZoomChange);
  const onSingleTapRef = useRef(onSingleTap);
  const paginatedRef = useRef(paginatedMode);
  const drawModeRef = useRef(drawMode);

  useEffect(() => {
    onZoomChangeRef.current = onZoomChange;
    onSingleTapRef.current = onSingleTap;
    paginatedRef.current = paginatedMode;
    drawModeRef.current = drawMode;
  }, [onZoomChange, onSingleTap, paginatedMode, drawMode]);

  const stopAnimation = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  }, []);

  const cancelSingleTapTimer = useCallback(() => {
    if (singleTapTimerRef.current !== null) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
  }, []);

  const measureSizes = useCallback(() => {
    const container = containerRef.current;
    const content = contentRef?.current;
    const vw = container?.clientWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 960);
    const vh = container?.clientHeight ?? (typeof window !== 'undefined' ? window.innerHeight : 720);
    const cw = content ? Math.max(content.offsetWidth, content.scrollWidth, vw) : vw;
    const ch = content ? Math.max(content.offsetHeight, content.scrollHeight, vh) : vh;
    return {
      viewport: { width: Math.max(1, vw), height: Math.max(1, vh) },
      content: { width: Math.max(1, cw), height: Math.max(1, ch) },
    };
  }, [containerRef, contentRef]);

  const getBounds = useCallback(
    (scale: number): CameraBounds => {
      const { viewport, content } = measureSizes();
      if (!paginatedRef.current) {
        // Em rolagem vertical, tx usa limites GPU e ty fica em [0..0] (vertical usa scrollTop nativo).
        const horiz = computeCameraBounds(viewport, content, scale);
        return { minTx: horiz.minTx, maxTx: horiz.maxTx, minTy: 0, maxTy: 0 };
      }
      return computeCameraBounds(viewport, content, scale);
    },
    [measureSizes],
  );

  const scheduleGpuFlush = useCallback(() => {
    if (drawRafRef.current !== null) return;
    drawRafRef.current = window.requestAnimationFrame(() => {
      drawRafRef.current = null;
      applyCameraTransform(contentRef?.current, cameraRef.current);
    });
  }, [contentRef]);

  const flushCameraNow = useCallback(
    (cam: CameraState) => {
      cameraRef.current = cam;
      applyCameraTransform(contentRef?.current, cam);
    },
    [contentRef],
  );

  const emitZoomDebounced = useCallback((nextScale: number, immediate = false) => {
    const rounded = Math.round(nextScale * 1000) / 1000;
    const zoomedFlag = rounded > 1.02;
    setIsZoomed((prev) => (prev === zoomedFlag ? prev : zoomedFlag));

    if (zoomEmitTimerRef.current !== null) {
      window.clearTimeout(zoomEmitTimerRef.current);
      zoomEmitTimerRef.current = null;
    }

    const commit = () => {
      if (Math.abs(lastCommittedZoomRef.current - rounded) <= 0.002) return;
      lastCommittedZoomRef.current = rounded;
      onZoomChangeRef.current?.(rounded);
    };

    if (immediate) commit();
    else {
      zoomEmitTimerRef.current = window.setTimeout(() => {
        zoomEmitTimerRef.current = null;
        commit();
      }, 90);
    }
  }, []);

  const animateCameraTo = useCallback(
    (target: CameraState, durationMs = 220) => {
      stopAnimation();
      const start = { ...cameraRef.current };
      const startTime = performance.now();
      const tick = (now: number) => {
        const rawT = Math.max(0, Math.min(1, (now - startTime) / Math.max(1, durationMs)));
        const eased = 1 - Math.pow(1 - rawT, 3);
        const next: CameraState = {
          scale: start.scale + (target.scale - start.scale) * eased,
          tx: start.tx + (target.tx - start.tx) * eased,
          ty: start.ty + (target.ty - start.ty) * eased,
        };
        flushCameraNow(next);
        if (rawT < 1) {
          animRafRef.current = window.requestAnimationFrame(tick);
        } else {
          animRafRef.current = null;
          emitZoomDebounced(target.scale, true);
        }
      };
      animRafRef.current = window.requestAnimationFrame(tick);
    },
    [stopAnimation, flushCameraNow, emitZoomDebounced],
  );

  const startInertiaAndSpring = useCallback(() => {
    stopAnimation();
    const cam = cameraRef.current;

    // Ao reduzir até ~100%, retorna suavemente centralizada!
    if (cam.scale <= 1.03 && cam.scale >= 0.97) {
      const bounds = getBounds(1);
      const target = clampCamera({ scale: 1, tx: 0, ty: 0 }, bounds);
      animateCameraTo(target, 220);
      return;
    }

    const bounds = getBounds(cam.scale);
    const vx0 = velocityRef.current.vx;
    const vy0 = paginatedRef.current ? velocityRef.current.vy : 0;
    const speed = Math.hypot(vx0, vy0);
    const clamped = clampCamera(cam, bounds);
    const isOut = Math.abs(cam.tx - clamped.tx) > 0.5 || Math.abs(cam.ty - clamped.ty) > 0.5;

    if (speed < 0.04 && !isOut) {
      emitZoomDebounced(cam.scale, true);
      return;
    }

    let lastTime = performance.now();
    let v = { vx: vx0, vy: vy0 };
    const tick = (now: number) => {
      const dt = now - lastTime;
      lastTime = now;
      const step = stepCameraInertia(cameraRef.current, v, bounds, dt);
      v = step.velocity;
      flushCameraNow(step.camera);
      if (step.settled) {
        animRafRef.current = null;
        velocityRef.current = { vx: 0, vy: 0 };
        emitZoomDebounced(step.camera.scale, true);
      } else {
        animRafRef.current = window.requestAnimationFrame(tick);
      }
    };
    animRafRef.current = window.requestAnimationFrame(tick);
  }, [stopAnimation, getBounds, animateCameraTo, flushCameraNow, emitZoomDebounced]);

  const resetZoomSmooth = useCallback(() => {
    const bounds = getBounds(1);
    const target = clampCamera({ scale: 1, tx: 0, ty: 0 }, bounds);
    animateCameraTo(target, 200);
  }, [getBounds, animateCameraTo]);

  // Sincroniza mudanças externas vindas de atalhos (Ctrl +/-/0) ou controles de aparência.
  useEffect(() => {
    const clamped = Math.max(minZoom, Math.min(maxZoom, zoom));
    if (Math.abs(clamped - lastCommittedZoomRef.current) <= 0.002) return;
    lastCommittedZoomRef.current = clamped;

    const current = cameraRef.current;
    if (Math.abs(clamped - current.scale) <= 0.005) return;

    if (clamped <= 1.01 && clamped >= 0.99) {
      resetZoomSmooth();
      return;
    }

    const { viewport } = measureSizes();
    const center = { x: viewport.width / 2, y: viewport.height / 2 };
    const zoomed = zoomCameraAroundPoint(current, center, center, clamped, minZoom, maxZoom);
    const bounds = getBounds(zoomed.scale);
    const target = clampCamera(zoomed, bounds);
    if (!paginatedRef.current && containerRef.current) {
      const c = containerRef.current;
      const safePrev = Math.max(0.1, current.scale);
      const contentY = (c.scrollTop + center.y) / safePrev;
      c.scrollTop = Math.max(0, contentY * target.scale - center.y);
      target.ty = 0;
    }
    animateCameraTo(target, 180);
  }, [zoom, minZoom, maxZoom, containerRef, measureSizes, getBounds, animateCameraTo, resetZoomSmooth]);

  // Ao trocar modo paginado/rolagem, limpa translação residual e atualiza bounds.
  useEffect(() => {
    stopAnimation();
    const scale = cameraRef.current.scale;
    const bounds = getBounds(scale);
    const next = Math.abs(scale - 1) <= 0.02
      ? { scale: 1, tx: 0, ty: 0 }
      : clampCamera(cameraRef.current, bounds);
    flushCameraNow(next);
  }, [paginatedMode, getBounds, stopAnimation, flushCameraNow]);

  useEffect(() => {
    return () => {
      stopAnimation();
      if (drawRafRef.current !== null) window.cancelAnimationFrame(drawRafRef.current);
      if (wheelCommitTimerRef.current !== null) window.clearTimeout(wheelCommitTimerRef.current);
      if (zoomEmitTimerRef.current !== null) window.clearTimeout(zoomEmitTimerRef.current);
      cancelSingleTapTimer();
    };
  }, [stopAnimation, cancelSingleTapTimer]);

  const attachContainer = useCallback(
    (node: HTMLElement | null) => {
      (containerRef as { current: HTMLElement | null }).current = node;
      setContainerEl((prev) => (prev === node ? prev : node));
    },
    [containerRef],
  );

  // Mantido por compatibilidade de assinatura com PdfEngine.
  const notifyRenderReady = useCallback(() => {
    applyCameraTransform(contentRef?.current, cameraRef.current);
  }, [contentRef]);

  const reanchorPanFromRemainingPointer = useCallback(
    (pointerId: number, pos: PointerPos) => {
      const container = containerRef.current;
      pinchAnchorRef.current = null;
      panAnchorRef.current = {
        pointerId,
        startX: pos.x,
        startY: pos.y,
        startTx: cameraRef.current.tx,
        startTy: cameraRef.current.ty,
        startScrollTop: container?.scrollTop ?? 0,
        moved: true,
      };
      velocitySamplesRef.current = [{ t: performance.now(), x: pos.x, y: pos.y }];
      velocityRef.current = { vx: 0, vy: 0 };
    },
    [containerRef],
  );

  const startPinchAnchor = useCallback(() => {
    const container = containerRef.current;
    const cRect = container?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const entries = Array.from(pointersRef.current.values());
    if (entries.length < 2) return;
    const a = entries[0]!;
    const b = entries[1]!;
    const mid = midpoint(a, b);
    panAnchorRef.current = null;
    pinchAnchorRef.current = {
      startDist: Math.max(12, dist(a, b)),
      startMid: { x: mid.x - cRect.left, y: mid.y - cRect.top },
      startCamera: { ...cameraRef.current },
      startScrollTop: container?.scrollTop ?? 0,
    };
    velocitySamplesRef.current = [];
    velocityRef.current = { vx: 0, vy: 0 };
  }, [containerRef]);

  // Listeners nativos `touchmove` e `wheel` conectados via callback-ref (`containerEl`).
  useEffect(() => {
    const container = containerEl ?? containerRef.current;
    if (!container) return;

    const handleTouchMoveNative = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        return;
      }
      if (!drawModeRef.current && paginatedRef.current && cameraRef.current.scale > 1.02) {
        e.preventDefault();
      }
    };

    const handleWheelNative = (e: WheelEvent) => {
      const cRect = container.getBoundingClientRect();
      const cursor: FocalPoint = { x: e.clientX - cRect.left, y: e.clientY - cRect.top };

      // Ctrl + rolagem: zoom contínuo centrado no cursor!
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        stopAnimation();

        const prevScale = cameraRef.current.scale;
        const prevScrollTop = container.scrollTop;
        const nextScale = computeWheelZoomTarget(prevScale, e.deltaY, minZoom, maxZoom);
        const zoomed = zoomCameraAroundPoint(
          cameraRef.current,
          cursor,
          cursor,
          nextScale,
          minZoom,
          maxZoom,
        );
        const bounds = getBounds(zoomed.scale);
        const clamped =
          Math.abs(zoomed.scale - 1) <= 0.02
            ? clampCamera({ scale: 1, tx: 0, ty: 0 }, bounds)
            : clampCamera(zoomed, bounds);
        if (!paginatedRef.current) {
          const contentY = (prevScrollTop + cursor.y) / Math.max(0.1, prevScale);
          container.scrollTop = Math.max(0, contentY * clamped.scale - cursor.y);
          clamped.ty = 0;
        }
        flushCameraNow(clamped);
        setIsZoomed(clamped.scale > 1.02);

        if (wheelCommitTimerRef.current !== null) {
          window.clearTimeout(wheelCommitTimerRef.current);
        }
        wheelCommitTimerRef.current = window.setTimeout(() => {
          wheelCommitTimerRef.current = null;
          emitZoomDebounced(cameraRef.current.scale, true);
        }, 120);
        return;
      }

      // Desktop: roda normal move a página livremente quando ampliada no modo paginado.
      if (paginatedRef.current && cameraRef.current.scale > 1.02) {
        e.preventDefault();
        stopAnimation();
        const bounds = getBounds(cameraRef.current.scale);
        const dx = e.shiftKey ? -e.deltaY : -e.deltaX;
        const dy = e.shiftKey ? 0 : -e.deltaY;
        const next = clampCamera(
          {
            scale: cameraRef.current.scale,
            tx: cameraRef.current.tx + dx,
            ty: cameraRef.current.ty + dy,
          },
          bounds,
        );
        flushCameraNow(next);
      }
    };

    container.addEventListener('touchmove', handleTouchMoveNative, { passive: false });
    container.addEventListener('wheel', handleWheelNative, { passive: false });
    return () => {
      container.removeEventListener('touchmove', handleTouchMoveNative);
      container.removeEventListener('wheel', handleWheelNative);
    };
  }, [
    containerEl,
    containerRef,
    minZoom,
    maxZoom,
    stopAnimation,
    getBounds,
    flushCameraNow,
    emitZoomDebounced,
  ]);

  const shouldSuppressClick = useCallback(
    () => performance.now() < suppressClickUntilRef.current,
    [],
  );

  const pushVelocitySample = (x: number, y: number) => {
    const now = performance.now();
    const arr = velocitySamplesRef.current;
    arr.push({ t: now, x, y });
    while (arr.length > 5 || (arr.length > 1 && now - arr[0]!.t > 90)) {
      arr.shift();
    }
    if (arr.length >= 2) {
      const first = arr[0]!;
      const last = arr[arr.length - 1]!;
      const dt = Math.max(1, last.t - first.t);
      velocityRef.current = {
        vx: Math.max(-2.6, Math.min(2.6, (last.x - first.x) / dt)),
        vy: Math.max(-2.6, Math.min(2.6, (last.y - first.y) / dt)),
      };
    }
  };

  const onPointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, textarea, a')) return;

      stopAnimation();
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size >= 2) {
        cancelSingleTapTimer();
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // Ignora
        }
        startPinchAnchor();
        suppressClickUntilRef.current = performance.now() + 550;
        setIsDragging(true);
        return;
      }

      if (drawMode || pointersRef.current.size > 1) return;

      const onPdfText = Boolean(target?.closest('[data-pdf-text]'));
      const { viewport, content } = measureSizes();
      const canPanContent =
        cameraRef.current.scale > 1.02 ||
        content.width * cameraRef.current.scale > viewport.width + 4 ||
        (paginatedRef.current && content.height * cameraRef.current.scale > viewport.height + 4);

      // Com 1 dedo/mouse a 100% sobre texto selecionável do PDF, deixa seleção livre.
      if (onPdfText && !canPanContent) {
        return;
      }

      if (canPanContent) {
        const container = containerRef.current;
        panAnchorRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startTx: cameraRef.current.tx,
          startTy: cameraRef.current.ty,
          startScrollTop: container?.scrollTop ?? 0,
          moved: false,
        };
        velocitySamplesRef.current = [{ t: performance.now(), x: e.clientX, y: e.clientY }];
        velocityRef.current = { vx: 0, vy: 0 };
        setIsDragging(true);
        if (e.pointerType === 'mouse' && target) {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignora
          }
        }
      }
    },
    [containerRef, drawMode, stopAnimation, cancelSingleTapTimer, startPinchAnchor, measureSizes],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const container = containerRef.current;

      // 1) Pinça contínua com 2+ dedos (zoom centrado + movimento simultâneo + bordas elásticas).
      const pinch = pinchAnchorRef.current;
      if (pinch && pointersRef.current.size >= 2) {
        const cRect = container?.getBoundingClientRect() ?? { left: 0, top: 0 };
        const entries = Array.from(pointersRef.current.values());
        const a = entries[0]!;
        const b = entries[1]!;
        const currDist = Math.max(12, dist(a, b));
        const currMidRaw = midpoint(a, b);
        const currMid: FocalPoint = { x: currMidRaw.x - cRect.left, y: currMidRaw.y - cRect.top };

        const rawScale = pinch.startCamera.scale * (currDist / pinch.startDist);
        const transformed = zoomCameraAroundPoint(
          pinch.startCamera,
          pinch.startMid,
          currMid,
          rawScale,
          minZoom,
          maxZoom,
        );
        const { viewport } = measureSizes();
        const bounds = getBounds(transformed.scale);
        cameraRef.current = {
          scale: transformed.scale,
          tx: applyRubberBand(transformed.tx, bounds.minTx, bounds.maxTx, viewport.width),
          ty: paginatedRef.current
            ? applyRubberBand(transformed.ty, bounds.minTy, bounds.maxTy, viewport.height)
            : 0,
        };
        if (!paginatedRef.current && container) {
          const contentY =
            (pinch.startScrollTop + pinch.startMid.y) / Math.max(0.1, pinch.startCamera.scale);
          container.scrollTop = Math.max(0, contentY * transformed.scale - currMid.y);
        }
        suppressClickUntilRef.current = performance.now() + 550;
        scheduleGpuFlush();
        return;
      }

      // 2) Arraste 1:1 com 1 dedo / mouse (com inércia e resistência elástica nas bordas).
      const pan = panAnchorRef.current;
      if (!pan || pan.pointerId !== e.pointerId) return;

      const dx = e.clientX - pan.startX;
      const dy = e.clientY - pan.startY;
      if (!pan.moved && Math.hypot(dx, dy) < 6) return;

      pan.moved = true;
      cancelSingleTapTimer();
      suppressClickUntilRef.current = performance.now() + 300;
      pushVelocitySample(e.clientX, e.clientY);

      const { viewport } = measureSizes();
      const bounds = getBounds(cameraRef.current.scale);
      const rawTx = pan.startTx + dx;
      const nextTx = applyRubberBand(rawTx, bounds.minTx, bounds.maxTx, viewport.width);

      if (paginatedRef.current) {
        const rawTy = pan.startTy + dy;
        const nextTy = applyRubberBand(rawTy, bounds.minTy, bounds.maxTy, viewport.height);
        cameraRef.current = {
          scale: cameraRef.current.scale,
          tx: nextTx,
          ty: nextTy,
        };
      } else {
        cameraRef.current = {
          scale: cameraRef.current.scale,
          tx: nextTx,
          ty: 0,
        };
        if (container) {
          container.scrollTop = Math.max(0, pan.startScrollTop - dy);
        }
      }
      scheduleGpuFlush();
    },
    [containerRef, minZoom, maxZoom, measureSizes, getBounds, cancelSingleTapTimer, scheduleGpuFlush],
  );

  const onPointerUp = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      const wasPinching = pinchAnchorRef.current !== null;
      const pan = panAnchorRef.current;
      const didPanMove = Boolean(pan && pan.pointerId === e.pointerId && pan.moved);

      pointersRef.current.delete(e.pointerId);

      // Transição 2 → 1 dedo SEM levantar a mão e SEM salto!
      if (wasPinching && pointersRef.current.size === 1) {
        const [remainingId, remainingPos] = Array.from(pointersRef.current.entries())[0]!;
        reanchorPanFromRemainingPointer(remainingId, remainingPos);
        emitZoomDebounced(cameraRef.current.scale, false);
        return;
      }

      if (wasPinching && pointersRef.current.size === 0) {
        pinchAnchorRef.current = null;
        setIsDragging(false);
        startInertiaAndSpring();
        return;
      }

      if (pan && pan.pointerId === e.pointerId) {
        panAnchorRef.current = null;
      }

      if (pointersRef.current.size === 0) {
        setIsDragging(false);
        if (didPanMove) {
          startInertiaAndSpring();
          return;
        }
      }

      if (wasPinching || didPanMove || drawMode || e.button !== 0) return;

      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-pdf-text]')) {
        const sel = window.getSelection()?.toString() ?? '';
        if (sel.trim().length > 0) return;
      }

      // Em touch/pen: adia toque simples por 240 ms para toque duplo nunca piscar a barra.
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        const now = performance.now();
        const current = { time: now, x: e.clientX, y: e.clientY };
        if (isDoubleTap(lastTapRef.current, current)) {
          lastTapRef.current = null;
          cancelSingleTapTimer();
          suppressClickUntilRef.current = now + 480;
          const isCurrentlyZoomed = cameraRef.current.scale > 1.2;
          if (isCurrentlyZoomed) {
            resetZoomSmooth();
          } else {
            const cRect = containerRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
            const focal: FocalPoint = { x: e.clientX - cRect.left, y: e.clientY - cRect.top };
            const prevScale = cameraRef.current.scale;
            const prevScrollTop = containerRef.current?.scrollTop ?? 0;
            const zoomed = zoomCameraAroundPoint(
              cameraRef.current,
              focal,
              focal,
              doubleTapZoom,
              minZoom,
              maxZoom,
            );
            const bounds = getBounds(zoomed.scale);
            const target = clampCamera(zoomed, bounds);
            if (!paginatedRef.current && containerRef.current) {
              const contentY = (prevScrollTop + focal.y) / Math.max(0.1, prevScale);
              containerRef.current.scrollTop = Math.max(0, contentY * target.scale - focal.y);
              target.ty = 0;
            }
            animateCameraTo(target, 220);
          }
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
    [
      containerRef,
      doubleTapZoom,
      minZoom,
      maxZoom,
      drawMode,
      reanchorPanFromRemainingPointer,
      emitZoomDebounced,
      startInertiaAndSpring,
      cancelSingleTapTimer,
      resetZoomSmooth,
      getBounds,
      animateCameraTo,
    ],
  );

  const onPointerCancel = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      pointersRef.current.delete(e.pointerId);
      if (pinchAnchorRef.current && pointersRef.current.size === 1) {
        const [remainingId, remainingPos] = Array.from(pointersRef.current.entries())[0]!;
        reanchorPanFromRemainingPointer(remainingId, remainingPos);
        return;
      }
      if (pointersRef.current.size === 0) {
        pinchAnchorRef.current = null;
        panAnchorRef.current = null;
        setIsDragging(false);
        startInertiaAndSpring();
      }
      cancelSingleTapTimer();
    },
    [reanchorPanFromRemainingPointer, startInertiaAndSpring, cancelSingleTapTimer],
  );

  const isZoomPreviewActive = isDragging || isZoomed;

  return {
    attachContainer,
    notifyRenderReady,
    isZoomed,
    isDragging,
    isZoomPreviewActive,
    shouldSuppressClick,
    gestureHandlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
  };
}

export { useViewportZoomPan as useUnifiedZoom };
