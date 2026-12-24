export interface PageLayoutBox {
  page: number;
  top: number;
  height: number;
}

export interface ProgressLabelInput {
  currentPage: number | null;
  totalPages: number | null;
  percentage: number;
}

/**
 * Calcula a porcentagem de leitura consistente baseada na página atual (1-based).
 */
export function computePagePercentage(currentPage: number, totalPages: number): number {
  if (totalPages <= 0) return 0;
  const clamped = Math.max(1, Math.min(totalPages, currentPage));
  return (clamped / totalPages) * 100;
}

/**
 * Converte uma fração [0..1] para um número de página válido (1-based).
 */
export function pageFromFraction(fraction: number, totalPages: number): number {
  if (totalPages <= 0) return 1;
  const clampedFrac = Math.max(0, Math.min(1, fraction));
  if (clampedFrac <= 0) return 1;
  return Math.max(1, Math.min(totalPages, Math.round(clampedFrac * totalPages) || 1));
}

/**
 * Formata o texto de progresso exibido no rodapé e na barra segmentada.
 */
export function formatPageProgressLabel(location: ProgressLabelInput | null): string {
  if (!location) return '0%';
  const pct = Math.round(Math.max(0, Math.min(100, location.percentage)));
  if (location.currentPage !== null && location.totalPages !== null && location.totalPages > 0) {
    return `Página ${location.currentPage} de ${location.totalPages} · ${pct}%`;
  }
  return `${pct}%`;
}

/**
 * Retorna a página cujo retângulo contém o centro vertical do viewport ou,
 * caso o centro esteja no espaçamento entre páginas, a página mais próxima dele.
 */
export function findCenteredPageNumber(
  scrollTop: number,
  clientHeight: number,
  pages: PageLayoutBox[],
): number {
  if (pages.length === 0) return 1;
  const centerY = scrollTop + clientHeight / 2;

  for (const box of pages) {
    if (box.top <= centerY && centerY <= box.top + box.height) {
      return box.page;
    }
  }

  let bestPage = pages[0]!.page;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const box of pages) {
    const mid = box.top + box.height / 2;
    const dist = Math.abs(mid - centerY);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestPage = box.page;
    }
  }
  return bestPage;
}

/**
 * Largura padrão alvo da página no leitor: ~670 px em desktop (1920x1080)
 * e largura total no celular.
 */
export function computeTargetPageWidth(stageWidth: number, isMobile: boolean): number {
  if (stageWidth <= 0) return 360;
  if (isMobile || stageWidth < 640) {
    return Math.max(240, stageWidth);
  }
  if (stageWidth >= 694) {
    return Math.min(stageWidth - 24, 670);
  }
  return Math.max(320, stageWidth - 16);
}
