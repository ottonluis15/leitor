import type { DrawingStroke, LayoutSnapshot, NormalizedPoint } from '@/features/poc/anchorEngine';

export interface DrawingPayload {
  strokes: DrawingStroke[];
  originLayout?: LayoutSnapshot;
}

export function parseDrawingPayload(json: string | null | undefined): DrawingPayload {
  if (!json) return { strokes: [] };
  try {
    const parsed = JSON.parse(json) as Partial<DrawingPayload>;
    if (!Array.isArray(parsed.strokes)) return { strokes: [] };
    return {
      strokes: parsed.strokes,
      originLayout: parsed.originLayout,
    };
  } catch {
    return { strokes: [] };
  }
}

export function serializeDrawingPayload(payload: DrawingPayload): string {
  return JSON.stringify(payload);
}

function pointToSegmentDist(p: NormalizedPoint, a: NormalizedPoint, b: NormalizedPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Verifica se o ponto normalizado da borracha atinge qualquer segmento de um traço. */
export function strokeHitsPoint(
  stroke: DrawingStroke,
  point: NormalizedPoint,
  tolerance = 0.035,
): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    return Math.hypot(point.x - pts[0]!.x, point.y - pts[0]!.y) <= tolerance;
  }
  for (let i = 0; i < pts.length - 1; i += 1) {
    if (pointToSegmentDist(point, pts[i]!, pts[i + 1]!) <= tolerance) {
      return true;
    }
  }
  return false;
}
