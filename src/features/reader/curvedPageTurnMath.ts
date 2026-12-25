/**
 * Matemática pura para a animação realista de virar folha curva (Item 17).
 * Baseada diretamente nas observações do vídeo de referência (After Effects):
 * - A folha gira em torno da lombada (0° → 180°)
 * - Curvatura dinâmica orgânica em arco (0% → pico ~55% → 0%) distribuída em N faixas
 * - Verso da folha visível após ultrapassar 90°
 * - Iluminação direcional (Spot + Ambient) por faixa e sombra projetada difusa sobre a página inferior
 */

export const DEFAULT_CURVED_STRIP_COUNT = 14;
export const CURVED_COMMIT_PROGRESS = 0.3;
export const CURVED_COMMIT_VELOCITY = 0.42; // px/ms

export interface CurvedStripTransform {
  index: number;
  /** Início normalizado da faixa na folha [0..1] */
  uStart: number;
  /** Largura normalizada da faixa [0..1] */
  uWidth: number;
  /** Ângulo Y acumulado da faixa em graus (0 = plana, 90 = perpendicular, 180 = virada) */
  angleDeg: number;
  /** Profundidade Z normalizada (em fração da largura da folha) formando o arco curvo */
  depthZ: number;
  /** Deslocamento X normalizado relativo à lombada */
  offsetX: number;
  /** Fator de brilho [0.55..1.12] simulando luz direcional sobre a curva */
  lighting: number;
  /** Verdadeiro quando esta faixa já cruzou 90° e mostra o verso da folha */
  isBackFace: boolean;
}

export interface CurvedPageTurnFrame {
  /** Progresso normalizado [0..1] */
  progress: number;
  /** Curvatura instantânea [-1..1], 0 nas extremidades e pico no meio do movimento */
  curvature: number;
  /** Se a dobra parte da borda esquerda (virar para a esquerda) ou direita */
  hingeSide: 'left' | 'right';
  /** Opacidade da sombra projetada sobre a página revelada abaixo [0..0.48] */
  castShadowOpacity: number;
  /** Posição horizontal normalizada (0..1) da borda da sombra projetada */
  castShadowEdge: number;
  /** Transformação geométrica de cada faixa da folha */
  strips: CurvedStripTransform[];
}

export function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

export function shouldCommitPageTurn(
  progress: number,
  velocityPxPerMs: number,
  blocked: boolean,
): boolean {
  if (blocked) return false;
  return progress >= CURVED_COMMIT_PROGRESS || velocityPxPerMs >= CURVED_COMMIT_VELOCITY;
}

/**
 * Calcula a geometria de uma malha de N faixas verticais formando uma folha curva em 3D.
 */
export function computeCurvedPageTurnFrame(
  rawProgress: number,
  stripCount = DEFAULT_CURVED_STRIP_COUNT,
  direction: 'next' | 'prev' = 'next',
  rtl = false,
): CurvedPageTurnFrame {
  const progress = Math.max(0, Math.min(1, Number.isFinite(rawProgress) ? rawProgress : 0));
  const count = Math.max(4, Math.min(24, Math.round(stripCount)));

  // Em LTR: "next" vira para a esquerda (lombada à esquerda). Em RTL: invertido.
  const hingeSide: 'left' | 'right' = rtl
    ? direction === 'next'
      ? 'right'
      : 'left'
    : direction === 'next'
      ? 'left'
      : 'right';

  // Curvatura senoidal: 0 em p=0 e p=1, pico orgânico em p=0.5 (fiel à curva 0 → -60% → 0 do vídeo).
  const curvature = Math.sin(progress * Math.PI) * 0.58;
  const baseAngleDeg = progress * 180;
  const uWidth = 1 / count;

  const strips: CurvedStripTransform[] = [];
  let cursorX = 0;
  let cursorZ = 0;

  for (let i = 0; i < count; i += 1) {
    const uStart = i * uWidth;
    const uMid = uStart + uWidth / 2;

    // Atraso elástico progressivo da borda livre em relação à lombada (efeito papel dobrando).
    const lagFactor = Math.pow(uMid, 1.35);
    const curlOffsetDeg = curvature * 95 * lagFactor;
    const localAngleDeg = Math.max(0, Math.min(180, baseAngleDeg - curlOffsetDeg * 0.65));
    const rad = (localAngleDeg * Math.PI) / 180;

    // Integra a posição espacial ao longo da malha para manter as faixas conectadas (sem frestas).
    const stepX = Math.cos(rad) * uWidth;
    const stepZ = Math.sin(rad) * uWidth;
    const offsetX = hingeSide === 'left' ? cursorX : 1 - cursorX - uWidth;
    const depthZ = cursorZ;

    cursorX += stepX;
    cursorZ += stepZ;

    // Iluminação direcional: crista iluminada + sombreamento suave na dobra próxima à lombada.
    const crestHighlight = Math.sin(rad) * 0.14;
    const foldShade = (1 - Math.abs(Math.cos(rad))) * (1 - uMid) * 0.24;
    const backDim = localAngleDeg > 90 ? 0.08 : 0;
    const lighting = Math.max(0.55, Math.min(1.12, 1 + crestHighlight - foldShade - backDim));

    strips.push({
      index: i,
      uStart,
      uWidth,
      angleDeg: localAngleDeg,
      depthZ,
      offsetX,
      lighting,
      isBackFace: localAngleDeg > 90,
    });
  }

  // Sombra projetada nasce na dobra e avança pela página de baixo conforme a folha levanta.
  const castShadowOpacity = Math.sin(progress * Math.PI) * 0.44;
  const castShadowEdge = Math.max(0, Math.min(1, cursorX));

  return {
    progress,
    curvature,
    hingeSide,
    castShadowOpacity,
    castShadowEdge,
    strips,
  };
}
