import {
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';

interface ActionTooltipProps {
  label: string;
  shortcut?: string;
  placement?: 'bottom' | 'top';
  disabled?: boolean;
  children: ReactElement;
}

interface TooltipState {
  open: boolean;
  anchorRect: { left: number; top: number; right: number; bottom: number; width: number } | null;
}

function readAnchorRect(el: EventTarget | null): TooltipState['anchorRect'] {
  if (!(el instanceof Element)) return null;
  const target =
    el.closest('button, a, [role="button"], [role="tab"], [role="radio"]') ?? el;
  const r = target.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width };
}

/**
 * Tooltip minimalista exibido abaixo do botão no PC ("Nome (Atalho)"),
 * fiel ao estilo calmo do app (/gemini-frontend-design).
 * Dispara apenas em mouse (`pointerType === 'mouse'`) e foco por teclado.
 */
export function ActionTooltip({
  label,
  shortcut,
  placement = 'bottom',
  disabled = false,
  children,
}: ActionTooltipProps) {
  const tooltipId = useId();
  const [state, setState] = useState<TooltipState>({ open: false, anchorRect: null });
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const showTimerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (showTimerRef.current !== null) {
      window.clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
  }, []);

  const scheduleShow = useCallback(
    (anchorRect: TooltipState['anchorRect'], delayMs: number) => {
      if (!anchorRect) return;
      clearTimer();
      if (delayMs <= 0) {
        setState({ open: true, anchorRect });
      } else {
        showTimerRef.current = window.setTimeout(() => {
          showTimerRef.current = null;
          setState({ open: true, anchorRect });
        }, delayMs);
      }
    },
    [clearTimer],
  );

  const hide = useCallback(() => {
    clearTimer();
    setState({ open: false, anchorRect: null });
  }, [clearTimer]);

  useEffect(() => clearTimer, [clearTimer]);

  useLayoutEffect(() => {
    const tipEl = tooltipRef.current;
    if (!state.open || !state.anchorRect || !tipEl) return;
    const anchorRect = state.anchorRect;
    const tipRect = tipEl.getBoundingClientRect();
    const tipW = tipRect.width || 120;
    const tipH = tipRect.height || 28;
    const gap = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let side: 'bottom' | 'top' = placement;
    if (side === 'bottom' && anchorRect.bottom + gap + tipH > vh - 8 && anchorRect.top - gap - tipH >= 8) {
      side = 'top';
    } else if (side === 'top' && anchorRect.top - gap - tipH < 8 && anchorRect.bottom + gap + tipH <= vh - 8) {
      side = 'bottom';
    }

    const idealLeft = anchorRect.left + anchorRect.width / 2 - tipW / 2;
    const left = Math.max(8, Math.min(Math.max(8, vw - tipW - 8), idealLeft));
    const top = side === 'bottom' ? anchorRect.bottom + gap : anchorRect.top - gap - tipH;

    tipEl.style.left = `${left}px`;
    tipEl.style.top = `${top}px`;
    tipEl.style.opacity = '1';
  }, [state, placement]);

  if (disabled || !isValidElement(children)) {
    return children;
  }

  const text = shortcut ? `${label} (${shortcut})` : label;

  const handlePointerOver = (e: PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === 'mouse') {
      scheduleShow(readAnchorRect(e.target), 180);
    }
  };

  const handlePointerOut = () => {
    hide();
  };

  const handlePointerDown = () => {
    hide();
  };

  const handleFocusCapture = (e: FocusEvent<HTMLSpanElement>) => {
    if (e.target instanceof Element && typeof e.target.matches === 'function' && e.target.matches(':focus-visible')) {
      scheduleShow(readAnchorRect(e.target), 0);
    }
  };

  const handleBlurCapture = () => {
    hide();
  };

  return (
    <span
      className="contents"
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onPointerDown={handlePointerDown}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
    >
      {children}
      {state.open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              left: '-9999px',
              top: '-9999px',
              opacity: 0,
            }}
            className="pointer-events-none fixed z-[100] whitespace-nowrap rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2.5 py-1 text-xs font-medium tabular-nums text-text shadow-md transition-[opacity,transform] duration-150 ease-out"
          >
            {text}
          </div>,
          document.body,
        )}
    </span>
  );
}
