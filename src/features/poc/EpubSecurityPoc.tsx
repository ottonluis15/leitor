import { useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileCode2,
  ShieldCheck,
} from 'lucide-react';
import { EPUB, type EpubTocItem } from '@foliate/epub.js';
import { buildEpubEntryUrl } from '@/services/bookProtocol';
import { isTauriRuntime, tauriApi } from '@/services/tauriApi';
import type { BookSourceRecord } from '@/types/domain';

interface LoadedChapter {
  index: number;
  title: string;
  sanitizedHtml: string;
  sanitizedHeader: string | null;
  cspHeader: string | null;
}

const DEFAULT_XSS_SAMPLE = `<div onload="alert(1)">
  <h2>Trecho de teste</h2>
  <p onclick="steal()">Parágrafo seguro preservado com <strong>formatação</strong>.</p>
  <script>window.__xss = true; fetch('https://evil.invalid');</script>
  <img src="https://tracker.invalid/pixel.gif" onerror="alert(2)" alt="bloqueado" />
  <a href="javascript:alert(3)">Link perigoso</a>
  <iframe src="https://evil.invalid"></iframe>
  <svg><script>alert(4)</script><circle r="10" onload="alert(5)"/></svg>
</div>`;

export function EpubSecurityPoc() {
  const [book, setBook] = useState<BookSourceRecord | null>(null);
  const [toc, setToc] = useState<EpubTocItem[]>([]);
  const [chapterCount, setChapterCount] = useState(0);
  const [currentChapter, setCurrentChapter] = useState<LoadedChapter | null>(null);
  const [rawSample, setRawSample] = useState(DEFAULT_XSS_SAMPLE);
  const [sanitizedSample, setSanitizedSample] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const epubRef = useRef<EPUB | null>(null);
  const tauri = isTauriRuntime();

  const openBookViaProtocol = async (source: BookSourceRecord) => {
    setBusy(true);
    setError(null);
    try {
      epubRef.current?.destroy();

      // Loader customizado que busca cada entrada do EPUB pelo protocolo assíncrono book://
      // sanitizada no Rust (archive_guard + lol_html + CSP rígida) antes de chegar ao JS.
      const loader = {
        loadText: async (entryName: string): Promise<string | null> => {
          const url = buildEpubEntryUrl(source.id, entryName);
          const res = await fetch(url);
          if (!res.ok) return null;
          return res.text();
        },
        loadBlob: async (entryName: string, type?: string): Promise<Blob | null> => {
          const url = buildEpubEntryUrl(source.id, entryName);
          const res = await fetch(url);
          if (!res.ok) return null;
          const buf = await res.arrayBuffer();
          return new Blob([buf], { type: type ?? res.headers.get('content-type') ?? undefined });
        },
        getSize: () => 0,
      };

      const epub = await new EPUB(loader).init();
      epubRef.current = epub;
      setBook(source);
      setToc(epub.toc ?? []);
      setChapterCount(epub.sections.length);

      if (epub.sections.length > 0) {
        await loadChapterByIndex(source.id, epub, 0);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const loadChapterByIndex = async (bookId: string, epub: EPUB, index: number) => {
    const section = epub.sections[index];
    if (!section) return;

    const entryHref = section.id;
    const url = buildEpubEntryUrl(bookId, entryHref);
    const res = await fetch(url);
    const html = await res.text();
    const tocEntry = epub.toc?.[index];

    setCurrentChapter({
      index,
      title: tocEntry?.label ?? `Seção ${index + 1}`,
      sanitizedHtml: html,
      sanitizedHeader: res.headers.get('x-leitor-sanitized'),
      cspHeader: res.headers.get('content-security-policy'),
    });
  };

  const handleGenerateAndOpen = async () => {
    if (!tauri) return;
    setError(null);
    setBusy(true);
    try {
      const sampleBook = await tauriApi.createSecurityTestEpub();
      await openBookViaProtocol(sampleBook);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const handleOpenExternalEpub = async () => {
    if (!tauri) return;
    setError(null);
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Livros EPUB', extensions: ['epub'] }],
      });
      if (typeof selected !== 'string') return;
      const result = await tauriApi.registerFile(selected);
      await openBookViaProtocol(result.book);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleNavigate = async (delta: number) => {
    if (!book || !epubRef.current || !currentChapter) return;
    const nextIdx = currentChapter.index + delta;
    if (nextIdx < 0 || nextIdx >= chapterCount) return;
    await loadChapterByIndex(book.id, epubRef.current, nextIdx);
  };

  const handleTestSanitizer = async () => {
    if (!tauri) return;
    setError(null);
    try {
      const clean = await tauriApi.sanitizePreview(rawSample);
      setSanitizedSample(clean);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 className="inline-flex items-center gap-2 text-lg font-semibold">
              <ShieldCheck className="h-5 w-5 text-success" aria-hidden="true" />
              PoC 2 — foliate-js + protocolo book:// + sanitização Rust
            </h2>
            <p className="max-w-2xl text-sm text-text-muted">
              O parser <code className="rounded bg-bg-subtle px-1 py-0.5">foliate-js</code> (MIT) carrega
              entradas do EPUB via <code className="rounded bg-bg-subtle px-1 py-0.5">book://</code>. Cada
              capítulo XHTML/SVG/CSS é sanitizado no Rust com{' '}
              <code className="rounded bg-bg-subtle px-1 py-0.5">lol_html</code> e devolvido com{' '}
              <code className="rounded bg-bg-subtle px-1 py-0.5">script-src &apos;none&apos;</code> e{' '}
              <code className="rounded bg-bg-subtle px-1 py-0.5">connect-src &apos;none&apos;</code>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleGenerateAndOpen}
              disabled={!tauri || busy}
              className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Gerar e abrir EPUB XSS
            </button>
            <button
              type="button"
              onClick={handleOpenExternalEpub}
              disabled={!tauri || busy}
              className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-sm font-medium hover:bg-bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              <BookOpen className="h-4 w-4" aria-hidden="true" />
              Abrir meu EPUB
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-[var(--radius-sm)] border border-danger bg-bg p-4 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {book && currentChapter && (
        <section className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <aside className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-muted">Sumário ({toc.length})</p>
            <ul className="mt-3 space-y-1">
              {toc.map((item, idx) => (
                <li key={item.href}>
                  <button
                    type="button"
                    onClick={() => {
                      if (epubRef.current) {
                        void loadChapterByIndex(book.id, epubRef.current, idx);
                      }
                    }}
                    className={`touch-target w-full rounded-[var(--radius-sm)] px-3 py-2 text-left text-sm transition-colors ${
                      currentChapter.index === idx
                        ? 'bg-bg-subtle font-medium text-accent-text'
                        : 'hover:bg-bg-subtle'
                    }`}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-4 space-y-1 border-t border-border pt-3 text-xs text-text-muted">
              <p>
                Sanitizado no Rust:{' '}
                <strong className="text-success">
                  {currentChapter.sanitizedHeader === '1' ? 'SIM' : 'N/A'}
                </strong>
              </p>
              <p className="break-all">CSP: {currentChapter.cspHeader ?? 'ativa via servidor'}</p>
            </div>
          </aside>

          <div className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">{book.title}</h3>
                <p className="text-xs text-text-muted">
                  {currentChapter.title} · Seção {currentChapter.index + 1} de {chapterCount}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleNavigate(-1)}
                  disabled={currentChapter.index === 0}
                  aria-label="Capítulo anterior"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg hover:bg-bg-subtle disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleNavigate(1)}
                  disabled={currentChapter.index >= chapterCount - 1}
                  aria-label="Próximo capítulo"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg hover:bg-bg-subtle disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Iframe isolado SEM allow-scripts, recebendo apenas XHTML já sanitizado no Rust */}
            <iframe
              title={`Conteúdo sanitizado — ${currentChapter.title}`}
              sandbox=""
              srcDoc={currentChapter.sanitizedHtml}
              className="h-96 w-full rounded-[var(--radius-md)] border border-border bg-white"
            />
          </div>
        </section>
      )}

      <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="inline-flex items-center gap-2 text-base font-semibold">
            <FileCode2 className="h-4 w-4 text-accent-text" aria-hidden="true" />
            Inspetor direto do sanitizador Rust (lol_html)
          </h3>
          <button
            type="button"
            onClick={handleTestSanitizer}
            disabled={!tauri}
            className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
          >
            Sanitizar HTML
          </button>
        </div>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="raw-html-input" className="text-xs font-medium text-text-muted">
              Entrada não confiável
            </label>
            <textarea
              id="raw-html-input"
              value={rawSample}
              onChange={(e) => setRawSample(e.target.value)}
              rows={9}
              className="mt-1 w-full rounded-[var(--radius-sm)] border border-border bg-bg p-3 font-mono text-xs text-text"
            />
          </div>
          <div>
            <label htmlFor="clean-html-output" className="text-xs font-medium text-text-muted">
              Saída sanitizada pelo Rust
            </label>
            <textarea
              id="clean-html-output"
              readOnly
              value={sanitizedSample || 'Clique em "Sanitizar HTML" (no app Tauri) para ver a saída real.'}
              rows={9}
              className="mt-1 w-full rounded-[var(--radius-sm)] border border-border bg-bg p-3 font-mono text-xs text-text"
            />
          </div>
        </div>
      </section>
    </div>
  );
}
