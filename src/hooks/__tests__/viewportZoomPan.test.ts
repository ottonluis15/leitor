import { describe, expect, it } from 'vitest';
import { computeViewportInfo } from '../useBreakpoint';
import {
  accumulateWheelFontDelta,
  applyRubberBand,
  clampCamera,
  computeCameraBounds,
  computeFocalScroll,
  computePinchGpuTransform,
  computeReflowFontFromScale,
  computeShortcutZoom,
  computeWheelZoomTarget,
  isDoubleTap,
  stepCameraInertia,
  zoomCameraAroundPoint,
} from '@/features/reader/zoomController';

describe('zoomController & useBreakpoint (v0.6.0 Itens 1, 2, 3)', () => {
  it('mantém o ponto focal sob os dedos durante pinça', () => {
    const next = computeFocalScroll({ left: 100, top: 200 }, { x: 200, y: 150 }, 1, 2);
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

  it('converte pinça e acumulador de rolagem para fonte em livros refluíveis', () => {
    expect(computeReflowFontFromScale(18, 1.25)).toBe(23);
    expect(computeReflowFontFromScale(18, 0.2)).toBe(12);
    expect(computeReflowFontFromScale(28, 2)).toBe(36);

    const step1 = accumulateWheelFontDelta(0, -25, 40);
    expect(step1.steps).toBe(0);
    expect(step1.remainder).toBe(25);

    const step2 = accumulateWheelFontDelta(step1.remainder, -25, 40);
    expect(step2.steps).toBe(1);
    expect(step2.remainder).toBe(10);

    const down = accumulateWheelFontDelta(0, 100, 40);
    expect(down.steps).toBe(-2);
    expect(down.remainder).toBe(-20);
  });

  it('calcula atalhos Ctrl +/-/0 nos modos spatial e reflow', () => {
    expect(computeShortcutZoom(1, 'in', 'spatial')).toBeCloseTo(1.15, 2);
    expect(computeShortcutZoom(1, 'out', 'spatial')).toBeCloseTo(0.85, 2);
    expect(computeShortcutZoom(2.4, 'reset', 'spatial')).toBe(1);

    expect(computeShortcutZoom(18, 'in', 'reflow')).toBe(19);
    expect(computeShortcutZoom(18, 'out', 'reflow')).toBe(17);
    expect(computeShortcutZoom(24, 'reset', 'reflow')).toBe(18);
  });

  it('distingue toque duplo de dois toques lentos ou distantes', () => {
    const first = { time: 1000, x: 200, y: 300 };
    expect(isDoubleTap(first, { time: 1220, x: 210, y: 308 })).toBe(true);
    expect(isDoubleTap(first, { time: 1500, x: 200, y: 300 })).toBe(false);
    expect(isDoubleTap(first, { time: 1180, x: 280, y: 300 })).toBe(false);
  });

  it('identifica tablets HD e Full HD em retrato e paisagem', () => {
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

  it('calcula limites 2D, resistência elástica, zoom focal e inércia da câmera GPU (v0.7.0)', () => {
    // 1x cabe exato na viewport -> limites travados em 0 (centralizado).
    const bounds1x = computeCameraBounds({ width: 800, height: 600 }, { width: 800, height: 600 }, 1);
    expect(bounds1x).toEqual({ minTx: 0, maxTx: 0, minTy: 0, maxTy: 0 });

    // 2x dobra o tamanho -> permite mover livremente de -800..0 e -600..0.
    const bounds2x = computeCameraBounds({ width: 800, height: 600 }, { width: 800, height: 600 }, 2);
    expect(bounds2x).toEqual({ minTx: -800, maxTx: 0, minTy: -600, maxTy: 0 });

    // Zoom centrado entre os dedos + movimento diagonal simultâneo.
    const zoomed = zoomCameraAroundPoint(
      { scale: 1, tx: 0, ty: 0 },
      { x: 200, y: 150 },
      { x: 240, y: 180 },
      2,
      0.5,
      4,
    );
    expect(zoomed).toEqual({ scale: 2, tx: -160, ty: -120 });

    // Resistência elástica permite excesso suave sem acompanhar 1:1.
    const overscrollRight = applyRubberBand(120, -800, 0, 800);
    expect(overscrollRight).toBeGreaterThan(0);
    expect(overscrollRight).toBeLessThan(120);

    const overscrollLeft = applyRubberBand(-950, -800, 0, 800);
    expect(overscrollLeft).toBeLessThan(-800);
    expect(overscrollLeft).toBeGreaterThan(-950);

    // Sem excesso, permanece idêntico.
    expect(applyRubberBand(-200, -800, 0, 800)).toBe(-200);

    // Inércia desacelera e converge até parar dentro dos limites.
    const step = stepCameraInertia(
      { scale: 2, tx: -100, ty: -100 },
      { vx: -0.8, vy: 0.4 },
      bounds2x,
      16.67,
    );
    expect(step.settled).toBe(false);
    expect(step.camera.tx).toBeLessThan(-100);
    expect(step.camera.ty).toBeGreaterThan(-100);
    expect(Math.abs(step.velocity.vx)).toBeLessThan(0.8);

    // Retorno elástico puxa de volta para o limite ao soltar fora da borda.
    const spring = stepCameraInertia(
      { scale: 2, tx: 60, ty: -640 },
      { vx: 0, vy: 0 },
      bounds2x,
      16.67,
    );
    expect(spring.camera.tx).toBeLessThan(60);
    expect(spring.camera.tx).toBeGreaterThanOrEqual(0);
    expect(spring.camera.ty).toBeGreaterThan(-640);
    expect(spring.camera.ty).toBeLessThanOrEqual(-600);

    // Clamp estrito.
    expect(clampCamera({ scale: 2, tx: 50, ty: -900 }, bounds2x)).toEqual({
      scale: 2,
      tx: 0,
      ty: -600,
    });
  });
});
