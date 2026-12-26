import type { ComicFitMode } from '@/types/domain';
import type { TocItem } from './readerTypes';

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

export interface TargetPageWidthOptions {
  isTouchLandscape?: boolean;
  fitWidthFull?: boolean;
}

/**
 * Largura padrão alvo da página no leitor:
 * - ~670 px em desktop (1920x1080)
 * - largura total no celular e em paisagem touch (ou quando fitWidthFull estiver ativo).
 */
export function computeTargetPageWidth(
  stageWidth: number,
  isMobile: boolean,
  options?: TargetPageWidthOptions,
): number {
  if (stageWidth <= 0) return 360;
  if (options?.fitWidthFull || options?.isTouchLandscape) {
    return Math.max(240, stageWidth);
  }
  if (isMobile || stageWidth < 640) {
    return Math.max(240, stageWidth);
  }
  if (stageWidth >= 694) {
    return Math.min(stageWidth - 24, 670);
  }
  return Math.max(320, stageWidth - 16);
}

/**
 * Calcula a largura alvo da página de PDF no modo Vertical (rolagem)
 * respeitando fielmente Largura, Altura e Original (Item 3).
 */
export function computePdfContinuousWidth(
  fitMode: ComicFitMode,
  stage: { width: number; height: number },
  basePageWidthPt: number,
  defaultAspectRatio: number,
  zoom: number,
): number {
  const safeZoom = Math.max(0.25, Math.min(4, Number.isFinite(zoom) ? zoom : 1));
  const safeAspect = Math.max(0.25, defaultAspectRatio || 0.707);
  const stageW = Math.max(240, stage.width);
  const stageH = Math.max(200, stage.height - 8);

  if (fitMode === 'height') {
    return Math.max(200, Math.round(stageH * safeAspect * safeZoom));
  }
  if (fitMode === 'original') {
    const naturalCssWidth = (basePageWidthPt > 0 ? basePageWidthPt : 595) * (96 / 72);
    return Math.max(200, Math.round(naturalCssWidth * safeZoom));
  }
  // fitMode === 'width': ocupa toda a largura disponível da área de leitura
  return Math.max(240, Math.round(stageW * safeZoom));
}

export interface ComicDimensions {
  width: number;
  height: number;
}

/**
 * Calcula dimensões reais em pixels para cada modo de ajuste em HQ/mangá:
 * - width: ocupa toda a largura disponível (ou metade por página em página dupla) com rolagem vertical
 * - height: mostra a página inteira na altura do container sem corte
 * - original: tamanho natural real da imagem (naturalWidth × naturalHeight) × zoom
 */
export function computeComicImageDimensions(
  fitMode: ComicFitMode,
  stage: { width: number; height: number },
  natural: { width: number; height: number } | null,
  zoom: number,
  doublePage = false,
): ComicDimensions {
  const safeZoom = Math.max(0.25, Math.min(4, Number.isFinite(zoom) ? zoom : 1));
  const stageW = Math.max(240, stage.width);
  const stageH = Math.max(200, stage.height - 4);
  const gap = doublePage ? 4 : 0;
  const availW = doublePage ? Math.max(120, Math.floor((stageW - gap) / 2)) : stageW;

  const natW = natural && natural.width > 0 ? natural.width : availW;
  const natH = natural && natural.height > 0 ? natural.height : stageH;
  const aspect = natW / Math.max(natH, 1);

  if (fitMode === 'original') {
    return {
      width: Math.max(1, Math.round(natW * safeZoom)),
      height: Math.max(1, Math.round(natH * safeZoom)),
    };
  }

  if (fitMode === 'width') {
    const w = Math.max(1, Math.round(availW * safeZoom));
    return {
      width: w,
      height: Math.max(1, Math.round(w / Math.max(aspect, 0.1))),
    };
  }

  // fitMode === 'height': contém a página inteira na altura (e não extrapola a largura em zoom 1x)
  let h = Math.max(1, Math.round(stageH * safeZoom));
  let w = Math.max(1, Math.round(h * aspect));
  if (safeZoom <= 1.001 && w > availW) {
    w = availW;
    h = Math.max(1, Math.round(w / Math.max(aspect, 0.1)));
  }
  return { width: w, height: h };
}

