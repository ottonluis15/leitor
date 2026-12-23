import { useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { AlertCircle, ChevronLeft, ChevronRight, Image as ImageIcon } from 'lucide-react';
import { buildComicPageUrl } from '@/services/bookProtocol';
import { isTauriRuntime, tauriApi } from '@/services/tauriApi';
import type { BookSourceRecord, ComicMetadata } from '@/types/domain';

export function ComicStreamPoc() {
  const [book, setBook] = useState<BookSourceRecord | null>(null);
  const [meta, setMeta] = useState<ComicMetadata | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const [rtl, setRtl] = useState(false);
  const [doublePage, setDoublePage] = useState(false);
  const [fitMode, setFitMode] = useState<'height' | 'width'>('height');
  const [zoom, setZoom] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tauri = isTauriRuntime();

  const handleOpenComic = async () => {
    if (!tauri) return;
    setError(null);
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'HQs e Mangás', extensions: ['cbz', 'cbr', 'cb7'] }],
      });
      if (typeof selected !== 'string') return;
      setBusy(true);
      const res = await tauriApi.registerFile(selected);
      setBook(res.book);
      setMeta(res.comicMetadata);
      setPageIdx(0);
      setRtl(res.book.mediaType === 'manga');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const step = doublePage ? 2 : 1;
  const maxPage = Math.max(0, (meta?.pageCount ?? 1) - 1);

  const visibleIndices = (() => {
    if (!meta || meta.pageCount === 0) return [];
    if (!doublePage || pageIdx >= maxPage) return [pageIdx];
    const pair = [pageIdx, pageIdx + 1];
    return rtl ? [pair[1]!, pair[0]!] : pair;
  })();

  const move = (logicalDelta: number) => {
    const next = Math.max(0, Math.min(maxPage, pageIdx + logicalDelta * step));
    setPageIdx(next);
  };

  return (
    <div className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="inline-flex items-center gap-2 text-base font-semibold">
            <ImageIcon className="h-4 w-4 text-accent-text" aria-hidden="true" />
            HQs e Mangás (CBZ / CBR / CB7) via streaming + cache LRU
          </h3>
          <p className="max-w-xl text-xs text-text-muted">
            CBZ usa <code className="rounded bg-bg-subtle px-1">zip</code> (MIT), CB7 usa{' '}
            <code className="rounded bg-bg-subtle px-1">sevenz-rust2</code> (Apache-2.0) e CBR usa{' '}
            <code className="rounded bg-bg-subtle px-1">rars</code> (Apache-2.0, puro Rust).
          </p>
        </div>
        <button
          type="button"
          onClick={handleOpenComic}
          disabled={!tauri || busy}
          className="touch-target rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
        >
          {busy ? 'Lendo arquivo...' : 'Abrir CBZ / CBR / CB7'}
        </button>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-[var(--radius-sm)] border border-danger bg-bg p-3 text-sm text-danger">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {book && meta && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 rounded-[var(--radius-sm)] border border-border bg-bg px-4 py-2 text-xs">
            <span className="font-semibold">
              {book.title} ({meta.format.toUpperCase()} · {meta.pageCount} págs ·{' '}
              {book.mediaType === 'manga' ? 'Mangá' : 'HQ'})
            </span>
            <label className="touch-target flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={rtl}
                onChange={(e) => setRtl(e.target.checked)}
                className="accent-[var(--accent-solid)]"
              />
              Direita → Esquerda
            </label>
            <label className="touch-target flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={doublePage}
                onChange={(e) => setDoublePage(e.target.checked)}
                className="accent-[var(--accent-solid)]"
              />
              Página dupla
            </label>
            <button
              type="button"
              onClick={() => setFitMode((f) => (f === 'height' ? 'width' : 'height'))}
              className="touch-target rounded-[var(--radius-sm)] border border-border px-2.5 py-1 hover:bg-bg-subtle"
            >
              Ajuste: {fitMode === 'height' ? 'Altura' : 'Largura'}
            </button>
            <label className="flex items-center gap-1.5">
              Zoom {Math.round(zoom * 100)}%
              <input
                type="range"
                min={0.5}
                max={2.5}
                step={0.1}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="accent-[var(--accent-solid)]"
              />
            </label>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => move(rtl ? 1 : -1)}
                aria-label="Página à esquerda"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border hover:bg-bg-subtle"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span>
                {pageIdx + 1} / {meta.pageCount}
              </span>
              <button
                type="button"
                onClick={() => move(rtl ? -1 : 1)}
                aria-label="Página à direita"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border hover:bg-bg-subtle"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex max-h-[540px] justify-center gap-2 overflow-auto rounded-[var(--radius-md)] border border-border bg-bg p-4">
            {visibleIndices.map((idx) => (
              <img
                key={`${book.id}-${idx}`}
                src={buildComicPageUrl(book.id, idx)}
                alt={`Página ${idx + 1} de ${meta.pageCount}`}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top center',
                }}
                className={
                  fitMode === 'height'
                    ? 'max-h-[480px] w-auto object-contain'
                    : 'w-full max-w-2xl object-contain'
                }
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
