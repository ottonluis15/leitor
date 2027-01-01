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

  // fitMode === 'height' (padrão 100% = página inteira ajustada à tela sem corte em qualquer proporção)
  const baseScale = Math.min(availW / natW, stageH / natH);
  return {
    width: Math.max(1, Math.round(natW * baseScale * safeZoom)),
    height: Math.max(1, Math.round(natH * baseScale * safeZoom)),
  };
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

interface FlatTocWithDepth {
  item: TocItem;
  depth: number;
}

function flattenTocWithDepth(items: TocItem[], depth = 0): FlatTocWithDepth[] {
  const out: FlatTocWithDepth[] = [];
  for (const item of items) {
    out.push({ item, depth });
    if (item.subitems && item.subitems.length > 0) {
      out.push(...flattenTocWithDepth(item.subitems, depth + 1));
    }
  }
  return out;
}

/**
 * Calcula a página final de um nó do TOC respeitando a hierarquia:
 * - Para o item folha/ativo no rodapé (`useNextAny = true`): termina na página anterior ao próximo nó.
 * - Para um nó pai na árvore (`useNextAny = false`): termina antes do próximo irmão/tio (depth <= atual),
 *   sem ser truncado pelo seu próprio 1º subcapítulo.
 */
export function computeTocItemEndPage(
  toc: TocItem[],
  targetItem: TocItem,
  totalPages: number,
  useNextAny = false,
): number {
  const flat = flattenTocWithDepth(toc).filter(
    (entry): entry is FlatTocWithDepth & { item: TocItem & { pageNumber: number } } =>
      typeof entry.item.pageNumber === 'number' &&
      Number.isFinite(entry.item.pageNumber) &&
      entry.item.pageNumber > 0,
  );
  const idx = flat.findIndex(
    (e) => e.item.href === targetItem.href && e.item.pageNumber === targetItem.pageNumber,
  );
  if (idx < 0 || totalPages <= 0) return Math.max(1, totalPages);
  const current = flat[idx]!;
  for (let i = idx + 1; i < flat.length; i += 1) {
    const candidate = flat[i]!;
    if (useNextAny || candidate.depth <= current.depth) {
      return Math.max(current.item.pageNumber, candidate.item.pageNumber - 1);
    }
  }
  return Math.max(current.item.pageNumber, totalPages);
}

/**
 * Resolve o capítulo atual e seu progresso percentual interno real com base na página atual
 * (suportando hierarquia e offset vertical `intraPageRatio` no modo contínuo — Item 16).
 */
export function computeChapterProgressByPage(
  toc: TocItem[],
  currentPage: number,
  totalPages: number,
  intraPageRatio?: number,
): { item: TocItem | null; progress: number; prev: TocItem | null; next: TocItem | null } {
  const flatEntries = flattenTocWithDepth(toc).filter(
    (entry): entry is FlatTocWithDepth & { item: TocItem & { pageNumber: number } } =>
      typeof entry.item.pageNumber === 'number' &&
      Number.isFinite(entry.item.pageNumber) &&
      entry.item.pageNumber > 0,
  );
  if (flatEntries.length === 0 || totalPages <= 0) {
    return { item: null, progress: 0, prev: null, next: null };
  }

  let activeIdx = -1;
  for (let i = 0; i < flatEntries.length; i += 1) {
    if (flatEntries[i]!.item.pageNumber <= currentPage) activeIdx = i;
    else break;
  }

  if (activeIdx < 0) {
    return { item: null, progress: 0, prev: null, next: flatEntries[0]?.item ?? null };
  }

  const active = flatEntries[activeIdx]!;
  const next = activeIdx + 1 < flatEntries.length ? flatEntries[activeIdx + 1]!.item : null;
  const prev = activeIdx - 1 >= 0 ? flatEntries[activeIdx - 1]!.item : null;
  // Se o próximo nó tem a mesma página inicial ou pertence a outro capítulo, usa intervalo real até ele.
  const endPage = next
    ? Math.max(active.item.pageNumber, next.pageNumber - 1)
    : Math.max(active.item.pageNumber, totalPages);
  const span = Math.max(1, endPage - active.item.pageNumber + 1);
  const clampedPageOffset = Math.max(0, Math.min(span - 1, currentPage - active.item.pageNumber));
  const rawProgress =
    typeof intraPageRatio === 'number' && Number.isFinite(intraPageRatio)
      ? ((clampedPageOffset + Math.max(0, Math.min(1, intraPageRatio))) / span) * 100
      : ((clampedPageOffset + 1) / span) * 100;
  const progress = Math.max(0, Math.min(100, Math.round(rawProgress)));

  return { item: active.item, progress, prev, next };
}

