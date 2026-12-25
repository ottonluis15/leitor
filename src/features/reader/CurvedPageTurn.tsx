import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import {
  computeCurvedPageTurnFrame,
  DEFAULT_CURVED_STRIP_COUNT,
  easeOutCubic,
  shouldCommitPageTurn,
} from './curvedPageTurnMath';

export interface CurvedPageTurnProps {
  pageKey: string | number;
  direction: 'next' | 'prev';
  enabled: boolean;
  children: ReactNode;
  previousContent?: ReactNode;
  /** Imagem raster opcional da folha (ex.: dataURL/blob/canvas) para curvatura real 60 fps em 14 faixas */
  leafImageSrc?: string | null;
  prevLeafImageSrc?: string | null;
  backFaceImageSrc?: string | null;
  /** Quando definido (0..1), renderiza exatamente este quadro (usado no protótipo interativo) */
  controlledProgress?: number | null;
  interactive?: boolean;
  disabled?: boolean;
  canPrev?: boolean;
  canNext?: boolean;
  rtl?: boolean;
  prevPreview?: ReactNode;
  nextPreview?: ReactNode;
  stripCount?: number;
  onTurnPrev?: () => void;
  onTurnNext?: () => void;
  className?: string;
}

interface ActiveTurnState {
  mode: 'programmatic' | 'drag' | 'controlled';
  dir: 'next' | 'prev';
  progress: number;
  blocked: boolean;
  leafContent?: ReactNode;
  underContent?: ReactNode;
  leafImageSrc?: string | null;
  backImageSrc?: string | null;
}

const PROGRAMMATIC_DURATION_MS = 520;
const SETTLE_MIN_MS = 220;
const SETTLE_MAX_MS = 400;
const DRAG_ACTIVATE_PX = 16;

interface CurvedLeafMeshProps {
  progress: number;
  direction: 'next' | 'prev';
  rtl: boolean;
  width: number;
  height: number;
  stripCount: number;
  imageSrc?: string | null;
  backImageSrc?: string | null;
  fallbackContent?: ReactNode;
}

/**
 * Malha curva de N faixas verticais simulando papel dobrando em 3D,
 * com iluminação direcional por faixa, verso visível após 90° e sombra projetada.
 */
