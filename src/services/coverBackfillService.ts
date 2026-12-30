import { buildComicPageUrl, buildRawBookUrl } from './bookProtocol';
import { tauriApi } from './tauriApi';
import type { BookItem } from '@/types/domain';

const TARGET_COVER_HEIGHT_PX = 720;
const CONCURRENCY = 2;
const NOTIFY_DEBOUNCE_MS = 350;

const attemptedBookIds = new Set<string>();
let activeRunPromise: Promise<void> | null = null;
let rerunRequested = false;

export function computeCoverRenderScale(
  viewportWidth: number,
  viewportHeight: number,
  targetHeight = TARGET_COVER_HEIGHT_PX,
): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 1;
  const maxWidth = targetHeight * 1.4;
  const scaleByHeight = targetHeight / viewportHeight;
  const scaleByWidth =
    Number.isFinite(viewportWidth) && viewportWidth > 0 ? maxWidth / viewportWidth : scaleByHeight;
  return Math.max(0.2, Math.min(3, Math.min(scaleByHeight, scaleByWidth)));
}

export function selectPdfCoverCandidates(
  books: BookItem[],
  attempted: ReadonlySet<string>,
): BookItem[] {
  return books.filter(
    (b) =>
      (b.format === 'pdf' || b.format === 'imgdir' || b.format === 'image') &&
      b.fileStatus === 'available' &&
      !b.coverHash &&
      !attempted.has(b.id),
  );
}

async function renderImageBookCoverBytes(book: BookItem): Promise<number[] | null> {
  if (typeof document === 'undefined') return null;
  const imgUrl = buildComicPageUrl(book.id, 0);
  return new Promise<number[] | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const scale = computeCoverRenderScale(img.naturalWidth, img.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(
          (blob) => {
            if (!blob) {
              resolve(null);
              return;
            }
            void blob.arrayBuffer().then((buf) => resolve(Array.from(new Uint8Array(buf))));
          },
          'image/jpeg',
          0.86,
        );
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imgUrl;
  });
}

export function isCoverBackfillRunning(): boolean {
  return activeRunPromise !== null;
}

export function resetCoverBackfillAttempts(): void {
  attemptedBookIds.clear();
}

async function renderPdfCoverBytes(book: BookItem): Promise<number[] | null> {
  if (typeof document === 'undefined') return null;

  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  class CoverRangeTransport extends pdfjsLib.PDFDataRangeTransport {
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

  const rawUrl = buildRawBookUrl(book.id);
  const loadingTask =
    book.fileSize > 0
      ? pdfjsLib.getDocument({
          range: new CoverRangeTransport(book.fileSize, rawUrl),
          disableAutoFetch: true,
          disableStream: true,
        })
      : pdfjsLib.getDocument({ url: rawUrl, disableAutoFetch: true });

  try {
    const doc = await loadingTask.promise;
    const page = await doc.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const scale = computeCoverRenderScale(baseVp.width, baseVp.height);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    page.cleanup();

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.86);
    });
    if (!blob) return null;

    const bytes = new Uint8Array(await blob.arrayBuffer());
    return Array.from(bytes);
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

export interface CoverBackfillOptions {
  onBatchSaved: () => void;
  forceReset?: boolean;
}

/**
 * Gera capas de PDFs em segundo plano (página 1 via HTTP 206 Range + canvas offscreen)
 * e persiste no cache WebP do Rust via `save_book_cover`.
 */
export function startCoverBackfill({
  onBatchSaved,
  forceReset = false,
}: CoverBackfillOptions): void {
  if (forceReset) {
    attemptedBookIds.clear();
  }

  if (activeRunPromise) {
    rerunRequested = true;
    return;
  }

  let debounceTimer: number | null = null;
  const scheduleNotify = () => {
    if (debounceTimer !== null) return;
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      onBatchSaved();
    }, NOTIFY_DEBOUNCE_MS);
  };

  const runLoop = async () => {
    do {
      rerunRequested = false;
      let candidates: BookItem[] = [];
      try {
        const missing = await tauriApi.listBooksMissingCovers(200);
        candidates = selectPdfCoverCandidates(missing, attemptedBookIds);
      } catch {
        return;
      }

      if (candidates.length === 0) {
        return;
      }

      let cursor = 0;
      const worker = async () => {
        while (cursor < candidates.length) {
          const book = candidates[cursor++];
          if (!book) break;
          attemptedBookIds.add(book.id);
          try {
            const bytes =
              book.format === 'pdf'
                ? await renderPdfCoverBytes(book)
                : await renderImageBookCoverBytes(book);
            if (bytes && bytes.length > 0) {
              await tauriApi.saveBookCover(book.id, bytes);
              scheduleNotify();
            }
          } catch (err) {
            console.warn(`[coverBackfill] Falha ao gerar capa para "${book.title}":`, err);
          }
          // Cede controle à thread principal entre capas
          await new Promise<void>((resolve) => window.setTimeout(resolve, 40));
        }
      };

      const workers = Array.from({ length: Math.min(CONCURRENCY, candidates.length) }, () =>
        worker(),
      );
      await Promise.all(workers);

      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
        onBatchSaved();
      }
    } while (rerunRequested);
  };

  activeRunPromise = runLoop().finally(() => {
    activeRunPromise = null;
  });
}
