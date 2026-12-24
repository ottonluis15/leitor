import type { NormalizedPoint } from '@/features/poc/anchorEngine';
import type { NormalizedRect } from '@/types/domain';

/**
 * Níveis de estabilização de traço (referência: `stroke_smoothing.dart` do StudyNotes).
 */
export type StabilizerLevel = 'off' | 'smooth' | 'strong';

export const STABILIZER_FACTORS: Record<StabilizerLevel, number> = {
  off: 0,
  smooth: 0.42,
  strong: 0.68,
};

/**
 * Aplica suavização exponencial de baixa latência a pontos normalizados [0..1].
 */
export function smoothNormalizedPoint(
  previous: NormalizedPoint | null,
  incoming: NormalizedPoint,
  level: StabilizerLevel,
): NormalizedPoint {
  const keep = STABILIZER_FACTORS[level];
  if (!previous || keep <= 0) return incoming;
  const take = 1 - keep;

  const prevPressure = previous.pressure ?? 0.55;
  const nextPressure = incoming.pressure ?? 0.55;

  return {
    x: previous.x * keep + incoming.x * take,
    y: previous.y * keep + incoming.y * take,
    pressure: prevPressure * keep + nextPressure * take,
  };
}

/**
 * Constrói um path SVG suave usando curvas quadráticas pelos pontos médios
 * (evita traços serrilhados ao desenhar rápido em mouse/touch/stylus).
 */
export function buildSmoothSvgPath(
  points: NormalizedPoint[],
  width: number,
  height: number,
): string {
  if (points.length === 0) return '';
  const px = (p: NormalizedPoint) => p.x * width;
  const py = (p: NormalizedPoint) => p.y * height;

  if (points.length === 1) {
    const p = points[0]!;
    const x = px(p);
    const y = py(p);
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.1).toFixed(1)} ${y.toFixed(1)}`;
  }

  if (points.length === 2) {
    const a = points[0]!;
    const b = points[1]!;
    return `M ${px(a).toFixed(1)} ${py(a).toFixed(1)} L ${px(b).toFixed(1)} ${py(b).toFixed(1)}`;
  }

  let d = `M ${px(points[0]!).toFixed(1)} ${py(points[0]!).toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const cur = points[i]!;
    const next = points[i + 1]!;
    const midX = (px(cur) + px(next)) / 2;
    const midY = (py(cur) + py(next)) / 2;
    d += ` Q ${px(cur).toFixed(1)} ${py(cur).toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${px(last).toFixed(1)} ${py(last).toFixed(1)}`;
  return d;
}

/**
 * Faz parse seguro de retângulos normalizados [0..1] salvos em `annotations.rects_json`.
 */
export function parseNormalizedRects(json: string | null | undefined): NormalizedRect[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: NormalizedRect[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Partial<NormalizedRect>;
      if (
        typeof r.x === 'number' &&
        typeof r.y === 'number' &&
        typeof r.width === 'number' &&
        typeof r.height === 'number' &&
        Number.isFinite(r.x) &&
        Number.isFinite(r.y) &&
        Number.isFinite(r.width) &&
        Number.isFinite(r.height) &&
        r.width > 0 &&
        r.height > 0
      ) {
        valid.push({
          x: Math.max(0, Math.min(1, r.x)),
          y: Math.max(0, Math.min(1, r.y)),
          width: Math.max(0, Math.min(1, r.width)),
          height: Math.max(0, Math.min(1, r.height)),
        });
      }
    }
    return valid;
  } catch {
    return [];
  }
}
