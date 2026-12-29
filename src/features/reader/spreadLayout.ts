/**
 * Arquitetura pura de spreads em página dupla e janela de carregamento de páginas
 * (Itens 4 e 6 da v0.5.0).
 */

export interface PageSpread {
  /** Índices/números das páginas que compõem o spread em ordem lógica de leitura (1 ou 2). */
  pages: number[];
  /** Verdadeiro quando o spread contém uma única página horizontal (largura > altura). */
  isLandscapeSolo: boolean;
}

/** Detecta se uma página tem orientação horizontal (paisagem / dupla escaneada). */
export function isLandscapeDimension(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return false;
  }
  return width > height * 1.05;
}

/**
 * Monta os spreads de página dupla respeitando páginas horizontais:
 * - Página horizontal fica sempre sozinha (`[p]`).
 * - Uma página vertical imediatamente antes de uma horizontal fecha sozinha (`[p]`),
 *   deixando a horizontal isolada (`[p+1]`) sem desalinhar os pares seguintes (`[p+2, p+3]`).
 */
export function buildDoublePageSpreads(
  totalPages: number,
  isLandscapeAt: (page: number) => boolean,
  baseIndex: 0 | 1 = 0,
): PageSpread[] {
  if (totalPages <= 0) return [];
  const end = baseIndex + totalPages;
  const spreads: PageSpread[] = [];
  let p = baseIndex;

  while (p < end) {
    if (isLandscapeAt(p)) {
      spreads.push({ pages: [p], isLandscapeSolo: true });
      p += 1;
      continue;
    }

    if (p + 1 < end && !isLandscapeAt(p + 1)) {
      spreads.push({ pages: [p, p + 1], isLandscapeSolo: false });
      p += 2;
      continue;
    }

    spreads.push({ pages: [p], isLandscapeSolo: false });
    p += 1;
  }

  return spreads;
}

/** Encontra o índice do spread que contém `page`. */
export function findSpreadIndexForPage(spreads: PageSpread[], page: number): number {
  if (spreads.length === 0) return 0;
  for (let i = 0; i < spreads.length; i += 1) {
    if (spreads[i]!.pages.includes(page)) return i;
  }
  return page < spreads[0]!.pages[0]! ? 0 : spreads.length - 1;
}

/** Ordena visualmente as páginas de um spread (LTR ou RTL para mangás). */
export function orderSpreadPages(pages: number[], rtl: boolean): number[] {
  if (pages.length <= 1) return pages;
  return rtl ? [...pages].reverse() : pages;
}

export interface LoadedPageWindowInput {
  activePages: number[];
  allSpreads?: PageSpread[];
  activeSpreadIndex?: number;
  totalPages: number;
  baseIndex: 0 | 1;
  /** Preferência do usuário: 1, 2, 3, 4 ou 5 (padrão 3). */
  limit: number;
}

export interface LoadedPageWindowResult {
  /** Lista ordenada por prioridade de carregamento (spread atual primeiro, depois próximo, depois anterior). */
  ordered: number[];
  /** Conjunto para checagem O(1) de quais páginas devem permanecer montadas/em cache. */
  keepSet: Set<number>;
}

/**
 * Calcula a janela exata de páginas carregadas por vez:
 * - Garante SEMPRE o par completo do spread ativo em página dupla (mesmo se `limit === 1`).
 * - Usa o orçamento restante priorizando a(s) próxima(s) página(s)/spread e depois a anterior.
 */
export function computeLoadedPageWindow({
  activePages,
  allSpreads,
  activeSpreadIndex,
  totalPages,
  baseIndex,
  limit,
}: LoadedPageWindowInput): LoadedPageWindowResult {
  const safeLimit = Math.max(1, Math.min(5, Math.round(Number.isFinite(limit) ? limit : 3)));
  const minBound = baseIndex;
  const maxBound = baseIndex + Math.max(0, totalPages) - 1;

  const ordered: number[] = [];
  const keepSet = new Set<number>();

  const pushUnique = (p: number) => {
    if (p < minBound || p > maxBound || keepSet.has(p)) return;
    keepSet.add(p);
    ordered.push(p);
  };

  // Sempre inclui 100% do spread ativo primeiro (par completo em página dupla).
  for (const p of activePages) pushUnique(p);

  const effectiveLimit = Math.max(safeLimit, keepSet.size);

  if (allSpreads && allSpreads.length > 0 && typeof activeSpreadIndex === 'number') {
    const canAddSpread = (idx: number): number[] => {
      if (idx < 0 || idx >= allSpreads.length) return [];
      return allSpreads[idx]!.pages.filter((p) => !keepSet.has(p));
    };

    let nextOffset = 1;
    let prevOffset = 1;
    while (keepSet.size < effectiveLimit) {
      const nextPages = canAddSpread(activeSpreadIndex + nextOffset);
      if (nextPages.length > 0) {
        // Só inclui spread vizinho se couber no limite, ou se houver só 1 vaga inclui a primeira página se for simples.
        if (keepSet.size + nextPages.length <= effectiveLimit) {
          for (const p of nextPages) pushUnique(p);
          nextOffset += 1;
          continue;
        }
        // Quando o limite é menor que um spread inteiro extra (ex.: 2 páginas ativas + limit 3),
        // ainda pré-carrega a primeira página do próximo spread para acelerar a checagem de orientação.
        pushUnique(nextPages[0]!);
        break;
      }

      const prevPages = canAddSpread(activeSpreadIndex - prevOffset);
      if (prevPages.length > 0) {
        if (keepSet.size + prevPages.length <= effectiveLimit) {
          for (const p of prevPages) pushUnique(p);
          prevOffset += 1;
          continue;
        }
        pushUnique(prevPages[prevPages.length - 1]!);
        break;
      }

      break;
    }

    return { ordered, keepSet };
  }

  // Modo simples (1 página ou contínuo)
  const anchor = activePages[activePages.length - 1] ?? baseIndex;
  const first = activePages[0] ?? baseIndex;
  let step = 1;
  while (keepSet.size < effectiveLimit) {
    const right = anchor + step;
    const left = first - step;
    let progressed = false;
    if (right <= maxBound) {
      pushUnique(right);
      progressed = true;
    }
    if (keepSet.size < effectiveLimit && left >= minBound) {
      pushUnique(left);
      progressed = true;
    }
    if (!progressed) break;
    step += 1;
  }

  return { ordered, keepSet };
}
