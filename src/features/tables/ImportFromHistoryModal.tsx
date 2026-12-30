import { useEffect, useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import type { ImportHistoryCandidate } from '@/types/domain';

interface ImportFromHistoryModalProps {
  open: boolean;
  tableId: string | null;
  onImport: (bookIds: string[]) => Promise<void>;
  onClose: () => void;
}

const MEDIA_LABELS: Record<string, string> = {
  manga: 'Mangá',
  comic: 'HQ',
  book: 'Livro',
};

const STATUS_LABELS: Record<string, string> = {
  reading: 'Lendo',
  finished: 'Lido',
};

export function ImportFromHistoryModal({
  open,
  tableId,
  onImport,
  onClose,
}: ImportFromHistoryModalProps) {
  if (!open || !tableId) return null;
  return (
    <ImportFromHistoryDialog
      key={tableId}
      tableId={tableId}
      onImport={onImport}
      onClose={onClose}
    />
  );
}

function ImportFromHistoryDialog({
  tableId,
  onImport,
  onClose,
}: {
  tableId: string;
  onImport: (bookIds: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const [candidates, setCandidates] = useState<ImportHistoryCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'reading' | 'finished'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    tauriApi
      .listHistoryBooksForTable(tableId)
      .then((list) => {
        if (!active) return;
        setCandidates(list);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tableId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return candidates.filter((c) => {
      if (statusFilter !== 'all' && c.readStatus !== statusFilter) return false;
      if (!q) return true;
      return c.title.toLowerCase().includes(q);
    });
  }, [candidates, query, statusFilter]);

  const eligibleFiltered = useMemo(
    () => filtered.filter((c) => !c.alreadyInTable),
    [filtered],
  );

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllEligible = () => {
    const allSelected =
      eligibleFiltered.length > 0 && eligibleFiltered.every((c) => selectedIds.has(c.bookId));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        eligibleFiltered.forEach((c) => next.delete(c.bookId));
      } else {
        eligibleFiltered.forEach((c) => next.add(c.bookId));
      }
      return next;
    });
  };

  const handleConfirm = async () => {
    if (selectedIds.size === 0) return;
    setSubmitting(true);
    try {
      await onImport(Array.from(selectedIds));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-history-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-[var(--radius-lg)] border border-border bg-bg-elevated shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-4">
          <div>
            <h2 id="import-history-title" className="text-base font-semibold text-text">
              Importar do histórico
            </h2>
            <p className="mt-0.5 text-xs text-text-muted">
              Obras já na tabela são ignoradas — suas edições manuais nunca são sobrescritas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-3 border-b border-border px-5 py-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              placeholder="Buscar obra..."
              onChange={(e) => setQuery(e.target.value)}
              className="w-full rounded-[var(--radius-sm)] border border-border bg-bg py-2 pl-9 pr-3 text-sm text-text focus:border-accent focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-[var(--radius-sm)] border border-border bg-bg p-0.5 text-xs">
              {(['all', 'reading', 'finished'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-[6px] px-2.5 py-1.5 font-medium transition-colors duration-150 ${
                    statusFilter === st
                      ? 'bg-accent-solid text-on-accent'
                      : 'text-text-muted hover:text-text'
                  }`}
                >
                  {st === 'all' ? 'Todas' : STATUS_LABELS[st]}
                </button>
              ))}
            </div>
            {eligibleFiltered.length > 0 && (
              <button
                type="button"
                onClick={toggleAllEligible}
                className="text-xs font-medium text-accent-text hover:underline"
              >
                {eligibleFiltered.every((c) => selectedIds.has(c.bookId))
                  ? 'Desmarcar visíveis'
                  : `Selecionar ${eligibleFiltered.length} elegível(is)`}
              </button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
          {error && (
            <p className="py-3 text-sm text-danger" role="alert">
              {error}
            </p>
          )}
          {loading ? (
            <p className="py-10 text-center text-sm text-text-muted">Carregando histórico...</p>
          ) : filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-text-muted">
              Nenhuma obra lida ou em leitura encontrada.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {filtered.map((item) => {
                const checked = selectedIds.has(item.bookId);
                return (
                  <li key={item.bookId}>
                    <label
                      className={`touch-target flex items-center gap-3 py-2.5 text-sm ${
                        item.alreadyInTable ? 'cursor-not-allowed opacity-55' : 'cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={item.alreadyInTable}
                        checked={checked}
                        onChange={() => toggleOne(item.bookId)}
                        className="h-4 w-4 shrink-0 accent-[var(--accent-solid)]"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-text">{item.title}</p>
                        <p className="text-xs text-text-muted tabular-nums">
                          {MEDIA_LABELS[item.mediaType] ?? item.mediaType} ·{' '}
                          {STATUS_LABELS[item.readStatus] ?? item.readStatus} ·{' '}
                          {Math.round(item.progressPct)}%
                        </p>
                      </div>
                      {item.alreadyInTable && (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-text-muted">
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Na tabela
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="touch-target rounded-[var(--radius-sm)] px-4 text-sm text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={selectedIds.size === 0 || submitting}
            onClick={() => void handleConfirm()}
            className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 text-sm font-medium text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? 'Importando...' : `Importar (${selectedIds.size})`}
          </button>
        </div>
      </div>
    </div>
  );
}
