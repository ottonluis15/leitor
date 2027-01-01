import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { EPUB } from '@foliate/epub.js';
import { makeFB2 } from '@foliate/fb2.js';
import { MOBI } from '@foliate/mobi.js';
import { unzlibSync } from '@foliate/vendor/fflate.js';
import { Overlayer } from '@foliate/overlayer.js';
import '@foliate/view.js';
import type { FoliateRelocateDetail, View } from '@foliate/view.js';
import { AlertCircle } from 'lucide-react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { buildEpubEntryUrl, buildRawBookUrl } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { getHighlightColor } from '@/styles/highlightColors';
import { computeContrastRatio, type ThemePalette } from '@/styles/themes';
import { PageInkOverlay } from '@/components/annotations/PageInkOverlay';
import type { AnnotationItem, BookItem, ReaderFlowMode, ReaderPreferences } from '@/types/domain';
import type { TextSelectionInfo } from '@/components/annotations/HighlightPopover';
import {
  computeReflowChapterProgress,
  computeVisibleTapRatio,
  flattenToc,
} from '../readerProgress';
import {
  accumulateWheelFontDelta,
  computeReflowFontFromScale,
} from '../zoomController';
import { buildReflowCss } from '../readerStyles';
import { createTxtFoliateBook, type TxtFoliateBook } from '../txtBookAdapter';
import type { ReaderHandle, ReaderLocation, ReaderSearchHit, TocItem } from '../readerTypes';

interface ReflowEngineProps {
  book: BookItem;
  palette: ThemePalette;
  prefs: ReaderPreferences;
  flowMode: ReaderFlowMode;
  doublePage?: boolean;
  initialLocator: string | null;
  initialPercentage?: number | null;
  tempOverlayColor?: string | null;
  isOledTheme?: boolean;
  annotations: AnnotationItem[];
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded: (toc: TocItem[]) => void;
  onCenterTap: () => void;
  onSideTap: (side: 'left' | 'right') => void;
  onTextSelected?: (selection: TextSelectionInfo | null) => void;
  onAnnotationClick?: (annotation: AnnotationItem) => void;
  onExternalLink?: (url: string) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onDoubleTapZoom?: (dir: 'in' | 'out') => void;
  onWheelZoom?: (delta: 1 | -1) => void;
  onFontSizeChange?: (nextFontPx: number) => void;
}

const MAX_SINGLE_GET_BYTES = 60 * 1024 * 1024;
const RANGE_CHUNK_BYTES = 4 * 1024 * 1024;

function recordPerf(patch: { openMs?: number; renderMs?: number; cachedPages?: number }): void {
  if (typeof window === 'undefined') return;
  const w = window as unknown as {
    __LEITOR_PERF__?: { openMs?: number; renderMs?: number; cachedPages?: number };
  };
  w.__LEITOR_PERF__ = { ...(w.__LEITOR_PERF__ ?? {}), ...patch };
}

async function fetchRawBookBlob(url: string, knownFileSize: number): Promise<Blob> {
  if (knownFileSize <= 0 || knownFileSize <= MAX_SINGLE_GET_BYTES) {
    const res = await fetch(url);
    if (res.ok) return res.blob();
    if (res.status !== 416) {
      throw new Error(`Falha ao carregar arquivo (${res.status})`);
    }
  }

  const head = await fetch(url, { method: 'HEAD' });
  const headerSize = Number(head.headers.get('x-leitor-file-size') ?? head.headers.get('content-length') ?? knownFileSize);
  const totalLen = Number.isFinite(headerSize) && headerSize > 0 ? headerSize : knownFileSize;
  if (!Number.isFinite(totalLen) || totalLen <= 0) {
    throw new Error('Não foi possível determinar o tamanho do arquivo.');
  }

  const parts: BlobPart[] = [];
  for (let start = 0; start < totalLen; start += RANGE_CHUNK_BYTES) {
    const end = Math.min(totalLen - 1, start + RANGE_CHUNK_BYTES - 1);
    const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
    if (!res.ok && res.status !== 206) {
      throw new Error(`Falha ao baixar bloco ${start}-${end} (${res.status})`);
    }
    parts.push(await res.arrayBuffer());
  }
  return new Blob(parts);
}

function mapTocItems(
  items: Array<{ label: string; href: string; subitems?: unknown[] }> = [],
  totalCountRef = { idx: 0 },
  estimatedTotal = 1,
): TocItem[] {
  return items.map((item) => {
    const currentIdx = totalCountRef.idx;
    totalCountRef.idx += 1;
    const subitems = Array.isArray(item.subitems)
      ? mapTocItems(
          item.subitems as Array<{ label: string; href: string; subitems?: unknown[] }>,
          totalCountRef,
          estimatedTotal,
        )
      : undefined;
    return {
      label: item.label,
      href: item.href,
      fraction: estimatedTotal > 0 ? currentIdx / estimatedTotal : null,
      subitems,
    };
  });
}

function countTocNodes(items: Array<{ subitems?: unknown[] }> = []): number {
  let total = 0;
  for (const item of items) {
    total += 1;
    if (Array.isArray(item.subitems)) {
      total += countTocNodes(item.subitems as Array<{ subitems?: unknown[] }>);
    }
  }
  return total;
}

interface AutoTocTarget {
  index: number;
  selectorIndex: number;
  text: string;
}

