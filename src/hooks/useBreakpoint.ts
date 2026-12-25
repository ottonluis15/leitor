import { useEffect, useState } from 'react';

export type Breakpoint = 'mobile' | 'tablet' | 'desktop';

export interface ViewportInfo {
  breakpoint: Breakpoint;
  width: number;
  height: number;
  isLandscape: boolean;
  isCoarsePointer: boolean;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isTouchLandscape: boolean;
}

export function resolveBreakpoint(width: number): Breakpoint {
  if (width < 600) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

export function computeViewportInfo(
  width: number,
  height: number,
  isCoarsePointer: boolean,
): ViewportInfo {
  const breakpoint = resolveBreakpoint(width);
  const isLandscape = width > height;
  const isMobile = breakpoint === 'mobile';
  const isTablet =
    breakpoint === 'tablet' ||
    (isCoarsePointer && width >= 600 && width <= 1920 && !isMobile);
  const isDesktop = !isMobile && !isTablet;
  const isTouchLandscape =
    isLandscape && (isCoarsePointer || height <= 520 || (width <= 1366 && height <= 900 && isCoarsePointer));

  return {
    breakpoint,
    width,
    height,
    isLandscape,
    isCoarsePointer,
    isMobile,
    isTablet,
    isDesktop,
    isTouchLandscape,
  };
}

function readCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

export function useViewportInfo(): ViewportInfo {
  const [info, setInfo] = useState<ViewportInfo>(() => {
    if (typeof window === 'undefined') {
      return computeViewportInfo(1280, 720, false);
    }
    return computeViewportInfo(window.innerWidth, window.innerHeight, readCoarsePointer());
  });

  useEffect(() => {
    const update = () => {
      setInfo(computeViewportInfo(window.innerWidth, window.innerHeight, readCoarsePointer()));
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return info;
}

export function useBreakpoint(): Breakpoint {
  return useViewportInfo().breakpoint;
}