export interface ReflowChapterProgressInput {
  bookFraction: number;
  sectionFraction?: number | null;
  sectionPages?: { current: number; total: number } | null;
  sectionIndex?: number | null;
  chapterStartFraction?: number | null;
  chapterEndFraction?: number | null;
  chapterStartSection?: number | null;
  chapterEndSection?: number | null;
  sectionFractions?: number[] | null;
}

/**
 * Calcula a porcentagem real dentro do capítulo atual para formatos refluíveis
 * (EPUB, MOBI6, AZW3, FB2 e TXT — Item 16), cobrindo:
 *  1) múltiplos capítulos dentro de 1 seção (ex.: MOBI6 com âncoras #filepos)
 *  2) capítulos multi-seção usando os pesos reais de `sectionFractions`
 *  3) 1 capítulo = 1 seção usando `sectionPages` ou `sectionFraction`
 */
export function computeReflowChapterProgress({
  bookFraction,
  sectionFraction,
  sectionPages,
  sectionIndex,
  chapterStartFraction,
  chapterEndFraction,
  chapterStartSection,
  chapterEndSection,
  sectionFractions,
}: ReflowChapterProgressInput): number | null {
  const clampPct = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

  // Caso 1: limites de fração no livro explícitos (ex.: âncoras dentro da mesma seção ou mapeadas do TOC).
  if (
    typeof chapterStartFraction === 'number' &&
    typeof chapterEndFraction === 'number' &&
    Number.isFinite(chapterStartFraction) &&
    Number.isFinite(chapterEndFraction) &&
    chapterEndFraction > chapterStartFraction + 1e-5
  ) {
    const ratio = (bookFraction - chapterStartFraction) / (chapterEndFraction - chapterStartFraction);
    return clampPct(ratio * 100);
  }

  // Caso 2: capítulo abrange múltiplas seções com pesos conhecidos.
  if (
    Array.isArray(sectionFractions) &&
    typeof chapterStartSection === 'number' &&
    typeof chapterEndSection === 'number' &&
    chapterEndSection > chapterStartSection &&
    chapterStartSection >= 0 &&
    chapterEndSection + 1 < sectionFractions.length
  ) {
    const startFrac = sectionFractions[chapterStartSection]!;
    const endFrac = sectionFractions[chapterEndSection + 1]!;
    if (endFrac > startFrac + 1e-5) {
      return clampPct(((bookFraction - startFrac) / (endFrac - startFrac)) * 100);
    }
  }

  // Caso 3: 1 capítulo = 1 seção — prioriza fração de conteúdo (estável ao mudar fonte, zoom ou orientação).
  if (typeof sectionFraction === 'number' && Number.isFinite(sectionFraction)) {
    return clampPct(sectionFraction * 100);
  }

  // Fallback de página caso a fração da seção ainda não tenha sido informada.
  if (sectionPages && sectionPages.total > 0) {
    const cur = Math.max(1, Math.min(sectionPages.total, sectionPages.current));
    return clampPct((cur / sectionPages.total) * 100);
  }

  // Fallback seguro caso o motor ainda não tenha informado fração da seção.
  if (typeof sectionIndex === 'number' && Array.isArray(sectionFractions)) {
    const sStart = sectionFractions[sectionIndex];
    const sEnd = sectionFractions[sectionIndex + 1];
    if (
      typeof sStart === 'number' &&
      typeof sEnd === 'number' &&
      sEnd > sStart + 1e-5
    ) {
      return clampPct(((bookFraction - sStart) / (sEnd - sStart)) * 100);
    }
  }

  return null;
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
