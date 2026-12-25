import { describe, expect, it } from 'vitest';
import { computeVisibleTapRatio } from '../../readerProgress';

describe('ReflowEngine / MOBI visible tap zones (Item 1)', () => {
  it('calcula zona de toque relativa ao viewport visível mesmo com iframe expandido (35000px)', () => {
    expect(computeVisibleTapRatio(100, 0, 0, 800)).toBeCloseTo(0.125, 3);
    expect(computeVisibleTapRatio(400, 0, 0, 800)).toBeCloseTo(0.5, 3);
    expect(computeVisibleTapRatio(720, 0, 0, 800)).toBeCloseTo(0.9, 3);

    // Usuário na página 10 (iframe deslocado -7200px em relação ao host)
    expect(computeVisibleTapRatio(7300, -7200, 0, 800)).toBeCloseTo(0.125, 3);
    expect(computeVisibleTapRatio(7600, -7200, 0, 800)).toBeCloseTo(0.5, 3);
    expect(computeVisibleTapRatio(7920, -7200, 0, 800)).toBeCloseTo(0.9, 3);

    // Última página (iframe deslocado -34200px)
    expect(computeVisibleTapRatio(34280, -34200, 0, 800)).toBeCloseTo(0.1, 3);
    expect(computeVisibleTapRatio(34920, -34200, 0, 800)).toBeCloseTo(0.9, 3);
  });
});
