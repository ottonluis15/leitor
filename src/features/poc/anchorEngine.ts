export interface TextQuoteAnchor {
  primaryCfi: string | null;
  quoteExact: string;
  quotePrefix: string;
  quoteSuffix: string;
}

export interface NormalizedPoint {
  /** Coordenada X normalizada [0..1] relativa à caixa da página ou bloco. */
  x: number;
  /** Coordenada Y normalizada [0..1] relativa à caixa da página ou bloco. */
  y: number;
  /** Pressão opcional da caneta stylus [0..1]. */
  pressure?: number;
}

export interface LayoutSnapshot {
  containerWidth: number;
  containerHeight: number;
  fontSizePx: number;
}

export interface DrawingStroke {
  id: string;
  tool: 'pen' | 'highlighter';
  color: string;
  /** Largura relativa à largura da caixa de referência. */
  widthRatio: number;
  points: NormalizedPoint[];
  /** Presente em EPUB refluível (Opção B: ancorado ao bloco/parágrafo). */
  blockId?: string;
  originLayout?: LayoutSnapshot;
}

export interface ResolvedTextRange {
  start: number;
  end: number;
  method: 'cfi_offset' | 'quote_with_context' | 'quote_exact';
}

/**
 * Resolve um grifo sobre o texto do parágrafo/capítulo usando duas camadas:
 * 1) Offset/CFI primário (quando o texto no índice bate exatamente com `quoteExact`).
 * 2) Fallback W3C `TextQuoteSelector` (`prefix + exact + suffix`), depois `exact`.
 */
export function resolveQuoteAnchor(
  fullText: string,
  anchor: TextQuoteAnchor,
  cachedStartOffset?: number,
): ResolvedTextRange | null {
  const { quoteExact, quotePrefix, quoteSuffix } = anchor;
  if (!quoteExact) return null;

  if (
    typeof cachedStartOffset === 'number' &&
    cachedStartOffset >= 0 &&
    fullText.slice(cachedStartOffset, cachedStartOffset + quoteExact.length) === quoteExact
  ) {
    return {
      start: cachedStartOffset,
      end: cachedStartOffset + quoteExact.length,
      method: 'cfi_offset',
    };
  }

  // Fallback 1: procura combinando prefixo + exato + sufixo para desambiguar repetições
  const candidates: number[] = [];
  let cursor = 0;
  while (cursor <= fullText.length) {
    const idx = fullText.indexOf(quoteExact, cursor);
    if (idx === -1) break;
    candidates.push(idx);
    cursor = idx + 1;
  }

  if (candidates.length === 0) return null;

  const trimmedPrefix = quotePrefix.slice(-32);
  const trimmedSuffix = quoteSuffix.slice(0, 32);

  let bestIdx: number | null = null;
  let bestScore = -1;

  for (const idx of candidates) {
    let score = 0;
    const before = fullText.slice(Math.max(0, idx - trimmedPrefix.length), idx);
    const after = fullText.slice(
      idx + quoteExact.length,
      Math.min(fullText.length, idx + quoteExact.length + trimmedSuffix.length),
    );
    if (trimmedPrefix && before === trimmedPrefix) score += 2;
    else if (trimmedPrefix && before.endsWith(trimmedPrefix.slice(-8))) score += 1;

    if (trimmedSuffix && after === trimmedSuffix) score += 2;
    else if (trimmedSuffix && after.startsWith(trimmedSuffix.slice(0, 8))) score += 1;

    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  if (bestIdx !== null && bestScore > 0) {
    return {
      start: bestIdx,
      end: bestIdx + quoteExact.length,
      method: 'quote_with_context',
    };
  }

  const first = candidates[0];
  if (first === undefined) return null;
  return {
    start: first,
    end: first + quoteExact.length,
    method: 'quote_exact',
  };
}

export function normalizePoint(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): NormalizedPoint {
  const safeW = Math.max(rect.width, 1);
  const safeH = Math.max(rect.height, 1);
  return {
    x: Math.max(0, Math.min(1, (clientX - rect.left) / safeW)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / safeH)),
  };
}

export function projectPoint(
  point: NormalizedPoint,
  boxWidth: number,
  boxHeight: number,
): { x: number; y: number } {
  return {
    x: point.x * boxWidth,
    y: point.y * boxHeight,
  };
}

/**
 * Em EPUB refluível (Opção B), detecta quando o layout atual divergiu mais de 25%
 * da proporção original do bloco para exibir indicador discreto ao usuário.
 */
export function hasLayoutDiverged(
  current: LayoutSnapshot,
  origin: LayoutSnapshot,
  threshold = 0.25,
): boolean {
  const originRatio = origin.containerWidth / Math.max(origin.containerHeight, 1);
  const currentRatio = current.containerWidth / Math.max(current.containerHeight, 1);
  const ratioDiff = Math.abs(currentRatio - originRatio) / Math.max(originRatio, 0.001);
  const fontDiff = Math.abs(current.fontSizePx - origin.fontSizePx) / Math.max(origin.fontSizePx, 1);
  return ratioDiff > threshold || fontDiff > threshold;
}
