import { useEffect, useState } from 'react';
import { BookA, Download, Loader2, X } from 'lucide-react';
import {
  ALL_DICTIONARY_PAIRS,
  DICTIONARY_PAIR_LABELS,
  formatDictBytes,
} from '@/services/dictionaryLanguage';
import { tauriApi } from '@/services/tauriApi';
import type {
  DictionaryLookupResult,
  DictionaryPairId,
  DictionaryPairInfo,
  DictionaryProgressEvent,
} from '@/types/domain';

interface DictionaryLookupCardProps {
  word: string | null;
  pair: DictionaryPairId;
  bookId: string;
  bookTitle: string;
  onChangePair: (pair: DictionaryPairId) => void;
  onClose: () => void;
}

export function DictionaryLookupCard({
  word,
  pair,
  bookId,
  bookTitle,
  onChangePair,
  onClose,
}: DictionaryLookupCardProps) {
  const [result, setResult] = useState<DictionaryLookupResult | null>(null);
  const [pairsMeta, setPairsMeta] = useState<DictionaryPairInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<DictionaryProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lookupTick, setLookupTick] = useState(0);

  useEffect(() => {
    if (!word) return;
    let active = true;
    tauriApi
      .listDictionaryPairs()
      .then((list) => {
        if (active) setPairsMeta(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [word, downloading]);

  useEffect(() => {
    if (!word) return;
    let active = true;
    tauriApi
      .lookupDictionaryWord({
        word,
        pair,
        bookId,
        bookTitle,
        recordHistory: true,
      })
      .then((res) => {
        if (!active) return;
        setResult(res);
        setError(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [word, pair, bookId, bookTitle, lookupTick]);

  useEffect(() => {
    if (!downloading) return;
    let unlisten: (() => void) | null = null;
    void tauriApi
      .onDictionaryProgress((ev) => {
        if (ev.pair === pair) setProgress(ev);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [downloading, pair]);

  useEffect(() => {
    if (!word) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [word, onClose]);

  if (!word) return null;

  const currentMeta = pairsMeta.find((p) => p.id === pair);

  const handleDownload = async () => {
    setDownloading(true);
    setError(null);
    setProgress({ pair, stage: 'downloading', percent: 5, message: 'Iniciando download...' });
    try {
      await tauriApi.downloadDictionary(pair);
      setLookupTick((t) => t + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-label={`Dicionário: ${word}`}
      className="fixed bottom-[calc(18px+var(--safe-bottom))] left-1/2 z-50 w-[min(440px,calc(100vw-24px))] -translate-x-1/2 rounded-[var(--radius-lg)] border border-border bg-bg p-4 shadow-2xl"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mb-3 flex items-start justify-between gap-2 border-b border-border pb-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <BookA className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <h2 className="truncate text-base font-semibold text-text">{word}</h2>
            {result?.matchedLemma && (
              <span className="rounded-[var(--radius-pill)] bg-bg-subtle px-2 py-0.5 text-[11px] font-medium text-accent-text">
                → {result.matchedLemma}
              </span>
            )}
          </div>
          {result?.viaReverse && result.reversePair && (
            <p className="mt-0.5 text-[11px] text-warning">
              Encontrado via índice reverso ({DICTIONARY_PAIR_LABELS[result.reversePair]})
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <select
            aria-label="Par de idiomas do dicionário"
            value={pair}
            onChange={(e) => onChangePair(e.target.value as DictionaryPairId)}
            className="h-9 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2 text-xs font-medium text-text"
          >
            {ALL_DICTIONARY_PAIRS.map((p) => (
              <option key={p} value={p}>
                {DICTIONARY_PAIR_LABELS[p]}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar dicionário"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="max-h-64 space-y-3 overflow-y-auto pr-1 text-sm">
        {loading && (
          <div className="flex items-center gap-2 py-4 text-xs text-text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Consultando dicionário offline...
          </div>
        )}

        {error && <p className="text-xs text-danger">{error}</p>}

        {!loading && result && result.entries.length > 0 && (
          <div className="space-y-3">
            {result.entries.map((entry, idx) => (
              <div key={`${entry.headword}-${idx}`} className="space-y-1.5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-semibold text-text">{entry.headword}</span>
                  {entry.pos && (
                    <span className="rounded-[4px] bg-bg-subtle px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-accent-text">
                      {entry.pos}
                    </span>
                  )}
                  {entry.ipa && <span className="font-mono text-xs text-text-muted">{entry.ipa}</span>}
                </div>
                <ol className="list-decimal space-y-1 pl-4 text-xs">
                  {entry.senses.map((sense, sIdx) => (
                    <li key={sIdx} className="space-y-0.5">
                      {sense.translations.length > 0 && (
                        <p className="font-medium text-text">{sense.translations.join(' · ')}</p>
                      )}
                      {sense.gloss && <p className="text-text-muted">{sense.gloss}</p>}
                      {sense.examples.map((ex, eIdx) => (
                        <p key={eIdx} className="italic text-text-muted">
                          &ldquo;{ex}&rdquo;
                        </p>
                      ))}
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}

        {!loading && result && result.entries.length === 0 && (
          <div className="space-y-3 py-2 text-xs text-text-muted">
            {!result.pairInstalled ? (
              <>
                <p>
                  O dicionário <strong>{DICTIONARY_PAIR_LABELS[pair]}</strong> ainda não está
                  baixado neste dispositivo
                  {currentMeta ? ` (${formatDictBytes(currentMeta.estimatedSizeBytes)})` : ''}.
                </p>
                {downloading && progress ? (
                  <div className="space-y-1">
                    <p className="text-text">{progress.message}</p>
                    <div className="h-1.5 w-full overflow-hidden rounded-[var(--radius-pill)] bg-bg-subtle">
                      <div
                        className="h-full bg-accent-solid transition-[width] duration-200"
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleDownload()}
                    className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-sm)] bg-accent-solid px-4 text-xs font-medium text-on-accent hover:opacity-90"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Baixar {DICTIONARY_PAIR_LABELS[pair]}
                    {currentMeta ? ` (${formatDictBytes(currentMeta.estimatedSizeBytes)})` : ''}
                  </button>
                )}
              </>
            ) : (
              <p>
                Nenhum verbete encontrado para &ldquo;{word}&rdquo; em{' '}
                <strong>{DICTIONARY_PAIR_LABELS[pair]}</strong>. Você pode tentar outro par acima.
              </p>
            )}
          </div>
        )}
      </div>

      <p className="mt-3 border-t border-border pt-2 text-[10px] text-text-muted">
        Fonte: Wiktionary / DBnary via WikDict · Licença CC BY-SA 4.0 · Escolha lembrada para esta
        obra.
      </p>
    </div>
  );
}
