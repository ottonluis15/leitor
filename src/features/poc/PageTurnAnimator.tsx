import type { ReactNode } from 'react';
import {
  CurvedPageTurn,
  type DoublePageTurnPayload,
} from '@/features/reader/CurvedPageTurn';

export interface PageTurnAnimatorProps {
  pageKey: string | number;
  direction: 'next' | 'prev';
  enabled: boolean;
  children: ReactNode;
  previousContent?: ReactNode;
  leafImageSrc?: string | null;
  prevLeafImageSrc?: string | null;
  backFaceImageSrc?: string | null;
  doublePageBook?: DoublePageTurnPayload | null;
  doublePageNextBook?: DoublePageTurnPayload | null;
  doublePagePrevBook?: DoublePageTurnPayload | null;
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

/**
 * Wrapper compatível sobre `CurvedPageTurn` (Item 17):
 * folha curva com verso, sombra projetada dinâmica, acompanhamento por dedo/mouse,
 * cancelamento suave no meio e respeito automático a `prefers-reduced-motion`.
 */
export function PageTurnAnimator(props: PageTurnAnimatorProps) {
  return <CurvedPageTurn {...props} />;
}
