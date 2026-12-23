import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AlertCircle } from 'lucide-react';
import { buildRawBookUrl } from '@/services/bookProtocol';
import { PageTurnAnimator } from '@/features/poc/PageTurnAnimator';
import type { TextSelectionInfo } from '@/components/annotations/HighlightPopover';
import type { BookItem, ComicFitMode, ReaderFlowMode } from '@/types/domain';
import type { ReaderHandle, ReaderLocation, ReaderSearchHit, TocItem } from '../readerTypes';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

class BookRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private url: string;
  constructor(length: number, url: string) {
    super(length, new Uint8Array(0));
    this.url = url;
  }
  requestDataRange(begin: number, end: number): void {
    const inclusiveEnd = Math.max(begin, end - 1);
    void fetch(this.url, { headers: { Range: `bytes=${begin}-${inclusiveEnd}` } })
      .then(async (res) => {
        if (!res.ok && res.status !== 206) return;
        const buf = new Uint8Array(await res.arrayBuffer());
        this.onDataRange(begin, buf);
      })
      .catch(() => {});
  }
}

interface PdfEngineProps {
  book: BookItem;
  flowMode: ReaderFlowMode;
  pageTurnAnimation: boolean;
  fitMode: ComicFitMode;
  zoom: number;
  initialLocator: string | null;
  disableTapZones?: boolean;
  onLocationChange: (loc: ReaderLocation) => void;
  onTocLoaded: (toc: TocItem[]) => void;
  onThumbnailsLoaded: (thumbs: Array<{ index: number; label: string; src: string }>) => void;
  onTextSelected?: (selection: TextSelectionInfo | null) => void;
  onCenterTap?: () => void;
  onSideTap?: (side: 'left' | 'right') => void;
}

interface PdfTextSpan {
  key: string;
  text: string;
  left: number;
  top: number;
  width: number;
  fontSize: number;
}

async function extractPositionedTextSpans(
  page: pdfjsLib.PDFPageProxy,
  viewport: pdfjsLib.PageViewport,
): Promise<PdfTextSpan[]> {
  const content = await page.getTextContent();
  const spans: PdfTextSpan[] = [];
  content.items.forEach((rawItem, idx) => {
    if (!('str' in rawItem) || !rawItem.str) return;
    const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
    const fontHeight = Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || Math.abs((rawItem.height || 10) * viewport.scale);
    const left = tx[4] ?? 0;
    const top = (tx[5] ?? 0) - fontHeight;
    const width = Math.max(0, (rawItem.width || 0) * viewport.scale);
    spans.push({
      key: `${idx}-${rawItem.str.length}`,
      text: rawItem.str,
      left,
      top,
      width,
      fontSize: Math.max(6, fontHeight),
    });
  });
  return spans;
}

interface PdfPageCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  onVisible?: (pageNumber: number) => void;
}

function PdfPageCanvas({ doc, pageNumber, scale, onVisible }: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(pageNumber <= 2);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const isHit = entries.some((e) => e.isIntersecting);
        if (isHit) {
          setVisible(true);
          onVisible?.(pageNumber);
        }
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [pageNumber, onVisible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    void doc.getPage(pageNumber).then(async (page) => {
      if (!active) return;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    });
    return () => {
      active = false;
    };
  }, [doc, pageNumber, scale, visible]);

  return (
    <div ref={wrapperRef} className="flex min-h-[240px] justify-center py-2">
      <canvas ref={canvasRef} className="max-w-full rounded-[4px] bg-white shadow-sm" />
    </div>
  );
}

