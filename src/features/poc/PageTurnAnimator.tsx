import type { ReactNode } from 'react';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export interface PageTurnAnimatorProps {
  pageKey: string | number;
  direction: 'next' | 'prev';
  enabled: boolean;
  children: ReactNode;
  previousContent?: ReactNode;
}

/**
 * Camada de animação de virada de página 2.5D (folha dobrando em ~250 ms).
 * Respeita automaticamente `prefers-reduced-motion` do sistema e o botão do usuário.
 */
export function PageTurnAnimator({
  pageKey,
  direction,
  enabled,
  children,
  previousContent,
}: PageTurnAnimatorProps) {
  const systemReduced = useReducedMotion();
  const shouldAnimate = enabled && !systemReduced && previousContent !== undefined;

  return (
    <div className="page-turn-stage relative overflow-hidden rounded-[var(--radius-lg)]">
      <div>{children}</div>
      {shouldAnimate && (
        <div
          key={pageKey}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-[var(--radius-lg)] border border-border bg-bg shadow-lg ${
            direction === 'next' ? 'page-turn-leaf-next' : 'page-turn-leaf-prev'
          }`}
        >
          {previousContent}
        </div>
      )}
    </div>
  );
}
