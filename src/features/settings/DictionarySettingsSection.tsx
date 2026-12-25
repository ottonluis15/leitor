import { useCallback, useEffect, useState } from 'react';
import { BookA, CheckCircle2, Download, Loader2, Trash2 } from 'lucide-react';
import { formatDictBytes } from '@/services/dictionaryLanguage';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import type { DictionaryPairId, DictionaryPairInfo, DictionaryProgressEvent } from '@/types/domain';

export function DictionarySettingsSection() {
  const { isTauri, showToast } = useAppStore();
  const [pairs, setPairs] = useState<DictionaryPairInfo[]>([]);
  const [busyPair, setBusyPair] = useState<DictionaryPairId | null>(null);
  const [progress, setProgress] = useState<DictionaryProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPairs = useCallback(async () => {
    if (!isTauri) return;
    try {
      const list = await tauriApi.listDictionaryPairs();
      setPairs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listDictionaryPairs()
      .then((list) => {
        if (active) setPairs(list);
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | null = null;
    void tauriApi
      .onDictionaryProgress((ev) => setProgress(ev))
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [isTauri]);

  const handleDownload = async (info: DictionaryPairInfo) => {
    setBusyPair(info.id);
    setError(null);
    setProgress({
      pair: info.id,
      stage: 'downloading',
      percent: 5,
      message: `Iniciando download de ${info.label}...`,
    });
    try {
      const updated = await tauriApi.downloadDictionary(info.id);
      setPairs((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      showToast({
        message: `${updated.label} instalado (${updated.installedEntries.toLocaleString('pt-BR')} verbetes).`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPair(null);
      setProgress(null);
    }
  };

  const handleRemove = async (info: DictionaryPairInfo) => {
    setBusyPair(info.id);
    setError(null);
    try {
      await tauriApi.removeDictionaryPair(info.id);
      await loadPairs();
      showToast({ message: `Dicionário ${info.label} removido.` });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPair(null);
    }
  };

  return (
    <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <BookA className="h-5 w-5 text-accent" aria-hidden="true" />
          <h2 className="text-base font-semibold">Dicionários offline (WikDict)</h2>
        </div>
        <p className="text-sm text-text-muted">
          Baixe apenas os pares que você precisa para consulta 100% offline dentro do livro. Origem:
          Wiktionary / DBnary via WikDict (FreeDict+WikDict) · Licença{' '}
          <strong>CC BY-SA 4.0</strong>.
        </p>
      </div>

      {error && <p className="text-xs text-danger">{error}</p>}

      {!isTauri ? (
        <p className="text-xs text-text-muted">
          Disponível apenas no aplicativo desktop/mobile (Tauri).
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-[var(--radius-md)] border border-border bg-bg">
          {pairs.map((info) => {
            const isBusy = busyPair === info.id;
            const pairProg = progress?.pair === info.id ? progress : null;
            return (
              <li
                key={info.id}
                className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-text">{info.label}</span>
                    <span className="rounded-[4px] bg-bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
                      {info.license}
                    </span>
                    {info.installed && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-success">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Instalado ({info.installedEntries.toLocaleString('pt-BR')} verbetes ·{' '}
                        {formatDictBytes(info.installedSizeBytes)})
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-text-muted">
                    ~{info.estimatedEntries.toLocaleString('pt-BR')} verbetes · download{' '}
                    {formatDictBytes(info.estimatedSizeBytes)} · {info.sourceName}
                  </p>
                  {info.coverageNote && (
                    <p className="text-[11px] text-text-muted">{info.coverageNote}</p>
                  )}
                  {isBusy && pairProg && (
                    <div className="space-y-1 pt-1">
                      <p className="text-[11px] text-text">{pairProg.message}</p>
                      <div className="h-1.5 w-full max-w-sm overflow-hidden rounded-[var(--radius-pill)] bg-bg-subtle">
                        <div
                          className="h-full bg-accent-solid transition-[width] duration-200"
                          style={{ width: `${pairProg.percent}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {info.installed ? (
                    <button
                      type="button"
                      disabled={busyPair !== null}
                      onClick={() => void handleRemove(info)}
                      className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border px-3 text-xs font-medium text-text-muted hover:text-danger disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      )}
                      Remover
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyPair !== null}
                      onClick={() => void handleDownload(info)}
                      className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-accent-solid px-3.5 text-xs font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
                    >
                      {isBusy ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="h-4 w-4" aria-hidden="true" />
                      )}
                      Baixar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