function CurvedLeafMesh({
  progress,
  direction,
  rtl,
  width,
  height,
  stripCount,
  imageSrc,
  backImageSrc,
  fallbackContent,
}: CurvedLeafMeshProps) {
  const frame = useMemo(
    () => computeCurvedPageTurnFrame(progress, stripCount, direction, rtl),
    [progress, stripCount, direction, rtl],
  );

  const safeW = Math.max(120, width);
  const safeH = Math.max(120, height);
  const isLeftHinge = frame.hingeSide === 'left';

  if (!imageSrc) {
    // Fallback leve e fluido para ReactNode genérico (ex.: <canvas> PDF com overlay de texto):
    // curva visual em 3D com dobra orgânica, verso sutil e sombra projetada sem clonar nós pesados.
    const foldAngle = isLeftHinge ? -progress * 112 : progress * 112;
    const skewDeg = Math.sin(progress * Math.PI) * (isLeftHinge ? -6.5 : 6.5);
    const liftZ = Math.sin(progress * Math.PI) * 32;
    const showBack = progress > 0.5;
    const shadowAlpha = frame.castShadowOpacity;

    return (
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        {/* Sombra projetada difusa sobre a página revelada abaixo */}
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background: isLeftHinge
              ? `linear-gradient(to right, rgba(0,0,0,${(shadowAlpha * 0.95).toFixed(3)}) 0%, rgba(0,0,0,${(shadowAlpha * 0.4).toFixed(3)}) ${Math.round((1 - progress * 0.55) * 45)}%, rgba(0,0,0,0) ${Math.round((1 - progress * 0.4) * 85)}%)`
              : `linear-gradient(to left, rgba(0,0,0,${(shadowAlpha * 0.95).toFixed(3)}) 0%, rgba(0,0,0,${(shadowAlpha * 0.4).toFixed(3)}) ${Math.round((1 - progress * 0.55) * 45)}%, rgba(0,0,0,0) ${Math.round((1 - progress * 0.4) * 85)}%)`,
          }}
        />
        <div
          className="relative h-full w-full will-change-transform"
          style={{
            transformOrigin: isLeftHinge ? 'left center' : 'right center',
            transform: `perspective(1600px) translateZ(${liftZ.toFixed(1)}px) rotateY(${foldAngle.toFixed(2)}deg) skewY(${skewDeg.toFixed(2)}deg)`,
            opacity: Math.max(0.08, 1 - Math.max(0, progress - 0.52) * 1.9),
            boxShadow: isLeftHinge
              ? `${Math.round(shadowAlpha * 48)}px 0 ${Math.round(shadowAlpha * 84)}px rgba(0,0,0,${shadowAlpha.toFixed(3)})`
              : `-${Math.round(shadowAlpha * 48)}px 0 ${Math.round(shadowAlpha * 84)}px rgba(0,0,0,${shadowAlpha.toFixed(3)})`,
          }}
        >
          <div className="h-full w-full">{fallbackContent}</div>
          {showBack && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[#EFEAE1]/75 mix-blend-multiply"
            />
          )}
          {/* Especular e sombra de dobra simulando curvatura cilíndrica */}
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{
              background: isLeftHinge
                ? `linear-gradient(to left, rgba(0,0,0,${(shadowAlpha * 0.85).toFixed(3)}) 0%, rgba(255,255,255,${(Math.sin(progress * Math.PI) * 0.16).toFixed(3)}) 22%, rgba(0,0,0,0) 58%)`
                : `linear-gradient(to right, rgba(0,0,0,${(shadowAlpha * 0.85).toFixed(3)}) 0%, rgba(255,255,255,${(Math.sin(progress * Math.PI) * 0.16).toFixed(3)}) 22%, rgba(0,0,0,0) 58%)`,
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
      style={{ perspective: `${Math.round(safeW * 2.4)}px`, transformStyle: 'preserve-3d' }}
    >
      {/* Sombra projetada difusa sobre a página inferior */}
      <div
        className="absolute inset-0"
        style={{
          background: isLeftHinge
            ? `linear-gradient(to right, rgba(0,0,0,${frame.castShadowOpacity.toFixed(3)}) 0%, rgba(0,0,0,${(frame.castShadowOpacity * 0.45).toFixed(3)}) ${Math.round(frame.castShadowEdge * 55 + 14)}%, rgba(0,0,0,0) ${Math.round(frame.castShadowEdge * 80 + 28)}%)`
            : `linear-gradient(to left, rgba(0,0,0,${frame.castShadowOpacity.toFixed(3)}) 0%, rgba(0,0,0,${(frame.castShadowOpacity * 0.45).toFixed(3)}) ${Math.round(frame.castShadowEdge * 55 + 14)}%, rgba(0,0,0,0) ${Math.round(frame.castShadowEdge * 80 + 28)}%)`,
        }}
      />

      {/* Malha curva de N faixas verticais conectadas */}
      {frame.strips.map((strip) => {
        const stripW = strip.uWidth * safeW + 0.75; // +0.75 px evita micro-frestas de subpixel
        const leftPx = strip.offsetX * safeW;
        const zPx = strip.depthZ * safeW * 0.65;
        const rotY = isLeftHinge ? -strip.angleDeg : strip.angleDeg;
        const sliceBgPosX = isLeftHinge
          ? -strip.uStart * safeW
          : -(1 - strip.uStart - strip.uWidth) * safeW;

        const shadeAlpha = strip.lighting < 1 ? (1 - strip.lighting) * 0.85 : 0;
        const specAlpha = strip.lighting > 1 ? (strip.lighting - 1) * 1.15 : 0;

        const activeBg = strip.isBackFace
          ? (backImageSrc ?? imageSrc)
          : imageSrc;

        return (
          <div
            key={strip.index}
            style={{
              position: 'absolute',
              top: 0,
              left: `${leftPx.toFixed(2)}px`,
              width: `${stripW.toFixed(2)}px`,
              height: `${safeH}px`,
              transformOrigin: isLeftHinge ? 'left center' : 'right center',
              transform: `translate3d(0, 0, ${zPx.toFixed(2)}px) rotateY(${rotY.toFixed(2)}deg)`,
              backgroundImage: `url("${activeBg}")`,
              backgroundSize: `${safeW}px ${safeH}px`,
              backgroundPosition: `${sliceBgPosX.toFixed(2)}px 0px`,
              backgroundRepeat: 'no-repeat',
              filter: strip.isBackFace
                ? `brightness(${Math.max(0.75, strip.lighting * 0.92).toFixed(2)})`
                : `brightness(${strip.lighting.toFixed(2)})`,
              willChange: 'transform',
            }}
          >
            {strip.isBackFace && !backImageSrc && (
              <div className="h-full w-full bg-[#F2EDE3]/80" />
            )}
            {(shadeAlpha > 0.01 || specAlpha > 0.01) && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background:
                    shadeAlpha > specAlpha
                      ? `rgba(0,0,0,${shadeAlpha.toFixed(3)})`
                      : `rgba(255,255,255,${specAlpha.toFixed(3)})`,
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Componente de virada de página realista com folha curva, verso, sombra projetada,
 * acompanhamento do dedo/mouse, cancelamento suave no meio e coalescência.
 */
export function CurvedPageTurn({
  pageKey,
  direction,
  enabled,
  children,
  previousContent,
  leafImageSrc = null,
  prevLeafImageSrc = null,
  backFaceImageSrc = null,
  controlledProgress = null,
  interactive = false,
  disabled = false,
  canPrev = true,
  canNext = true,
  rtl = false,
  prevPreview,
  nextPreview,
  stripCount = DEFAULT_CURVED_STRIP_COUNT,
  onTurnPrev,
  onTurnNext,
  className = '',
}: CurvedPageTurnProps) {
  const systemReduced = useReducedMotion();
  const canAnimate = enabled && !systemReduced;
  const allowDrag = interactive && !disabled && canAnimate && controlledProgress === null;

  const [turn, setTurn] = useState<ActiveTurnState | null>(null);
  const [stageSize, setStageSize] = useState({ width: 480, height: 640 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastKeyRef = useRef<string | number>(pageKey);
  const skipNextKeyAnimRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const prevContentRef = useRef<ReactNode>(previousContent);
  const prevImgRef = useRef<string | null>(prevLeafImageSrc);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    active: boolean;
    dir: 'next' | 'prev';
    progress: number;
    blocked: boolean;
  } | null>(null);

  useEffect(() => {
    prevContentRef.current = previousContent;
    prevImgRef.current = prevLeafImageSrc;
  });

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setStageSize({ width: r.width, height: r.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cancelRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => () => cancelRaf(), []);

  // Animação programática (~520 ms) com coalescência (cancela qualquer rAF anterior).
  useEffect(() => {
    if (controlledProgress !== null) return;
    if (lastKeyRef.current === pageKey) return;
    lastKeyRef.current = pageKey;

    if (skipNextKeyAnimRef.current) {
      skipNextKeyAnimRef.current = false;
      return;
    }

    const leafSnapshot = prevContentRef.current;
    const leafImg = prevImgRef.current;
    if (!canAnimate || (leafSnapshot === undefined && !leafImg)) {
      cancelRaf();
      return;
    }

    cancelRaf();
    const startTs = performance.now();

    const step = (now: number) => {
      const raw = Math.min(1, Math.max(0, (now - startTs) / PROGRAMMATIC_DURATION_MS));
      const eased = easeOutCubic(raw);

      if (raw >= 1) {
        rafRef.current = null;
        setTurn(null);
        return;
      }

      setTurn({
        mode: 'programmatic',
        dir: direction,
        progress: eased,
        blocked: false,
        leafContent: leafSnapshot,
        leafImageSrc: leafImg,
        backImageSrc: backFaceImageSrc,
      });
      rafRef.current = window.requestAnimationFrame(step);
    };

    rafRef.current = window.requestAnimationFrame(step);
  }, [pageKey, direction, canAnimate, controlledProgress, backFaceImageSrc]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!allowDrag || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-pdf-text], [data-no-turn]')) return;
    const sel = window.getSelection()?.toString() ?? '';
    if (sel.trim().length > 0) return;

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      active: false,
      dir: 'next',
      progress: 0,
      blocked: false,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (!drag.active) {
      if (Math.abs(dx) < DRAG_ACTIVATE_PX) return;
      if (Math.abs(dy) >= Math.abs(dx) * 0.85) {
        dragRef.current = null;
        return;
      }
      drag.active = true;
      cancelRaf();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignora caso captura falhe
      }
    }

    const swipingLeft = dx < 0;
    const dir: 'next' | 'prev' = rtl
      ? swipingLeft
        ? 'prev'
        : 'next'
      : swipingLeft
        ? 'next'
        : 'prev';
    const allowed = dir === 'next' ? canNext : canPrev;
    const width = Math.max(stageRef.current?.clientWidth ?? 400, 220);
    const rawProgress = Math.min(1, Math.abs(dx) / (width * 0.78));
    const progress = allowed ? rawProgress : rawProgress * 0.14;

    drag.dir = dir;
    drag.progress = progress;
    drag.blocked = !allowed;

    setTurn({
      mode: 'drag',
      dir,
      progress,
      blocked: !allowed,
      underContent: dir === 'next' ? nextPreview : undefined,
      leafContent: dir === 'next' ? undefined : prevPreview,
      leafImageSrc: dir === 'next' ? leafImageSrc : prevLeafImageSrc,
      backImageSrc: backFaceImageSrc,
    });
  };

  const settleDrag = (drag: NonNullable<typeof dragRef.current>, dx: number, dtMs: number) => {
    const velocity = Math.abs(dx) / Math.max(16, dtMs);
    const shouldCommit = shouldCommitPageTurn(drag.progress, velocity, drag.blocked);

    const from = drag.progress;
    const to = shouldCommit ? 1 : 0;
    const distance = Math.abs(to - from);
    const duration = Math.max(
      SETTLE_MIN_MS,
      Math.min(SETTLE_MAX_MS, distance * PROGRAMMATIC_DURATION_MS),
    );
    const startTs = performance.now();

    cancelRaf();
    const tick = (now: number) => {
      const raw = Math.min(1, Math.max(0, (now - startTs) / duration));
      const eased = easeOutCubic(raw);
      const nextProgress = from + (to - from) * eased;

      if (raw >= 1) {
        rafRef.current = null;
        setTurn(null);
        if (shouldCommit) {
          skipNextKeyAnimRef.current = true;
          if (drag.dir === 'next') onTurnNext?.();
          else onTurnPrev?.();
        }
        return;
      }

      setTurn({
        mode: 'drag',
        dir: drag.dir,
        progress: nextProgress,
        blocked: drag.blocked,
        underContent: drag.dir === 'next' ? nextPreview : undefined,
        leafContent: drag.dir === 'next' ? undefined : prevPreview,
        leafImageSrc: drag.dir === 'next' ? leafImageSrc : prevLeafImageSrc,
        backImageSrc: backFaceImageSrc,
      });
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (!drag.active) return;
    suppressClickUntilRef.current = performance.now() + 260;
    const dx = e.clientX - drag.startX;
    const dtMs = performance.now() - drag.startTime;
    settleDrag(drag, dx, dtMs);
  };

  const handleClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (performance.now() < suppressClickUntilRef.current) {
      e.stopPropagation();
      e.preventDefault();
    }
  };

  const activeTurn: ActiveTurnState | null =
    controlledProgress !== null && canAnimate
      ? {
          mode: 'controlled',
          dir: direction,
          progress: Math.max(0, Math.min(1, controlledProgress)),
          blocked: false,
          underContent: direction === 'next' ? nextPreview : prevPreview,
          leafContent: children,
          leafImageSrc,
          backImageSrc: backFaceImageSrc,
        }
      : turn;

  const isDragNext =
    (activeTurn?.mode === 'drag' || activeTurn?.mode === 'controlled') &&
    activeTurn.dir === 'next';
  const isDragPrev =
    (activeTurn?.mode === 'drag' || activeTurn?.mode === 'controlled') &&
    activeTurn.dir === 'prev';

  const leafProgress = activeTurn
    ? isDragPrev
      ? 1 - activeTurn.progress
      : activeTurn.progress
    : 0;

  return (
    <div
      ref={stageRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onClickCapture={handleClickCapture}
      className={`page-turn-stage relative select-none overflow-hidden ${className}`}
    >
      {/* Página base revelada sob a folha */}
      {isDragNext ? (
        <div className="relative h-full w-full">
          {activeTurn?.underContent ?? <div className="h-full w-full bg-[#18191B]" />}
        </div>
      ) : (
        <div className="relative h-full w-full">{children}</div>
      )}

      {/* Folha curva em movimento */}
      {activeTurn && (
        <CurvedLeafMesh
          progress={leafProgress}
          direction={activeTurn.dir}
          rtl={rtl}
          width={stageSize.width}
          height={stageSize.height}
          stripCount={stripCount}
          imageSrc={activeTurn.leafImageSrc}
          backImageSrc={activeTurn.backImageSrc}
          fallbackContent={isDragNext ? children : (activeTurn.leafContent ?? null)}
        />
      )}
    </div>
  );
}
