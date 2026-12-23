import { useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AlertCircle, ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import { buildRawBookUrl } from '@/services/bookProtocol';
import { isTauriRuntime, tauriApi } from '@/services/tauriApi';
import type { BookSourceRecord } from '@/types/domain';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface RangeStats {
  requests: number;
  bytesTransferred: number;
}

class BookRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private url: string;
  private onStats: (deltaBytes: number) => void;

  constructor(
    length: number,
    url: string,
    onStats: (deltaBytes: number) => void,
  ) {
    super(length, new Uint8Array(0));
    this.url = url;
    this.onStats = onStats;
  }

  requestDataRange(begin: number, end: number): void {
    const inclusiveEnd = Math.max(begin, end - 1);
    void fetch(this.url, {
      headers: { Range: `bytes=${begin}-${inclusiveEnd}` },
    })
      .then(async (res) => {
        if (!res.ok && res.status !== 206) {
          throw new Error(`HTTP ${res.status} ao requisitar faixa ${begin}-${inclusiveEnd}`);
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        this.onStats(buf.byteLength);
        this.onDataRange(begin, buf);
      })
      .catch((err) => {
        console.error('[PdfStreamPoc] Falha no Range request:', err);
      });
  }
}

function formatKb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PdfStreamPoc() {
  const [book, setBook] = useState<BookSourceRecord | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [stats, setStats] = useState<RangeStats>({ requests: 0, bytesTransferred: 0 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<pdfjsLib.PDFDocumentLoadingTask | null>(null);
  const tauri = isTauriRuntime();

  useEffect(() => {
    return () => {
      void loadingTaskRef.current?.destroy();
    };
  }, []);

  const renderPage = async (doc: pdfjsLib.PDFDocumentProxy, targetPage: number) => {
    const page = await doc.getPage(targetPage);
    const viewport = page.getViewport({ scale: 1.2 });
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    await page.render({ canvas, canvasContext: context, viewport }).promise;
  };

  const handleOpenPdf = async () => {
    if (!tauri) return;
    setError(null);
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Documentos PDF', extensions: ['pdf'] }],
      });
      if (typeof selected !== 'string') return;

      setBusy(true);
      setStats({ requests: 0, bytesTransferred: 0 });
      await loadingTaskRef.current?.destroy();
      pdfDocRef.current = null;

      const registered = await tauriApi.registerFile(selected);
      const url = buildRawBookUrl(registered.book.id);

      // Descobre tamanho total via HEAD sem baixar o PDF inteiro
      const head = await fetch(url, { method: 'HEAD' });
      const totalLen = Number(head.headers.get('content-length') ?? registered.book.fileSize);

      const transport = new BookRangeTransport(totalLen, url, (deltaBytes) => {
        setStats((prev) => ({
          requests: prev.requests + 1,
          bytesTransferred: prev.bytesTransferred + deltaBytes,
        }));
      });

      const task = pdfjsLib.getDocument({
        range: transport,
        rangeChunkSize: 65536,
        disableAutoFetch: true,
        disableStream: true,
      });
      loadingTaskRef.current = task;

      const doc = await task.promise;
      pdfDocRef.current = doc;
      setBook(registered.book);
      setNumPages(doc.numPages);
      setPageNum(1);
      await renderPage(doc, 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePageDelta = async (delta: number) => {
    const doc = pdfDocRef.current;
    if (!doc) return;
    const next = pageNum + delta;
    if (next < 1 || next > numPages) return;
    setPageNum(next);
    await renderPage(doc, next);
  };

  return (
    <div className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="inline-flex items-center gap-2 text-base font-semibold">
            <FileText className="h-4 w-4 text-accent-text" aria-hidden="true" />
            PDF grande via HTTP 206 Range (PDFDataRangeTransport)
          </h3>
          <p className="max-w-xl text-xs text-text-muted">
            Carrega blocos de 64 KB sob demanda sem enviar o PDF inteiro para a RAM do WebView.
          </p>
        </div>
        <button
          type="button"
          onClick={handleOpenPdf}
          disabled={!tauri || busy}
          className="touch-target rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Abrindo...' : 'Abrir PDF'}
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-danger bg-bg p-3 text-sm text-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {book && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-border bg-bg px-4 py-2 text-xs">
            <span>
              <strong>{book.title}</strong> · Tamanho real: {formatKb(book.fileSize)}
            </span>
            <span>
              Requisições 206: <strong>{stats.requests}</strong> · Transferido:{' '}
              <strong>{formatKb(stats.bytesTransferred)}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePageDelta(-1)}
                disabled={pageNum <= 1}
                aria-label="Página anterior do PDF"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border hover:bg-bg-subtle disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span>
                {pageNum} / {numPages}
              </span>
              <button
                type="button"
                onClick={() => void handlePageDelta(1)}
                disabled={pageNum >= numPages}
                aria-label="Próxima página do PDF"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border hover:bg-bg-subtle disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="flex max-h-[520px] justify-center overflow-auto rounded-[var(--radius-md)] border border-border bg-bg p-4">
            <canvas ref={canvasRef} className="max-w-full shadow-sm" />
          </div>
        </div>
      )}
    </div>
  );
}
