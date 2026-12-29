import { describe, expect, it } from 'vitest';
import { computeViewportInfo } from '../useBreakpoint';
import {
  computeFocalScroll,
  computePinchGpuTransform,
  computeWheelZoomTarget,
  isDoubleTap,
} from '../useViewportZoomPan';

describe('useViewportZoomPan & useBreakpoint (Itens 6, 7, 8)', () => {
  it('mantém o ponto focal sob os dedos durante pinça', () => {
    const next = computeFocalScroll({ left: 100, top: 200 }, { x: 200, y: 150 }, 1, 2);
    // Conteúdo sob os dedos era (300, 350); em zoom 2x fica em (600, 700), então scroll = (400, 550)
    expect(next.left).toBeCloseTo(400, 3);
    expect(next.top).toBeCloseTo(550, 3);
  });

  it('calcula transformação GPU da pinça mantendo o ponto focal preso aos dedos', () => {
    const tf = computePinchGpuTransform(
      1,
      100,
      200,
      { x: 150, y: 200 },
      { x: 180, y: 220 },
      0.5,
      4,
    );
    expect(tf.targetZoom).toBeCloseTo(2, 3);
    expect(tf.relScale).toBeCloseTo(2, 3);
    // Ponto (150, 200) * 2 + (tx, ty) = (180, 220) => tx = -120, ty = -180
    expect(tf.tx).toBeCloseTo(-120, 3);
    expect(tf.ty).toBeCloseTo(-180, 3);

    const clamped = computePinchGpuTransform(
      2,
      100,
      500,
      { x: 100, y: 100 },
      { x: 100, y: 100 },
      0.5,
      4,
    );
    expect(clamped.targetZoom).toBe(4);
    expect(clamped.relScale).toBe(2);
  });

  it('calcula zoom contínuo de Ctrl+scroll no PC respeitando limites', () => {
    expect(computeWheelZoomTarget(1, -100, 0.5, 4)).toBeGreaterThan(1);
    expect(computeWheelZoomTarget(1, 100, 0.5, 4)).toBeLessThan(1);
    expect(computeWheelZoomTarget(4, -500, 0.5, 4)).toBe(4);
    expect(computeWheelZoomTarget(0.5, 500, 0.5, 4)).toBe(0.5);
  });

  it('distingue toque duplo de dois toques lentos ou distantes', () => {
    const first = { time: 1000, x: 200, y: 300 };
    expect(isDoubleTap(first, { time: 1220, x: 210, y: 308 })).toBe(true);
    expect(isDoubleTap(first, { time: 1500, x: 200, y: 300 })).toBe(false);
    expect(isDoubleTap(first, { time: 1180, x: 280, y: 300 })).toBe(false);
  });

  it('identifica tablets HD e Full HD em retrato e paisagem (Item 8)', () => {
    const hdPortrait = computeViewportInfo(800, 1280, true);
    expect(hdPortrait.isTablet).toBe(true);
    expect(hdPortrait.isLandscape).toBe(false);

    const hdLandscape = computeViewportInfo(1280, 800, true);
    expect(hdLandscape.isTablet).toBe(true);
    expect(hdLandscape.isTouchLandscape).toBe(true);

    const fhdLandscape = computeViewportInfo(1920, 1200, true);
    expect(fhdLandscape.isTablet).toBe(true);
    expect(fhdLandscape.isLandscape).toBe(true);

    const desktop = computeViewportInfo(1920, 1080, false);
    expect(desktop.isDesktop).toBe(true);
    expect(desktop.isTouchLandscape).toBe(false);
  });
});