async function generateAutoTocFromHeadings(view: View): Promise<{
  items: TocItem[];
  targets: Map<string, AutoTocTarget>;
}> {
  const items: TocItem[] = [];
  const targets = new Map<string, AutoTocTarget>();
  const sections = view.book.sections ?? [];
  const limit = Math.min(sections.length, 60);
  const stack: Array<{ level: number; item: TocItem }> = [];

  for (let secIdx = 0; secIdx < limit; secIdx += 1) {
    const sec = sections[secIdx] as { id?: string; createDocument?: () => Promise<Document> };
    if (!sec?.createDocument) continue;
    try {
      const doc = await sec.createDocument();
      const headings = Array.from(doc.querySelectorAll('h1, h2, h3'));
      headings.forEach((el, hIdx) => {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text.length < 2 || text.length > 100) return;
        const level = Number.parseInt(el.tagName.slice(1), 10) || 1;
        let href: string;
        if (el.id && sec.id) {
          href = `${sec.id}#${el.id}`;
        } else {
          href = `auto-toc:${secIdx}:${hIdx}`;
          targets.set(href, { index: secIdx, selectorIndex: hIdx, text });
        }
        const node: TocItem = { label: text, href };
        while (stack.length > 0 && stack[stack.length - 1]!.level >= level) {
          stack.pop();
        }
        if (stack.length === 0) {
          items.push(node);
        } else {
          const parent = stack[stack.length - 1]!.item;
          parent.subitems = parent.subitems ? [...parent.subitems, node] : [node];
        }
        stack.push({ level, item: node });
      });
    } catch {
      // Ignora seção sem documento válido
    }
  }
  return { items, targets };
}

function applyRealTocFractions(items: TocItem[], view: View): TocItem[] {
  const secFracs = view.getSectionFractions?.() ?? [];
  const walk = (list: TocItem[]): TocItem[] =>
    list.map((item) => {
      let realFrac = item.fraction ?? null;
      if (secFracs.length > 1) {
        const autoMatch = item.href.match(/^auto-toc:(\d+):/);
        if (autoMatch) {
          const secIdx = Number.parseInt(autoMatch[1]!, 10);
          const f = secFracs[secIdx];
          if (typeof f === 'number' && Number.isFinite(f)) {
            realFrac = Math.max(0, Math.min(1, f));
          }
        } else {
          try {
            const res = view.resolveNavigation?.(item.href);
            if (res && typeof res.index === 'number' && res.index >= 0) {
              const f = secFracs[res.index];
              if (typeof f === 'number' && Number.isFinite(f)) {
                realFrac = Math.max(0, Math.min(1, f));
              }
            }
          } catch {
            // Mantém estimativa
          }
        }
      }
      return {
        ...item,
        fraction: realFrac,
        subitems: item.subitems ? walk(item.subitems) : undefined,
      };
    });
  return walk(items);
}

interface TocSpanInfo {
  href: string;
  sectionIndex: number;
  endSectionIndex: number;
}

function buildTocSpanMap(view: View, flat: TocItem[]): Map<string, TocSpanInfo> {
  const map = new Map<string, TocSpanInfo>();
  if (!view.resolveNavigation) return map;
  const resolved: Array<{ href: string; index: number }> = [];
  for (const item of flat) {
    try {
      const r = view.resolveNavigation(item.href);
      if (r && typeof r.index === 'number' && r.index >= 0) {
        resolved.push({ href: item.href, index: r.index });
      }
    } catch {
      // Ignora âncora não resolvida
    }
  }
  const totalSections = view.book.sections?.length ?? 1;
  for (let i = 0; i < resolved.length; i += 1) {
    const cur = resolved[i]!;
    const next = resolved[i + 1];
    const endSec = next
      ? next.index > cur.index
        ? next.index - 1
        : cur.index
      : Math.max(cur.index, totalSections - 1);
    map.set(cur.href, {
      href: cur.href,
      sectionIndex: cur.index,
      endSectionIndex: endSec,
    });
  }
  return map;
}

/**
 * Calcula posições normalizadas [0..1] de âncoras de capítulos que dividem a MESMA seção
 * (caso clássico de MOBI6 com âncoras #filepos).
 */
function measureSameSectionAnchors(
  view: View,
  doc: Document,
  sectionIndex: number,
  flat: TocItem[],
  spanMap: Map<string, TocSpanInfo>,
): Map<string, { start: number; end: number }> {
  const out = new Map<string, { start: number; end: number }>();
  if (!view.resolveNavigation) return out;
  const itemsInSection = flat.filter((t) => spanMap.get(t.href)?.sectionIndex === sectionIndex);
  if (itemsInSection.length <= 1) return out;

  const docRect = doc.documentElement.getBoundingClientRect();
  const totalSpan = Math.max(docRect.width, doc.documentElement.scrollWidth, 1);
  const points: Array<{ href: string; pos: number }> = [];

  for (const item of itemsInSection) {
    try {
      const res = view.resolveNavigation(item.href);
      const target = res?.anchor?.(doc);
      if (!target) continue;
      const r =
        target instanceof Range
          ? target.getBoundingClientRect()
          : target.getBoundingClientRect();
      const raw = (r.left - docRect.left) / totalSpan;
      if (Number.isFinite(raw)) {
        points.push({ href: item.href, pos: Math.max(0, Math.min(1, raw)) });
      }
    } catch {
      // Ignora âncora sem retângulo
    }
  }

  points.sort((a, b) => a.pos - b.pos);
  for (let i = 0; i < points.length; i += 1) {
    const cur = points[i]!;
    const next = points[i + 1];
    out.set(cur.href, {
      start: cur.pos,
      end: next && next.pos > cur.pos + 1e-4 ? next.pos : 1,
    });
  }
  return out;
}

