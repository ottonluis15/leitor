import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export interface PageTurnAnimatorProps {
  pageKey: string | number;
  direction: 'next' | 'prev';
  enabled: boolean;
  children: ReactNode;
  previousContent?: ReactNode;
  interactive?: boolean;
  disabled?: boolean;
  canPrev?: boolean;
  canNext?: boolean;
  rtl?: boolean;
  prevPreview?: ReactNode;
  nextPreview?: ReactNode;
  onTurnPrev?: () => void;
  onTurnNext?: () => void;
  className?: string;
}

interface ActiveTurnState {
  mode: 'programmatic' | 'drag';
  dir: 'next' | 'prev';
  progress: number;
  blocked: boolean;
  leafContent?: ReactNode;
  underContent?: ReactNode;
}

const PROGRAMMATIC_DURATION_MS = 500;
const SETTLE_MIN_MS = 220;
const SETTLE_MAX_MS = 380;
const DRAG_ACTIVATE_PX = 14;
const COMMIT_PROGRESS_THRESHOLD = 0.22;
const COMMIT_VELOCITY_THRESHOLD = 0.45; // px/ms

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Camada de animação 3D suave de virada de página (~500 ms) com sombra na dobra,
 * coalescência de animações em viradas rápidas e arraste interativo por dedo/mouse.
 * Respeita automaticamente `prefers-reduced-motion` e a opção do usuário.
 */
export function PageTurnAnimator({
  pageKey,
  direction,
  enabled,
  children,
  previousContent,
  interactive = false,
  disabled = false,
  canPrev = true,
  canNext = true,
  rtl = false,
  prevPreview,
  nextPreview,
  onTurnPrev,
  onTurnNext,
  className = '',
}: PageTurnAnimatorProps) {
  const systemReduced = useReducedMotion();
  const canAnimate = enabled && !systemReduced;
  const allowDrag = interactive && !disabled && canAnimate;

  const [turn, setTurn] = useState<ActiveTurnState | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastKeyRef = useRef<string | number>(pageKey);
  const skipNextKeyAnimRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const prevContentRef = useRef<ReactNode>(previousContent);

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
  });

  const cancelRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  useEffect(() => {
    return () => cancelRaf();
  }, []);

  // Animação programática (~500 ms) com coalescência (cancela qualquer rAF anterior).
  useEffect(() => {
    if (lastKeyRef.current === pageKey) return;
    lastKeyRef.current = pageKey;

    if (skipNextKeyAnimRef.current) {
      skipNextKeyAnimRef.current = false;
      return;
    }

    const leafSnapshot = prevContentRef.current;
    if (!canAnimate || leafSnapshot === undefined) {
      cancelRaf();
      return;
    }

    cancelRaf();
    const startTs = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTs;
      const raw = Math.min(1, Math.max(0, elapsed / PROGRAMMATIC_DURATION_MS));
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
      });
      rafRef.current = window.requestAnimationFrame(step);
    };

    rafRef.current = window.requestAnimationFrame(step);
  }, [pageKey, direction, canAnimate]);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!allowDrag || e.button !== 0) return;
    // Não interfere com seleção de texto ativa ou início de seleção em camada de texto PDF
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-pdf-text]')) return;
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
      // Permite rolagem vertical sem iniciar virada de página
      if (Math.abs(dy) >= Math.abs(dx) * 0.85) {
        dragRef.current = null;
        return;
      }
      drag.active = true;
      cancelRaf();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignora se captura falhar em algum dispositivo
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
    const rawProgress = Math.min(1, Math.abs(dx) / (width * 0.72));
    const progress = allowed ? rawProgress : rawProgress * 0.16;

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
    });
  };

  const settleDrag = (drag: NonNullable<typeof dragRef.current>, dx: number, dtMs: number) => {
    const velocity = Math.abs(dx) / Math.max(16, dtMs);
    const shouldCommit =
      !drag.blocked &&
      (drag.progress >= COMMIT_PROGRESS_THRESHOLD || velocity >= COMMIT_VELOCITY_THRESHOLD);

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

  // Visual da dobra baseado em `turn`:
  const isVisualLeftTurn = turn
    ? rtl
      ? turn.dir === 'prev'
      : turn.dir === 'next'
    : true;

  const isDragNext = turn?.mode === 'drag' && turn.dir === 'next';
  const isDragPrev = turn?.mode === 'drag' && turn.dir === 'prev';
  const p = turn?.progress ?? 0;
  const foldShadowAlpha = Math.sin(p * Math.PI) * 0.42;
  const castShadowAlpha = Math.max(0, 0.36 * (1 - p));

  const leafAngle = isDragPrev
    ? isVisualLeftTurn
      ? -(1 - p) * 102
      : (1 - p) * 102
    : isVisualLeftTurn
      ? -p * 102
      : p * 102;

  const leafOrigin = isVisualLeftTurn ? 'left center' : 'right center';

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
      {/* Camada base */}
      {isDragNext ? (
        <div className="relative h-full w-full">
          {turn.underContent ?? <div className="h-full w-full bg-[#18191B]" />}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-black"
            style={{ opacity: castShadowAlpha }}
          />
        </div>
      ) : (
        <div className="relative h-full w-full">
          {children}
          {turn && !isDragPrev && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-black"
              style={{ opacity: castShadowAlpha }}
            />
          )}
        </div>
      )}

      {/* Folha girando em 3D (programática ou seguindo o dedo/mouse) */}
      {turn && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform"
          style={{
            transformOrigin: leafOrigin,
            transform: `rotateY(${leafAngle.toFixed(2)}deg)`,
            opacity: isDragPrev ? 1 : Math.max(0.05, 1 - p * 0.85),
            boxShadow: isVisualLeftTurn
              ? `${Math.round(foldShadowAlpha * 42)}px 0 ${Math.round(foldShadowAlpha * 70)}px rgba(0, 0, 0, ${foldShadowAlpha.toFixed(3)})`
              : `-${Math.round(foldShadowAlpha * 42)}px 0 ${Math.round(foldShadowAlpha * 70)}px rgba(0, 0, 0, ${foldShadowAlpha.toFixed(3)})`,
          }}
        >
          {isDragNext ? children : (turn.leafContent ?? null)}
          {/* Gradiente de sombra na dobra */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: isVisualLeftTurn
                ? `linear-gradient(to left, rgba(0,0,0,${foldShadowAlpha.toFixed(3)}) 0%, rgba(0,0,0,0) 45%)`
                : `linear-gradient(to right, rgba(0,0,0,${foldShadowAlpha.toFixed(3)}) 0%, rgba(0,0,0,0) 45%)`,
            }}
          />
        </div>
      )}
    </div>
  );
}
