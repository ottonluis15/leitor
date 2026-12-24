import { describe, expect, it } from 'vitest';
import {
  computeEffectiveWidthRatio,
  isInvertedEraser,
  isLikelyPalm,
} from './penInput';

describe('penInput', () => {
  it('rejects broad touch contacts as palm without rejecting stylus or narrow touch', () => {
    expect(isLikelyPalm({ pointerType: 'touch', width: 52, height: 18 })).toBe(true);
    expect(isLikelyPalm({ pointerType: 'touch', width: 12, height: 12 })).toBe(false);
    expect(isLikelyPalm({ pointerType: 'pen', width: 60, height: 60 })).toBe(false);
  });

  it('detects inverted stylus eraser button', () => {
    expect(isInvertedEraser({ pointerType: 'pen', button: 5, buttons: 0 })).toBe(true);
    expect(isInvertedEraser({ pointerType: 'pen', button: 0, buttons: 32 })).toBe(true);
    expect(isInvertedEraser({ pointerType: 'mouse', button: 5, buttons: 32 })).toBe(false);
  });

  it('modulates stroke width by pen pressure only', () => {
    expect(computeEffectiveWidthRatio(0.01, 'mouse', 0.9)).toBe(0.01);
    expect(computeEffectiveWidthRatio(0.01, 'pen', 0)).toBe(0.01);
    expect(computeEffectiveWidthRatio(0.01, 'pen', 0.5)).toBeCloseTo(0.01);
    expect(computeEffectiveWidthRatio(0.01, 'pen', 1.0)).toBeCloseTo(0.0135);
  });
});
