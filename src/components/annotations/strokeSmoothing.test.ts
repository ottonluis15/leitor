import { describe, expect, it } from 'vitest';
import {
  buildSmoothSvgPath,
  parseNormalizedRects,
  smoothNormalizedPoint,
} from './strokeSmoothing';

describe('strokeSmoothing', () => {
  it('applies exponential smoothing based on stabilizer level', () => {
    const prev = { x: 0.2, y: 0.2, pressure: 0.5 };
    const next = { x: 0.8, y: 0.6, pressure: 1.0 };

    expect(smoothNormalizedPoint(prev, next, 'off')).toEqual(next);
    const smooth = smoothNormalizedPoint(prev, next, 'smooth');
    expect(smooth.x).toBeGreaterThan(0.2);
    expect(smooth.x).toBeLessThan(0.8);
    const strong = smoothNormalizedPoint(prev, next, 'strong');
    expect(strong.x).toBeLessThan(smooth.x);
  });

  it('builds quadratic SVG paths cleanly for 0, 1, 2, and 3+ points', () => {
    expect(buildSmoothSvgPath([], 100, 100)).toBe('');
    expect(buildSmoothSvgPath([{ x: 0.5, y: 0.5 }], 100, 200)).toContain('M 50.0 100.0');
    expect(
      buildSmoothSvgPath(
        [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
        ],
        100,
        100,
      ),
    ).toBe('M 0.0 0.0 L 100.0 100.0');
    const curved = buildSmoothSvgPath(
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0.2 },
        { x: 1, y: 1 },
      ],
      100,
      100,
    );
    expect(curved).toContain('Q ');
    expect(curved).toContain('L 100.0 100.0');
  });

  it('parses and clamps normalized highlight rects safely', () => {
    expect(parseNormalizedRects(null)).toEqual([]);
    expect(parseNormalizedRects('not-json')).toEqual([]);
    const rects = parseNormalizedRects(
      JSON.stringify([
        { x: 0.1, y: 0.2, width: 0.4, height: 0.05 },
        { x: -0.2, y: 0.5, width: 0, height: 0.1 },
        { bad: true },
      ]),
    );
    expect(rects).toEqual([{ x: 0.1, y: 0.2, width: 0.4, height: 0.05 }]);
  });
});
