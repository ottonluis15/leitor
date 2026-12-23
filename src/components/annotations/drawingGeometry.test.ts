import {
  parseDrawingPayload,
  serializeDrawingPayload,
  strokeHitsPoint,
} from './drawingGeometry';
import type { DrawingStroke } from '@/features/poc/anchorEngine';

describe('drawingGeometry', () => {
  const stroke: DrawingStroke = {
    id: 's1',
    tool: 'pen',
    color: '#C2683C',
    widthRatio: 0.005,
    points: [
      { x: 0.1, y: 0.2 },
      { x: 0.5, y: 0.2 },
    ],
  };

  it('detecta colisão da borracha em qualquer ponto do segmento', () => {
    expect(strokeHitsPoint(stroke, { x: 0.3, y: 0.21 }, 0.03)).toBe(true);
    expect(strokeHitsPoint(stroke, { x: 0.3, y: 0.6 }, 0.03)).toBe(false);
    expect(strokeHitsPoint(stroke, { x: 0.8, y: 0.2 }, 0.03)).toBe(false);
  });

  it('serializa e lê payload vetorial com segurança', () => {
    const raw = serializeDrawingPayload({
      strokes: [stroke],
      originLayout: { containerWidth: 600, containerHeight: 800, fontSizePx: 18 },
    });
    const parsed = parseDrawingPayload(raw);
    expect(parsed.strokes).toHaveLength(1);
    expect(parsed.originLayout?.fontSizePx).toBe(18);
    expect(parseDrawingPayload('json inválido').strokes).toEqual([]);
    expect(parseDrawingPayload(null).strokes).toEqual([]);
  });
});
