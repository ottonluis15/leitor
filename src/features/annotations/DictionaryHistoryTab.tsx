import { useCallback, useEffect, useState } from 'react';
import { BookA, ExternalLink, Search, Trash2 } from 'lucide-react';
import { DICTIONARY_PAIR_LABELS } from '@/services/dictionaryLanguage';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import type { BookItem, DictionaryHistoryItem } from '@/types/domain';

interface DictionaryHistoryTabProps {
  books: BookItem[];
}

export function DictionaryHistoryTab({ books }: DictionaryHistoryTabProps) {
  const { isTauri, openBookReader, showToast } = useAppStore();
  const [items, setItems] = useState<DictionaryHistoryItem[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [bookFilter, setBookFilter] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [loading, setLoading] = useState(isTauri);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadHistory = useCallback(async () => {
    if (!isTauri) return;
    setLoading(true);
    setError(null);
    try {
      const list = await tauriApi.listDictionaryHistory({
        search: debouncedSearch || undefined,
        bookId: bookFilter || undefined,
        limit: 500,
      });
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isTauri, debouncedSearch, bookFilter]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listDictionaryHistory({
        search: debouncedSearch || undefined,
        bookId: bookFilter || undefined,
        limit: 500,
      })
      .then((list) => {
        if (!active) return;
        setItems(list);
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
  }, [isTauri, debouncedSearch, bookFilter]);

  const handleDelete = async (item: DictionaryHistoryItem) => {
    try {
      await tauriApi.deleteDictionaryHistoryItem(item.id);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      showToast({ message: `Consulta "${item.word}" removida.` });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleClearAll = async () => {
    try {
      const count = await tauriApi.clearDictionaryHistory();
      setItems([]);
      setConfirmClear(false);
      showToast({ message: `Histórico limpo (${count} consulta(s) removida(s)).` });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const formatDate = (ms: number) =>
    new Date(ms).toLocaleString('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Buscar palavra, lema ou tradução..."
            aria-label="Buscar no histórico do dicionário"
            className="h-11 w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated pl-9 pr-3 text-sm text-text placeholder:text-text-muted focus:border-accent"
          />
        </div>

        <select
          aria-label="Filtrar por obra"
          value={bookFilter}
          onChange={(e) => setBookFilter(e.target.value)}
          className="h-11 max-w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 text-sm text-text"
        >
          <option value="">Todas as obras</option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>

        {items.length > 0 && !confirmClear && (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 text-xs font-medium text-text-muted hover:text-danger"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Limpar histórico
          </button>
        )}

        {confirmClear && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleClearAll()}
              className="touch-target rounded-[var(--radius-md)] bg-danger px-3 text-xs font-medium text-white"
            >
              Confirmar limpeza
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="touch-target rounded-[var(--radius-md)] border border-border px-3 text-xs text-text-muted hover:bg-bg-subtle"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>

      {error && <ErrorState message={error} onRetry={() => void loadHistory()} />}

      {!error && loading && (
        <p className="py-8 text-center text-sm text-text-muted">Carregando histórico...</p>
      )}

      {!error && !loading && items.length === 0 && (
        <EmptyState
          icon={<BookA className="h-8 w-8" aria-hidden="true" />}
          title="Nenhuma consulta registrada"
          description="Ao selecionar uma palavra dentro de um livro e tocar no ícone de dicionário, a consulta aparece aqui e é incluída no backup."
        />
      )}

      {!error && !loading && items.length > 0 && (
        <ul className="divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg-elevated">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-text">{item.word}</span>
                  {item.lemma && (
                    <span className="rounded-[var(--radius-pill)] bg-bg-subtle px-2 py-0.5 text-[11px] font-medium text-accent-text">
                      → {item.lemma}
                    </span>
                  )}
                  <span className="rounded-[4px] border border-border px-1.5 py-0.5 text-[10px] font-medium text-text-muted">
                    {DICTIONARY_PAIR_LABELS[item.pair] ?? item.pair}
                  </span>
                  <span className="text-[11px] text-text-muted">{formatDate(item.lookedUpAt)}</span>
                </div>
                {item.definitionPreview && (
                  <p className="text-xs text-text">{item.definitionPreview}</p>
                )}
                {item.bookTitle && (
                  <p className="text-[11px] text-text-muted">Obra: {item.bookTitle}</p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {item.bookId && (
                  <button
                    type="button"
                    onClick={() => openBookReader(item.bookId!)}
                    aria-label={`Abrir ${item.bookTitle ?? 'obra'}`}
                    title="Abrir obra"
                    className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-text"
                  >
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleDelete(item)}
                  aria-label={`Remover ${item.word}`}
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-danger"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