export const ReflowEngine = forwardRef<ReaderHandle, ReflowEngineProps>(function ReflowEngine(
  {
    book,
    palette,
    prefs,
    flowMode,
    doublePage = false,
    initialLocator,
    initialPercentage = null,
    tempOverlayColor = null,
    isOledTheme = false,
    annotations,
    onLocationChange,
    onTocLoaded,
    onCenterTap,
    onSideTap,
    onTextSelected,
    onAnnotationClick,
    onExternalLink,
    onKeyDown,
    onDoubleTapZoom,
    onWheelZoom,
    onFontSizeChange,
  },
  ref,
) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<View | null>(null);
  const txtBookRef = useRef<TxtFoliateBook | null>(null);
  const flatTocRef = useRef<TocItem[]>([]);
  const autoTocTargetsRef = useRef<Map<string, AutoTocTarget>>(new Map());
  const tocSpanMapRef = useRef<Map<string, TocSpanInfo>>(new Map());
  const sameSectionBoundsRef = useRef<Map<string, { start: number; end: number }>>(new Map());
  const activeDocRef = useRef<{ doc: Document; index: number } | null>(null);
  const lastLocRef = useRef<ReaderLocation | null>(null);
  const appliedHighlightsRef = useRef<Set<string>>(new Set());
  const lastSelectionAtRef = useRef(0);
  const lastTouchDragAtRef = useRef(0);
  const lastTouchHandledAtRef = useRef(0);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const turnPulseTimerRef = useRef<number | null>(null);
  const wheelAccumRef = useRef(0);
  const prevFontSizeRef = useRef(prefs.fontSizePx);
  const systemReduced = useReducedMotion();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentLocatorKey, setCurrentLocatorKey] = useState('page-1');
  const [inkVisible, setInkVisible] = useState(true);
  const [turnPulse, setTurnPulse] = useState<{ dir: 'next' | 'prev'; seq: number } | null>(null);
  const inkRevealTimerRef = useRef<number | null>(null);

  const callbacksRef = useRef({
    onLocationChange,
    onTocLoaded,
    onCenterTap,
    onSideTap,
    onTextSelected,
    onAnnotationClick,
    onExternalLink,
    onKeyDown,
    onDoubleTapZoom,
    onWheelZoom,
    onFontSizeChange,
    fontSizePx: prefs.fontSizePx,
    annotations,
    pageTurnAnimation: prefs.pageTurnAnimation,
    flowMode,
    systemReduced,
  });
  useEffect(() => {
    callbacksRef.current = {
      onLocationChange,
      onTocLoaded,
      onCenterTap,
      onSideTap,
      onTextSelected,
      onAnnotationClick,
      onExternalLink,
      onKeyDown,
      onDoubleTapZoom,
      onWheelZoom,
      onFontSizeChange,
      fontSizePx: prefs.fontSizePx,
      annotations,
      pageTurnAnimation: prefs.pageTurnAnimation,
      flowMode,
      systemReduced,
    };
  });

  const triggerTurnPulse = (dir: 'next' | 'prev') => {
    if (
      !callbacksRef.current.pageTurnAnimation ||
      callbacksRef.current.systemReduced ||
      callbacksRef.current.flowMode !== 'paginated'
    ) {
      return;
    }
    setTurnPulse((prev) => ({ dir, seq: (prev?.seq ?? 0) + 1 }));
    if (turnPulseTimerRef.current !== null) window.clearTimeout(turnPulseTimerRef.current);
    turnPulseTimerRef.current = window.setTimeout(() => {
      setTurnPulse(null);
      turnPulseTimerRef.current = null;
    }, 340);
  };

  const handleTapRatio = (ratio: number) => {
    if (ratio < 0.25) callbacksRef.current.onSideTap('left');
    else if (ratio > 0.75) callbacksRef.current.onSideTap('right');
    else callbacksRef.current.onCenterTap();
  };

  const beginPageTransition = (dir?: 'next' | 'prev') => {
    if (dir) triggerTurnPulse(dir);
    // Oculta imediatamente o desenho da página anterior para nunca vazar na próxima.
    setInkVisible(false);
    if (inkRevealTimerRef.current !== null) {
      window.clearTimeout(inkRevealTimerRef.current);
      inkRevealTimerRef.current = null;
    }
    inkRevealTimerRef.current = window.setTimeout(() => {
      setInkVisible(true);
      inkRevealTimerRef.current = null;
    }, 520);
  };

  const navigateChapter = (delta: -1 | 1) => {
    const view = viewRef.current;
    const flat = flatTocRef.current;
    if (!view || flat.length === 0) return;
    const currentHref = lastLocRef.current?.chapterHref;
    const currentIdx = currentHref ? flat.findIndex((i) => i.href === currentHref) : -1;
    const targetIdx =
      currentIdx >= 0
        ? Math.max(0, Math.min(flat.length - 1, currentIdx + delta))
        : delta > 0
          ? 0
          : flat.length - 1;
    const target = flat[targetIdx];
    if (target?.href) {
      beginPageTransition(delta > 0 ? 'next' : 'prev');
      void view.goTo(target.href);
    }
  };

  useImperativeHandle(ref, () => ({
    prev: () => {
      beginPageTransition('prev');
      void viewRef.current?.prev();
    },
    next: () => {
      beginPageTransition('next');
      void viewRef.current?.next();
    },
    prevChapter: () => navigateChapter(-1),
    nextChapter: () => navigateChapter(1),
    goToPage: (page: number) => {
      const view = viewRef.current;
      const total = lastLocRef.current?.totalPages;
      if (!view) return;
      beginPageTransition();
      if (total && total > 1) {
        const clamped = Math.max(1, Math.min(total, page));
        void view.goToFraction((clamped - 1) / (total - 1));
      } else {
        void view.goToFraction(0);
      }
    },
    goToLocator: (locator: string) => {
      const view = viewRef.current;
      if (!view) return;
      beginPageTransition();
      if (locator.startsWith('auto-toc:')) {
        const target = autoTocTargetsRef.current.get(locator);
        if (target) {
          void view.goTo(target.index);
          return;
        }
      }
      if (locator.startsWith('fraction:')) {
        const frac = Number.parseFloat(locator.slice('fraction:'.length));
        if (Number.isFinite(frac)) {
          void view.goToFraction(Math.max(0, Math.min(1, frac)));
          return;
        }
      }
      void view.goTo(locator);
    },
    goToFraction: (fraction: number) => {
      beginPageTransition();
      void viewRef.current?.goToFraction(Math.max(0, Math.min(1, fraction)));
    },
    search: async (query: string): Promise<ReaderSearchHit[]> => {
      const view = viewRef.current;
      if (!view) return [];
      const hits: ReaderSearchHit[] = [];
      let counter = 0;
      for await (const res of view.search({ query })) {
        if (res === 'done') break;
        if (res.subitems) {
          for (const sub of res.subitems) {
            counter += 1;
            hits.push({
              id: `${sub.cfi}-${counter}`,
              label: res.label || 'Resultado',
              excerpt: `${sub.excerpt.pre}${sub.excerpt.match}${sub.excerpt.post}`,
              locator: sub.cfi,
            });
            if (hits.length >= 100) return hits;
          }
        }
      }
      return hits;
    },
    clearSearch: () => {
      viewRef.current?.clearSearch();
    },
  }));

  // Monta e abre o livro no <foliate-view>
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    const openStart = performance.now();
    let loadedBook: { destroy?: () => void } | null = null;

    const view = document.createElement('foliate-view') as View;
    view.style.width = '100%';
    view.style.height = '100%';
    view.style.display = 'block';
    host.innerHTML = '';
    host.appendChild(view);
    viewRef.current = view;

    const handleRelocate = (ev: Event) => {
      const detail = (ev as CustomEvent<FoliateRelocateDetail>).detail;
      const frac = Math.max(0, Math.min(1, detail.fraction ?? 0));
      const pct = frac * 100;
      const sectionIdx = detail.sectionIndex ?? detail.section?.current ?? null;
      const secFrac =
        typeof detail.sectionFraction === 'number' && Number.isFinite(detail.sectionFraction)
          ? detail.sectionFraction
          : null;
      const secPages = detail.sectionPages ?? null;
      const chapterHref = detail.tocItem?.href ?? null;
      const span = chapterHref ? tocSpanMapRef.current.get(chapterHref) : undefined;
      const sameSec = chapterHref ? sameSectionBoundsRef.current.get(chapterHref) : undefined;

      // Calcula a porcentagem REAL dentro do capítulo atual (Item 16)!
      const chapterPct = sameSec
        ? computeReflowChapterProgress({
            bookFraction: secFrac ?? frac,
            chapterStartFraction: sameSec.start,
            chapterEndFraction: sameSec.end,
          })
        : computeReflowChapterProgress({
            bookFraction: frac,
            sectionFraction: secFrac,
            sectionPages: secPages,
            sectionIndex: sectionIdx,
            chapterStartSection: span?.sectionIndex ?? null,
            chapterEndSection: span?.endSectionIndex ?? null,
            sectionFractions: view.getSectionFractions?.() ?? null,
          });

      const loc: ReaderLocation = {
        locatorType: 'cfi',
        locatorValue: detail.cfi ?? `fraction:${frac.toFixed(5)}`,
        chapterTitle: detail.tocItem?.label ?? null,
        chapterHref,
        chapterProgress: chapterPct,
        currentPage: detail.location?.current !== undefined ? detail.location.current + 1 : null,
        totalPages: detail.location?.total ?? null,
        percentage: pct,
        fallbackFraction: frac,
      };
      lastLocRef.current = loc;
      setCurrentLocatorKey(loc.locatorValue || 'page-1');
      if (inkRevealTimerRef.current !== null) {
        window.clearTimeout(inkRevealTimerRef.current);
        inkRevealTimerRef.current = null;
      }
      setInkVisible(true);
      callbacksRef.current.onLocationChange(loc);
    };

    const handleDrawAnnotation = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{
          draw: (func: typeof Overlayer.highlight, opts?: { color?: string }) => void;
          annotation: { value: string; color?: string };
        }>
      ).detail;
      const token = getHighlightColor(detail.annotation.color ?? 'amber');
      detail.draw(Overlayer.highlight, { color: token.soft });
    };

    const handleCreateOverlay = () => {
      for (const ann of callbacksRef.current.annotations) {
        if ((ann.kind === 'highlight' || ann.kind === 'note') && ann.locatorType === 'cfi') {
          appliedHighlightsRef.current.add(`${ann.locatorValue}::${ann.color}`);
          void view.addAnnotation({ value: ann.locatorValue, color: ann.color }).catch(() => {
            // Ignora CFI obsoleto/não resolvido nesta seção
          });
        }
      }
    };

    const handleExternalLink = (ev: Event) => {
      ev.preventDefault();
      const detail = (ev as CustomEvent<{ href_?: string }>).detail;
      if (detail?.href_) {
        callbacksRef.current.onExternalLink?.(detail.href_);
      }
    };

    const handleInternalLink = () => {
      beginPageTransition();
    };

    const handleShowAnnotation = (ev: Event) => {
      const detail = (ev as CustomEvent<{ value: string }>).detail;
      const match = callbacksRef.current.annotations.find((a) => a.locatorValue === detail.value);
      if (match) callbacksRef.current.onAnnotationClick?.(match);
    };

    const handleLoad = (ev: Event) => {
      const { doc, index } = (ev as CustomEvent<{ doc: Document; index: number }>).detail ?? {};
      if (!doc) return;
      activeDocRef.current = { doc, index };

      // Mede âncoras de capítulos que compartilham a mesma seção (ex.: MOBI6).
      window.setTimeout(() => {
        if (cancelled) return;
        sameSectionBoundsRef.current = measureSameSectionAnchors(
          view,
          doc,
          index,
          flatTocRef.current,
          tocSpanMapRef.current,
        );
      }, 150);

      const emitSelection = () => {
        const sel = doc.defaultView?.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
        const quoteExact = sel.toString().trim();
        if (!quoteExact) return;

        const range = sel.getRangeAt(0);
        let cfi: string;
        try {
          cfi = view.getCFI(index, range) || '';
        } catch {
          cfi = '';
        }
        const rect = range.getBoundingClientRect();
        const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect();
        const left = (frameRect?.left ?? 0) + rect.left;
        const top = (frameRect?.top ?? 0) + rect.top;
        const right = (frameRect?.left ?? 0) + rect.right;
        const bottom = (frameRect?.top ?? 0) + rect.bottom;
        const x = left + rect.width / 2;
        const y = top;

        const containerText = range.commonAncestorContainer.textContent ?? '';
        const foundIdx = containerText.indexOf(quoteExact);
        const quotePrefix = foundIdx > 0 ? containerText.slice(Math.max(0, foundIdx - 32), foundIdx) : '';
        const quoteSuffix =
          foundIdx >= 0
            ? containerText.slice(foundIdx + quoteExact.length, foundIdx + quoteExact.length + 32)
            : '';

        if (!cfi) {
          cfi = `quote:${index}:${Math.max(0, foundIdx)}`;
        }

        lastSelectionAtRef.current = performance.now();
        callbacksRef.current.onTextSelected?.({
          locatorType: 'cfi',
          locatorValue: cfi,
          quoteExact,
          quotePrefix,
          quoteSuffix,
          chapterTitle: lastLocRef.current?.chapterTitle ?? null,
          pageNumber: lastLocRef.current?.currentPage ?? null,
          percentage: lastLocRef.current?.percentage ?? null,
          x,
          y,
          selectionRect: { left, top, right, bottom },
        });
      };

      // Encaminha atalhos de teclado de dentro do iframe.
      doc.addEventListener('keydown', (keyEv: KeyboardEvent) => {
        callbacksRef.current.onKeyDown?.(keyEv);
      });

      // PC: Ctrl+rolagem do mouse altera o tamanho da fonte com acumulador suave (Itens 1 e zoom unificado).
      doc.addEventListener(
        'wheel',
        (wEv: WheelEvent) => {
          if (!(wEv.ctrlKey || wEv.metaKey)) return;
          wEv.preventDefault();
          wEv.stopPropagation();
          const { steps, remainder } = accumulateWheelFontDelta(wheelAccumRef.current, wEv.deltaY, 40);
          wheelAccumRef.current = remainder;
          if (steps !== 0) {
            if (callbacksRef.current.onFontSizeChange) {
              const next = Math.max(12, Math.min(36, callbacksRef.current.fontSizePx + steps));
              if (next !== callbacksRef.current.fontSizePx) {
                callbacksRef.current.onFontSizeChange(next);
              }
            } else {
              const dir: 1 | -1 = steps > 0 ? 1 : -1;
              for (let i = 0; i < Math.abs(steps); i += 1) {
                callbacksRef.current.onWheelZoom?.(dir);
              }
            }
          }
        },
        { passive: false },
      );

      // Suprime menu flutuante nativo em touch/Android preservando seleção e alças.
      doc.addEventListener('contextmenu', (ctxEv: MouseEvent) => {
        const sel = doc.defaultView?.getSelection()?.toString() ?? '';
        if (sel.trim().length > 0) {
          ctxEv.preventDefault();
        }
      });

      let selChangeTimer: number | null = null;
      doc.addEventListener('selectionchange', () => {
        if (selChangeTimer !== null) window.clearTimeout(selChangeTimer);
        selChangeTimer = window.setTimeout(() => {
          selChangeTimer = null;
          const sel = doc.defaultView?.getSelection();
          if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
            emitSelection();
          }
        }, 140);
      });

      let touchStartX = 0;
      let touchStartY = 0;
      let touchStartRatio: number | null = null;
      let touchMoved = false;
      let pinchActive = false;
      let pinchStartDist = 0;
      let pinchStartFontPx = 18;
      let pinchLastRatio = 1;

      const resetHostPinchPreview = () => {
        const h = hostRef.current;
        if (!h) return;
        h.style.transform = '';
        h.style.transformOrigin = '';
        h.style.willChange = '';
      };

      doc.addEventListener(
        'touchstart',
        (te: TouchEvent) => {
          if (te.touches.length >= 2) {
            const a = te.touches[0]!;
            const b = te.touches[1]!;
            pinchActive = true;
            pinchStartDist = Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
            pinchStartFontPx = callbacksRef.current.fontSizePx;
            pinchLastRatio = 1;
            touchMoved = true;
            lastTouchDragAtRef.current = performance.now();
            if (singleTapTimerRef.current !== null) {
              window.clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            try {
              doc.defaultView?.getSelection()?.removeAllRanges();
            } catch {
              // Ignora
            }
            return;
          }
          const t = te.touches[0];
          if (t) {
            touchStartX = t.clientX;
            touchStartY = t.clientY;
            touchMoved = false;
            const hostRect = hostRef.current?.getBoundingClientRect();
            const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect();
            touchStartRatio = computeVisibleTapRatio(
              t.clientX,
              frameRect?.left ?? 0,
              hostRect?.left ?? 0,
              hostRect?.width || window.innerWidth,
            );
          }
        },
        { passive: true },
      );

      doc.addEventListener(
        'touchmove',
        (te: TouchEvent) => {
          if (te.touches.length >= 2 && pinchActive) {
            te.preventDefault();
            const a = te.touches[0]!;
            const b = te.touches[1]!;
            const currDist = Math.max(12, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
            pinchLastRatio = Math.max(0.65, Math.min(1.65, currDist / pinchStartDist));
            const h = hostRef.current;
            if (h) {
              h.style.transformOrigin = 'center center';
              h.style.willChange = 'transform';
              h.style.transform = `scale(${pinchLastRatio.toFixed(4)})`;
            }
            return;
          }
          const t = te.touches[0];
          if (t && Math.hypot(t.clientX - touchStartX, t.clientY - touchStartY) > 12) {
            touchMoved = true;
            lastTouchDragAtRef.current = performance.now();
            if (singleTapTimerRef.current !== null) {
              window.clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            setInkVisible(false);
          }
        },
        { passive: false },
      );

      doc.addEventListener('mouseup', () => {
        window.setTimeout(emitSelection, 20);
      });

      // Captura de toque unificada diretamente no touchend (Itens 11, 13 e 14):
      // sem depender do `click` sintético bloqueado por `relocate` espúrio!
      doc.addEventListener('touchend', (te: TouchEvent) => {
        if (pinchActive) {
          if (te.touches.length < 2) {
            pinchActive = false;
            resetHostPinchPreview();
            const nextFontPx = computeReflowFontFromScale(pinchStartFontPx, pinchLastRatio);
            lastTouchHandledAtRef.current = performance.now();
            if (nextFontPx !== pinchStartFontPx) {
              callbacksRef.current.onFontSizeChange?.(nextFontPx);
            }
          }
          return;
        }
        const target = te.target as HTMLElement | null;
        if (touchMoved) {
          lastTouchDragAtRef.current = performance.now();
          if (inkRevealTimerRef.current !== null) window.clearTimeout(inkRevealTimerRef.current);
          inkRevealTimerRef.current = window.setTimeout(() => setInkVisible(true), 520);
          return;
        }
        window.setTimeout(emitSelection, 60);
        if (target?.closest('a[href]')) return;

        const changed = te.changedTouches[0];
        if (!changed) return;
        const now = performance.now();
        if (now - lastSelectionAtRef.current < 300) return;
        const sel = doc.defaultView?.getSelection()?.toString() ?? '';
        if (sel.trim().length > 0) return;

        lastTouchHandledAtRef.current = now;
        const ratio =
          touchStartRatio !== null
            ? touchStartRatio
            : computeVisibleTapRatio(
                changed.clientX,
                doc.defaultView?.frameElement?.getBoundingClientRect().left ?? 0,
                hostRef.current?.getBoundingClientRect().left ?? 0,
                hostRef.current?.getBoundingClientRect().width || window.innerWidth,
              );
        touchStartRatio = null;

        const prevTap = lastTapRef.current;
        if (
          prevTap &&
          now - prevTap.time < 260 &&
          Math.hypot(changed.clientX - prevTap.x, changed.clientY - prevTap.y) < 32
        ) {
          lastTapRef.current = null;
          if (singleTapTimerRef.current !== null) {
            window.clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          callbacksRef.current.onDoubleTapZoom?.('in');
          return;
        }

        lastTapRef.current = { time: now, x: changed.clientX, y: changed.clientY };
        callbacksRef.current.onTextSelected?.(null);

        if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = window.setTimeout(() => {
          singleTapTimerRef.current = null;
          handleTapRatio(ratio);
        }, 230);
      });

      // Mouse (desktop): resposta imediata sem atraso de toque duplo.
      doc.addEventListener('click', (clickEv: MouseEvent) => {
        const target = clickEv.target as HTMLElement | null;
        if (target?.closest('a[href]')) return;
        const now = performance.now();
        if (now - lastTouchHandledAtRef.current < 480) return;
        if (now - lastSelectionAtRef.current < 320) return;
        if (now - lastTouchDragAtRef.current < 380) return;
        const selection = doc.defaultView?.getSelection()?.toString() ?? '';
        if (selection.trim().length > 0) return;

        callbacksRef.current.onTextSelected?.(null);

        const hostRect = hostRef.current?.getBoundingClientRect();
        const frameRect = doc.defaultView?.frameElement?.getBoundingClientRect();
        const ratio = computeVisibleTapRatio(
          clickEv.clientX,
          frameRect?.left ?? 0,
          hostRect?.left ?? 0,
          hostRect?.width || window.innerWidth,
        );
        handleTapRatio(ratio);
      });
    };

    view.addEventListener('relocate', handleRelocate);
    view.addEventListener('load', handleLoad);
    view.addEventListener('draw-annotation', handleDrawAnnotation);
    view.addEventListener('create-overlay', handleCreateOverlay);
    view.addEventListener('show-annotation', handleShowAnnotation);
    view.addEventListener('external-link', handleExternalLink);
    view.addEventListener('link', handleInternalLink);

    const openBook = async () => {
      setLoading(true);
      setError(null);
      try {
        let foliateBook: unknown;

        if (book.format === 'epub') {
          const epubSizes = await tauriApi.getEpubEntrySizes(book.id).catch(() => ({} as Record<string, number>));
          const loader = {
            loadText: async (entryName: string): Promise<string | null> => {
              const res = await fetch(buildEpubEntryUrl(book.id, entryName));
              return res.ok ? res.text() : null;
            },
            loadBlob: async (entryName: string, type?: string): Promise<Blob | null> => {
              const res = await fetch(buildEpubEntryUrl(book.id, entryName));
              if (!res.ok) return null;
              const buf = await res.arrayBuffer();
              return new Blob([buf], { type: type ?? res.headers.get('content-type') ?? undefined });
            },
            getSize: (entryName: string) =>
              epubSizes[entryName] ?? epubSizes[entryName.toLowerCase()] ?? 0,
          };
          foliateBook = await new EPUB(loader).init();
        } else if (book.format === 'mobi' || book.format === 'azw3') {
          const blob = await fetchRawBookBlob(buildRawBookUrl(book.id), book.fileSize);
          const file = new File([blob], book.fileName);
          foliateBook = await new MOBI({ unzlib: unzlibSync }).open(file);
        } else if (book.format === 'fb2') {
          const blob = await fetchRawBookBlob(buildRawBookUrl(book.id), book.fileSize);
          foliateBook = await makeFB2(blob);
        } else if (book.format === 'txt') {
          const doc = await tauriApi.readTxtDocument(book.id);
          const adapted = createTxtFoliateBook(book.title, book.author, doc);
          txtBookRef.current = adapted;
          foliateBook = adapted;
        } else {
          throw new Error(`Formato não refluível: ${book.format}`);
        }

        loadedBook = foliateBook as { destroy?: () => void };
        if (cancelled) {
          loadedBook?.destroy?.();
          return;
        }

        await view.open(foliateBook);
        if (cancelled) return;

        const rawToc = view.book.toc ?? [];
        let mappedToc: TocItem[];
        autoTocTargetsRef.current.clear();
        if (rawToc.length > 0) {
          const totalToc = Math.max(1, countTocNodes(rawToc));
          mappedToc = applyRealTocFractions(mapTocItems(rawToc, { idx: 0 }, totalToc), view);
        } else if (book.format === 'epub') {
          const generated = await generateAutoTocFromHeadings(view);
          autoTocTargetsRef.current = generated.targets;
          mappedToc = applyRealTocFractions(generated.items, view);
        } else {
          mappedToc = [];
        }
        flatTocRef.current = flattenToc(mappedToc);
        tocSpanMapRef.current = buildTocSpanMap(view, flatTocRef.current);

        view.renderer.setAttribute('flow', flowMode === 'scrolled' ? 'scrolled' : 'paginated');
        view.renderer.setAttribute('max-column-count', doublePage ? '2' : '1');
        if (prefs.pageTurnAnimation && !systemReduced) {
          view.renderer.setAttribute('animated', '');
        } else {
          view.renderer.removeAttribute('animated');
        }
        view.renderer.setStyles?.(buildReflowCss(palette, prefs, undefined, doublePage));

        let restored = false;
        if (initialLocator && initialLocator.startsWith('epubcfi(')) {
          try {
            await view.init({ lastLocation: initialLocator });
            restored = true;
          } catch {
            restored = false;
          }
        } else if (initialLocator && initialLocator.startsWith('fraction:')) {
          const frac = Number.parseFloat(initialLocator.slice('fraction:'.length));
          if (Number.isFinite(frac) && frac >= 0 && frac <= 1) {
            try {
              await view.init({ showTextStart: true });
              await view.goToFraction(frac);
              restored = true;
            } catch {
              restored = false;
            }
          }
        }

        if (!restored) {
          await view.init({ showTextStart: true });
          if (initialPercentage && initialPercentage > 0 && initialPercentage <= 100) {
            try {
              await view.goToFraction(Math.min(0.999, initialPercentage / 100));
            } catch {
              // Mantém início seguro
            }
          }
        }

        callbacksRef.current.onTocLoaded(mappedToc);
        setLoading(false);
        recordPerf({ openMs: Math.round(performance.now() - openStart) });
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    };

    void openBook();

    return () => {
      cancelled = true;
      if (inkRevealTimerRef.current !== null) {
        window.clearTimeout(inkRevealTimerRef.current);
        inkRevealTimerRef.current = null;
      }
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      if (turnPulseTimerRef.current !== null) {
        window.clearTimeout(turnPulseTimerRef.current);
        turnPulseTimerRef.current = null;
      }
      view.removeEventListener('relocate', handleRelocate);
      view.removeEventListener('load', handleLoad);
      view.removeEventListener('draw-annotation', handleDrawAnnotation);
      view.removeEventListener('create-overlay', handleCreateOverlay);
      view.removeEventListener('show-annotation', handleShowAnnotation);
      view.removeEventListener('external-link', handleExternalLink);
      view.removeEventListener('link', handleInternalLink);
      try {
        (view as View & { close?: () => void }).close?.();
      } catch {
        // Ignora erro ao fechar view já desmontada
      }
      try {
        loadedBook?.destroy?.();
      } catch {
        // Ignora erro no destroy
      }
      txtBookRef.current?.destroy();
      txtBookRef.current = null;
      viewRef.current = null;
      activeDocRef.current = null;
      host.innerHTML = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.format]);

  // Sincroniza grifos criados/removidos com o Overlayer do foliate-js
  useEffect(() => {
    const view = viewRef.current;
    if (!view || loading) return;

    const currentCfis = new Set(
      annotations
        .filter((a) => (a.kind === 'highlight' || a.kind === 'note') && a.locatorType === 'cfi')
        .map((a) => `${a.locatorValue}::${a.color}`),
    );

    for (const prevKey of appliedHighlightsRef.current) {
      if (!currentCfis.has(prevKey)) {
        const cfi = prevKey.split('::')[0]!;
        void view.deleteAnnotation({ value: cfi });
        appliedHighlightsRef.current.delete(prevKey);
      }
    }

    for (const ann of annotations) {
      if ((ann.kind === 'highlight' || ann.kind === 'note') && ann.locatorType === 'cfi') {
        const key = `${ann.locatorValue}::${ann.color}`;
        if (!appliedHighlightsRef.current.has(key)) {
          appliedHighlightsRef.current.add(key);
          void view.addAnnotation({ value: ann.locatorValue, color: ann.color });
        }
      }
    }
  }, [annotations, loading]);

  // Atualiza estilos, tema, fluxo, colunas duplas e animação em tempo real sem reabrir o arquivo,
  // preservando a posição de leitura quando `fontSizePx` muda.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !view.renderer) return;
    const fontChanged = prevFontSizeRef.current !== prefs.fontSizePx;
    prevFontSizeRef.current = prefs.fontSizePx;
    const savedLocator = fontChanged ? lastLocRef.current?.locatorValue : null;
    const savedFrac = fontChanged ? lastLocRef.current?.fallbackFraction : null;

    view.renderer.setAttribute('flow', flowMode === 'scrolled' ? 'scrolled' : 'paginated');
    view.renderer.setAttribute('max-column-count', doublePage ? '2' : '1');
    if (prefs.pageTurnAnimation && !systemReduced) {
      view.renderer.setAttribute('animated', '');
    } else {
      view.renderer.removeAttribute('animated');
    }
    view.renderer.setStyles?.(buildReflowCss(palette, prefs, undefined, doublePage));

    if (fontChanged && savedLocator) {
      window.requestAnimationFrame(() => {
        if (viewRef.current !== view) return;
        if (savedLocator.startsWith('epubcfi(')) {
          void view.goTo(savedLocator);
        } else if (typeof savedFrac === 'number' && Number.isFinite(savedFrac)) {
          void view.goToFraction(Math.max(0, Math.min(1, savedFrac)));
        }
      });
    }
  }, [palette, prefs, flowMode, doublePage, systemReduced]);

  // Captura Ctrl+rolagem fora do iframe (margens/shadow DOM do foliate-view).
  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;
    const onOuterWheel = (wEv: WheelEvent) => {
      if (!(wEv.ctrlKey || wEv.metaKey)) return;
      wEv.preventDefault();
      wEv.stopPropagation();
      const { steps, remainder } = accumulateWheelFontDelta(wheelAccumRef.current, wEv.deltaY, 40);
      wheelAccumRef.current = remainder;
      if (steps !== 0) {
        if (callbacksRef.current.onFontSizeChange) {
          const next = Math.max(12, Math.min(36, callbacksRef.current.fontSizePx + steps));
          if (next !== callbacksRef.current.fontSizePx) {
            callbacksRef.current.onFontSizeChange(next);
          }
        } else {
          const dir: 1 | -1 = steps > 0 ? 1 : -1;
          for (let i = 0; i < Math.abs(steps); i += 1) {
            callbacksRef.current.onWheelZoom?.(dir);
          }
        }
      }
    };
    outer.addEventListener('wheel', onOuterWheel, { passive: false });
    return () => outer.removeEventListener('wheel', onOuterWheel);
  }, []);

  // Re-alinha colunas/zonas de toque e âncoras após rotação de tela no Android.
  useEffect(() => {
    const onOrientation = () => {
      window.setTimeout(() => {
        const view = viewRef.current;
        if (view?.renderer) {
          view.renderer.setStyles?.(buildReflowCss(palette, prefs, undefined, doublePage));
        }
        if (view && activeDocRef.current) {
          sameSectionBoundsRef.current = measureSameSectionAnchors(
            view,
            activeDocRef.current.doc,
            activeDocRef.current.index,
            flatTocRef.current,
            tocSpanMapRef.current,
          );
        }
      }, 150);
    };
    window.addEventListener('orientationchange', onOrientation);
    return () => window.removeEventListener('orientationchange', onOrientation);
  }, [palette, prefs, doublePage]);

  // Captura toques/cliques nas margens externas fora do iframe (Item 14).
  const handleHostClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a[href]')) return;
    const now = performance.now();
    if (now - lastTouchHandledAtRef.current < 480) return;
    if (now - lastSelectionAtRef.current < 320) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    handleTapRatio(ratio);
  };

  const isLightThemeBg = computeContrastRatio(palette.bg, '#000000') >= 5;

  return (
    <div
      ref={outerRef}
      className="relative h-full w-full overflow-hidden"
      style={{ backgroundColor: palette.bg }}
      onClick={handleHostClick}
    >
      <div
        ref={hostRef}
        className={`h-full w-full ${
          turnPulse
            ? turnPulse.dir === 'next'
              ? 'leitor-reflow-turn-next'
              : 'leitor-reflow-turn-prev'
            : ''
        }`}
        key={undefined}
      />

      {/* Sombra direcional leve sincronizada com a virada em MOBI/AZW3/EPUB (Item 12) */}
      {turnPulse && (
        <div
          key={turnPulse.seq}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-10 ${
            turnPulse.dir === 'next' ? 'leitor-reflow-shadow-next' : 'leitor-reflow-shadow-prev'
          }`}
        />
      )}

      {tempOverlayColor && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            backgroundColor: tempOverlayColor,
            mixBlendMode: isOledTheme ? 'multiply' : 'normal',
          }}
        />
      )}
      {inkVisible && (
        <PageInkOverlay
          key={currentLocatorKey}
          locatorKey={currentLocatorKey}
          isLightBackground={isLightThemeBg}
          isReflowable
          fontSizePx={prefs.fontSizePx}
        />
      )}
      {loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-bg/90 text-sm text-text-muted">
          Abrindo {book.format.toUpperCase()}...
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
          <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
          <p className="max-w-md text-sm text-danger">{error}</p>
        </div>
      )}
    </div>
  );
});