/**
 * Achata o sumário hierárquico em ordem de leitura preservando dados de página/fração.
 */
export function flattenToc(items: TocItem[]): TocItem[] {
  const out: TocItem[] = [];
  const walk = (list: TocItem[]) => {
    for (const item of list) {
      out.push(item);
      if (item.subitems && item.subitems.length > 0) {
        walk(item.subitems);
      }
    }
  };
  walk(items);
  return out;
}

/**
 * Resolve o capítulo atual e seu progresso percentual interno com base na página atual.
 */
export function computeChapterProgressByPage(
  toc: TocItem[],
  currentPage: number,
  totalPages: number,
): { item: TocItem | null; progress: number; prev: TocItem | null; next: TocItem | null } {
  const flat = flattenToc(toc).filter(
    (item): item is TocItem & { pageNumber: number } =>
      typeof item.pageNumber === 'number' && Number.isFinite(item.pageNumber) && item.pageNumber > 0,
  );
  if (flat.length === 0 || totalPages <= 0) {
    return { item: null, progress: 0, prev: null, next: null };
  }

  let activeIdx = -1;
  for (let i = 0; i < flat.length; i += 1) {
    if (flat[i]!.pageNumber <= currentPage) activeIdx = i;
    else break;
  }

  if (activeIdx < 0) {
    return { item: null, progress: 0, prev: null, next: flat[0] ?? null };
  }

  const active = flat[activeIdx]!;
  const next = activeIdx + 1 < flat.length ? flat[activeIdx + 1]! : null;
  const prev = activeIdx - 1 >= 0 ? flat[activeIdx - 1]! : null;
  const endPage = next ? Math.max(active.pageNumber, next.pageNumber - 1) : totalPages;
  const span = Math.max(1, endPage - active.pageNumber + 1);
  const elapsed = Math.max(1, Math.min(span, currentPage - active.pageNumber + 1));
  const progress = Math.round((elapsed / span) * 100);

  return { item: active, progress, prev, next };
}

/**
 * Calcula a fração horizontal [0..1] relativa ao container visível do leitor,
 * mesmo quando o iframe interno do foliate-paginator foi expandido para 30.000+ px.
 */
export function computeVisibleTapRatio(
  clickClientX: number,
  frameLeft: number,
  hostLeft: number,
  hostWidth: number,
): number {
  const safeWidth = Math.max(1, hostWidth);
  const xInHost = frameLeft + clickClientX - hostLeft;
  return Math.max(0, Math.min(1, xInHost / safeWidth));
}

/**
 * Serializa locator de PDF contínuo preservando o offset vertical exato dentro da página.
 */
export function formatPdfContinuousLocator(page: number, intraPageRatio: number): string {
  const safePage = Math.max(1, Math.round(page));
  const safeRatio = Math.max(0, Math.min(1, intraPageRatio));
  if (safeRatio <= 0.01) return String(safePage);
  return `${safePage}@${safeRatio.toFixed(3)}`;
}

/**
 * Lê locator de PDF tanto no formato legado ("12") quanto no exato ("12@0.350").
 */
export function parsePdfLocator(locator: string | null): { page: number; ratio: number } {
  if (!locator) return { page: 1, ratio: 0 };
  const [pagePart, ratioPart] = locator.split('@');
  const page = Number.parseInt(pagePart ?? '', 10);
  const ratio = ratioPart ? Number.parseFloat(ratioPart) : 0;
  return {
    page: Number.isFinite(page) && page >= 1 ? page : 1,
    ratio: Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0,
  };
}