export const PdfEngine = forwardRef<ReaderHandle, PdfEngineProps>(function PdfEngine(
  {
    book,
    flowMode,
    pageTurnAnimation,
    fitMode,
    zoom,
    initialLocator,
    disableTapZones = false,
    onLocationChange,
    onTocLoaded,
    onThumbnailsLoaded,
    onTextSelected,
    onCenterTap,
    onSideTap,
  },
  ref,
) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [prevSnapshot, setPrevSnapshot] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState<{ width: number; height: number } | null>(null);
  const [textSpans, setTextSpans] = useState<PdfTextSpan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const singleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const singleTextLayerRef = useRef<HTMLDivElement | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);

  const emitLocation = useCallback(
    (page: number, total: number) => {
      if (total <= 0) return;
      onLocationChange({
        locatorType: 'pdf_page',
        locatorValue: String(page),
        chapterTitle: null,
        currentPage: page,
        totalPages: total,
        percentage: (page / total) * 100,
      });
    },
    [onLocationChange],
  );

  const goToPage = useCallback(
    (target: number) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, target));
      if (flowMode === 'paginated' && singleCanvasRef.current && pageTurnAnimation) {
        try {
          setPrevSnapshot(singleCanvasRef.current.toDataURL('image/jpeg', 0.6));
        } catch {
          setPrevSnapshot(null);
        }
      }
      setDirection(clamped >= currentPage ? 'next' : 'prev');
      setCurrentPage(clamped);
      emitLocation(clamped, numPages);
    },
    [numPages, currentPage, emitLocation, flowMode, pageTurnAnimation],
  );

  useImperativeHandle(ref, () => ({
    prev: () => goToPage(currentPage - 1),
    next: () => goToPage(currentPage + 1),
    goToLocator: (locator: string) => {
      const parsed = Number.parseInt(locator, 10);
      if (Number.isFinite(parsed)) goToPage(parsed);
    },
    goToFraction: (fraction: number) => {
      if (numPages <= 0) return;
      goToPage(Math.max(1, Math.round(fraction * numPages)));
    },
    search: async (query: string): Promise<ReaderSearchHit[]> => {
      if (!pdfDoc) return [];
      const needle = query.toLowerCase();
      const hits: ReaderSearchHit[] = [];
      const limit = Math.min(pdfDoc.numPages, 250);
      for (let i = 1; i <= limit; i += 1) {
        const page = await pdfDoc.getPage(i);
        const content = await page.getTextContent();
        const text = content.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ');
        const idx = text.toLowerCase().indexOf(needle);
        if (idx !== -1) {
          const start = Math.max(0, idx - 32);
          const end = Math.min(text.length, idx + needle.length + 48);
          hits.push({
            id: `pdf-${i}-${idx}`,
            label: `Página ${i}`,
            excerpt: text.slice(start, end),
            locator: String(i),
          });
          if (hits.length >= 60) break;
        }
      }
      return hits;
    },
  }));

  useEffect(() => {
    let cancelled = false;
    const openPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        await loadingTaskRef.current?.destroy();
        const url = buildRawBookUrl(book.id);
        const head = await fetch(url, { method: 'HEAD' });
        const totalLen = Number(head.headers.get('content-length') ?? book.fileSize);
        const transport = new BookRangeTransport(totalLen, url);

        const task = pdfjsLib.getDocument({
          range: transport,
          rangeChunkSize: 65536,
          disableAutoFetch: true,
          disableStream: true,
        });
        loadingTaskRef.current = task;
        const doc = await task.promise;
        if (cancelled) return;

        setPdfDoc(doc);
        setNumPages(doc.numPages);

        const startPage = (() => {
          const parsed = initialLocator ? Number.parseInt(initialLocator, 10) : 1;
          return Number.isFinite(parsed) ? Math.max(1, Math.min(doc.numPages, parsed)) : 1;
        })();
        setCurrentPage(startPage);
        emitLocation(startPage, doc.numPages);
        setLoading(false);

        // Carrega sumário (outline)
        const outline = await doc.getOutline().catch(() => null);
        if (!cancelled && outline) {
          const toc: TocItem[] = [];
          for (const item of outline.slice(0, 80)) {
            let pageIndex = 1;
            try {
              if (item.dest) {
                const dest = typeof item.dest === 'string' ? await doc.getDestination(item.dest) : item.dest;
                if (dest && dest[0]) {
                  pageIndex = (await doc.getPageIndex(dest[0] as never)) + 1;
                }
              }
            } catch {
              pageIndex = 1;
            }
            toc.push({ label: item.title, href: String(pageIndex) });
          }
          onTocLoaded(toc);
        }

        // Gera até 24 miniaturas leves para o painel esquerdo
        const thumbs: Array<{ index: number; label: string; src: string }> = [];
        const thumbCount = Math.min(doc.numPages, 24);
        for (let p = 1; p <= thumbCount; p += 1) {
          if (cancelled) break;
          const page = await doc.getPage(p);
          const vp = page.getViewport({ scale: 0.2 });
          const off = document.createElement('canvas');
          off.width = vp.width;
          off.height = vp.height;
          const ctx = off.getContext('2d');
          if (ctx) {
            await page.render({ canvas: off, canvasContext: ctx, viewport: vp }).promise;
            thumbs.push({ index: p - 1, label: `Pág. ${p}`, src: off.toDataURL('image/jpeg', 0.55) });
          }
        }
        if (!cancelled) onThumbnailsLoaded(thumbs);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    };

    void openPdf();
    return () => {
      cancelled = true;
      void loadingTaskRef.current?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // Renderiza página atual e camada de texto selecionável no modo paginado
  useEffect(() => {
    if (!pdfDoc || flowMode !== 'paginated') return;
    let active = true;
    void pdfDoc.getPage(currentPage).then(async (page) => {
      if (!active) return;
      const baseVp = page.getViewport({ scale: 1 });
      const fitScale =
        fitMode === 'height'
          ? (window.innerHeight - 48) / Math.max(baseVp.height, 1)
          : Math.min(window.innerWidth - 32, 1100) / Math.max(baseVp.width, 1);
      const viewport = page.getViewport({ scale: Math.max(0.4, fitScale * zoom) });
      const canvas = singleCanvasRef.current;
      if (!canvas) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      setPageSize({ width: viewport.width, height: viewport.height });
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      if (!active) return;
      const spans = await extractPositionedTextSpans(page, viewport).catch(() => []);
      if (active) setTextSpans(spans);
    });
    return () => {
      active = false;
    };
  }, [pdfDoc, currentPage, flowMode, fitMode, zoom]);

  const emitPdfSelection = useCallback(() => {
    if (!onTextSelected || disableTapZones) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const container = singleTextLayerRef.current;
    if (!container || !container.contains(sel.anchorNode)) return;
    const quoteExact = sel.toString().trim();
    if (!quoteExact) return;

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    const fullText = container.textContent ?? '';
    const idx = fullText.indexOf(quoteExact);
    const quotePrefix = idx > 0 ? fullText.slice(Math.max(0, idx - 32), idx) : '';
    const quoteSuffix =
      idx >= 0 ? fullText.slice(idx + quoteExact.length, idx + quoteExact.length + 32) : '';

    onTextSelected({
      locatorType: 'pdf_page',
      locatorValue: String(currentPage),
      quoteExact,
      quotePrefix,
      quoteSuffix,
      chapterTitle: `Página ${currentPage}`,
      pageNumber: currentPage,
      percentage: numPages > 0 ? (currentPage / numPages) * 100 : null,
      x: rect.left + rect.width / 2,
      y: rect.top,
    });
  }, [currentPage, disableTapZones, numPages, onTextSelected]);

  const handleContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disableTapZones) return;
    const sel = window.getSelection()?.toString() ?? '';
    if (sel.trim().length > 0) return;
    onTextSelected?.(null);
    const w = e.currentTarget.clientWidth || window.innerWidth;
    const ratio = e.clientX / Math.max(w, 1);
    if (ratio < 0.25) onSideTap?.('left');
    else if (ratio > 0.75) onSideTap?.('right');
    else onCenterTap?.();
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center bg-bg text-sm text-text-muted">
        Carregando PDF via HTTP 206 Range...
      </div>
    );
  }

  if (error || !pdfDoc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-bg p-6 text-center">
        <AlertCircle className="h-7 w-7 text-danger" aria-hidden="true" />
        <p className="max-w-md text-sm text-danger">{error ?? 'Falha ao abrir PDF.'}</p>
      </div>
    );
  }

  if (flowMode === 'scrolled') {
    const scale = 1.15 * zoom;
    return (
      <div
        className="h-full w-full overflow-y-auto bg-bg-subtle px-3 py-4"
        onClick={handleContainerClick}
      >
        {Array.from({ length: numPages }).map((_, idx) => (
          <PdfPageCanvas
            key={idx}
            doc={pdfDoc}
            pageNumber={idx + 1}
            scale={scale}
            onVisible={(p) => {
              setCurrentPage(p);
              emitLocation(p, numPages);
            }}
          />
        ))}
      </div>
    );
  }

  return (
    <div
      className="flex h-full w-full items-center justify-center overflow-auto bg-bg-subtle p-4"
      onClick={handleContainerClick}
    >
      <PageTurnAnimator
        pageKey={currentPage}
        direction={direction}
        enabled={pageTurnAnimation}
        previousContent={
          prevSnapshot ? (
            <img src={prevSnapshot} alt="" className="h-full w-full object-contain" />
          ) : undefined
        }
      >
        <div className="relative inline-block">
          <canvas ref={singleCanvasRef} className="block max-w-full rounded-[4px] bg-white shadow-md" />
          <div
            ref={singleTextLayerRef}
            onMouseUp={() => window.setTimeout(emitPdfSelection, 20)}
            onTouchEnd={() => window.setTimeout(emitPdfSelection, 60)}
            style={
              pageSize
                ? { width: `${pageSize.width}px`, height: `${pageSize.height}px` }
                : undefined
            }
            className={`absolute inset-0 overflow-hidden select-text ${
              disableTapZones ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            {textSpans.map((span) => (
              <span
                key={span.key}
                style={{
                  position: 'absolute',
                  left: `${span.left}px`,
                  top: `${span.top}px`,
                  fontSize: `${span.fontSize}px`,
                  lineHeight: 1,
                  width: span.width > 0 ? `${span.width}px` : undefined,
                  whiteSpace: 'pre',
                  color: 'transparent',
                  userSelect: 'text',
                  WebkitUserSelect: 'text',
                }}
              >
                {span.text}
              </span>
            ))}
          </div>
        </div>
      </PageTurnAnimator>
    </div>
  );
});
