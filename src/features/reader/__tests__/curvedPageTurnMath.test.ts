import { describe, expect, it } from 'vitest';
import {
  computeCurvedPageTurnFrame,
  shouldCommitPageTurn,
} from '../curvedPageTurnMath';

describe('curvedPageTurnMath (Item 17)', () => {
  it('mantém curvatura zero nas extremidades e pico orgânico no meio da dobra', () => {
    const start = computeCurvedPageTurnFrame(0, 14, 'next', false);
    const mid = computeCurvedPageTurnFrame(0.5, 14, 'next', false);
    const end = computeCurvedPageTurnFrame(1, 14, 'next', false);

    expect(start.curvature).toBeCloseTo(0, 4);
    expect(end.curvature).toBeCloseTo(0, 4);
    expect(mid.curvature).toBeGreaterThan(0.5);
    expect(start.castShadowOpacity).toBeCloseTo(0, 4);
    expect(mid.castShadowOpacity).toBeGreaterThan(0.35);
    expect(end.castShadowOpacity).toBeCloseTo(0, 4);
  });

  it('revela o verso (isBackFace) após 90° e gera exatamente N faixas conectadas', () => {
    const early = computeCurvedPageTurnFrame(0.2, 14, 'next', false);
    const late = computeCurvedPageTurnFrame(0.85, 14, 'next', false);

    expect(early.strips).toHaveLength(14);
    expect(early.strips.every((s) => !s.isBackFace)).toBe(true);
    expect(late.strips.some((s) => s.isBackFace)).toBe(true);
  });

  it('inverte o lado da dobra (hingeSide) corretamente em modo mangá (RTL)', () => {
    expect(computeCurvedPageTurnFrame(0.5, 14, 'next', false).hingeSide).toBe('left');
    expect(computeCurvedPageTurnFrame(0.5, 14, 'next', true).hingeSide).toBe('right');
    expect(computeCurvedPageTurnFrame(0.5, 14, 'prev', true).hingeSide).toBe('left');
  });

  it('cancela quando solto antes do limiar e confirma com progresso ou velocidade alta', () => {
    expect(shouldCommitPageTurn(0.15, 0.1, false)).toBe(false);
    expect(shouldCommitPageTurn(0.35, 0.05, false)).toBe(true);
    expect(shouldCommitPageTurn(0.12, 0.65, false)).toBe(true);
    expect(shouldCommitPageTurn(0.95, 2.0, true)).toBe(false);
  });
});
