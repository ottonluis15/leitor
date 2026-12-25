import { useCallback, useEffect, useMemo, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import {
  Download,
  ExternalLink,
  Highlighter,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { HIGHLIGHT_COLORS, getHighlightColor } from '@/styles/highlightColors';
import { DrawingPreview } from '@/components/annotations/DrawingPreview';
import { FilterChip } from '@/components/common/FilterChip';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { DictionaryHistoryTab } from './DictionaryHistoryTab';
import type {
  AnnotationItem,
  AnnotationKind,
  AnnotationQuery,
  BookItem,
} from '@/types/domain';

const KIND_LABELS: Record<AnnotationKind, string> = {
  highlight: 'Grifo',
  note: 'Nota',
  drawing: 'Desenho',
};

export function AnnotationsScreen() {
  const { isTauri, openBookReader, showToast } = useAppStore();

  const [activeTab, setActiveTab] = useState<'annotations' | 'dictionary'>('annotations');
  const [items, setItems] = useState<AnnotationItem[]>([]);
  const [books, setBooks] = useState<BookItem[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [bookFilter, setBookFilter] = useState<string>('');
  const [kindFilter, setKindFilter] = useState<AnnotationKind | 'all'>('all');
  const [colorFilter, setColorFilter] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState('');
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 150);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listBooks({ limit: 1000, sortBy: 'title', sortDir: 'asc' })
      .then((page) => {
        if (active) setBooks(page.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isTauri]);

  const query: AnnotationQuery = useMemo(
    () => ({
      bookId: bookFilter || undefined,
      kind: kindFilter === 'all' ? undefined : kindFilter,
      color: colorFilter || undefined,
      search: debouncedSearch || undefined,
      limit: 500,
    }),
    [bookFilter, colorFilter, debouncedSearch, kindFilter],
  );

  const loadAnnotations = useCallback(async () => {
    if (!isTauri) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await tauriApi.listAnnotations(query);
      setItems(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isTauri, query]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listAnnotations(query)
      .then((result) => {
        if (!active) return;
        setItems(result);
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
  }, [isTauri, query]);

  const handleSaveNote = async (ann: AnnotationItem) => {
    try {
      const updated = await tauriApi.updateAnnotation({
        id: ann.id,
        noteText: editingNote.trim() || null,
      });
      setItems((prev) => prev.map((it) => (it.id === ann.id ? updated : it)));
      setEditingId(null);
      setEditingNote('');
      showToast({ message: 'Nota atualizada.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleDelete = async (ann: AnnotationItem) => {
    await tauriApi.softDeleteAnnotation(ann.id);
    setItems((prev) => prev.filter((it) => it.id !== ann.id));
    showToast({
      message: 'Anotação removida.',
      undoLabel: 'Desfazer',
      onUndo: () => {
        void tauriApi.restoreAnnotation(ann.id).then(() => {
          setItems((prev) => [ann, ...prev]);
        });
      },
    });
  };

  const handleExportMarkdown = async () => {
    if (!isTauri) return;
    setExporting(true);
    try {
      const targetPath = await save({
        title: 'Exportar anotações em Markdown',
        defaultPath: 'anotacoes-leitor.md',
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (!targetPath) return;
      await tauriApi.exportAnnotationsMarkdown(query, targetPath);
      showToast({ message: 'Anotações exportadas em Markdown.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    } finally {
      setExporting(false);
    }
  };

  if (!isTauri) {
    return (
      <EmptyState
        icon={<Highlighter className="h-6 w-6" aria-hidden="true" />}
        title="Anotações disponíveis no app desktop/mobile"
        description="Execute o aplicativo com Tauri para consultar, editar e exportar suas anotações."
      />
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-text">
            {activeTab === 'annotations' ? 'Anotações' : 'Histórico do Dicionário'}
          </h1>
          <p className="text-sm text-text-muted">
            {activeTab === 'annotations'
              ? `${items.length} registro${items.length === 1 ? '' : 's'} entre grifos, notas e desenhos livres.`
              : 'Palavras consultadas offline durante a leitura (incluídas no backup).'}
          </p>
        </div>

        {activeTab === 'annotations' && (
          <button
            type="button"
            disabled={exporting || items.length === 0}
            onClick={() => void handleExportMarkdown()}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-45"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {exporting ? 'Exportando...' : 'Exportar Markdown'}
          </button>
        )}
      </header>

      <div role="tablist" aria-label="Anotações e histórico" className="flex gap-2 border-b border-border pb-2">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'annotations'}
          onClick={() => setActiveTab('annotations')}
          className={`touch-target rounded-[var(--radius-md)] px-4 text-sm font-medium ${
            activeTab === 'annotations'
              ? 'bg-accent-solid text-on-accent'
              : 'text-text-muted hover:bg-bg-subtle hover:text-text'
          }`}
        >
          Anotações ({items.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'dictionary'}
          onClick={() => setActiveTab('dictionary')}
          className={`touch-target rounded-[var(--radius-md)] px-4 text-sm font-medium ${
            activeTab === 'dictionary'
              ? 'bg-accent-solid text-on-accent'
              : 'text-text-muted hover:bg-bg-subtle hover:text-text'
          }`}
        >
          Histórico do dicionário
        </button>
      </div>

      {activeTab === 'dictionary' ? (
        <DictionaryHistoryTab books={books} />
      ) : (
      <>

      <section className="space-y-3 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-4">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Buscar em trechos e notas..."
              aria-label="Buscar anotações"
              className="touch-target w-full rounded-[var(--radius-md)] border border-border bg-bg pl-9 pr-3 text-sm text-text placeholder:text-text-muted"
            />
          </div>

          <select
            value={bookFilter}
            onChange={(e) => setBookFilter(e.target.value)}
            aria-label="Filtrar por obra"
            className="touch-target rounded-[var(--radius-md)] border border-border bg-bg px-3 text-sm text-text md:w-64"
          >
            <option value="">Todas as obras</option>
            {books.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por tipo">
            <FilterChip label="Todos" active={kindFilter === 'all'} onClick={() => setKindFilter('all')} />
            <FilterChip
              label="Grifos"
              active={kindFilter === 'highlight'}
              onClick={() => setKindFilter('highlight')}
            />
            <FilterChip
              label="Notas"
              active={kindFilter === 'note'}
              onClick={() => setKindFilter('note')}
            />
            <FilterChip
              label="Desenhos"
              active={kindFilter === 'drawing'}
              onClick={() => setKindFilter('drawing')}
            />
          </div>

          <div className="flex items-center gap-1.5" role="group" aria-label="Filtrar por cor">
            <button
              type="button"
              onClick={() => setColorFilter('')}
              aria-pressed={colorFilter === ''}
              className={`rounded-[var(--radius-pill)] px-2.5 py-1 text-xs font-medium ${
                colorFilter === ''
                  ? 'bg-accent-solid text-on-accent'
                  : 'border border-border bg-bg text-text-muted hover:bg-bg-subtle'
              }`}
            >
              Todas cores
            </button>
            {HIGHLIGHT_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-label={`Filtrar por ${c.label}`}
                aria-pressed={colorFilter === c.id}
                title={c.label}
                onClick={() => setColorFilter((prev) => (prev === c.id ? '' : c.id))}
                className={`h-6 w-6 rounded-[var(--radius-pill)] border border-border transition-transform ${
                  colorFilter === c.id ? 'scale-110 ring-2 ring-text ring-offset-1' : ''
                }`}
                style={{ backgroundColor: c.solid }}
              />
            ))}
          </div>
        </div>
      </section>

      {error ? (
        <ErrorState message={error} onRetry={() => void loadAnnotations()} />
      ) : loading ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-24 animate-pulse rounded-[var(--radius-lg)] bg-bg-subtle" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Highlighter className="h-6 w-6" aria-hidden="true" />}
          title="Nenhuma anotação encontrada"
          description={
            debouncedSearch || bookFilter || kindFilter !== 'all' || colorFilter
              ? 'Ajuste ou limpe os filtros para ver mais anotações.'
              : 'Abra uma obra no leitor, selecione um trecho de texto para grifar ou desenhe sobre a página.'
          }
        />
      ) : (
        <ul className="space-y-3">
          {items.map((ann) => {
            const colorHex = getHighlightColor(ann.color).solid;
            const locParts = [
              ann.chapterTitle,
              ann.pageNumber ? `Pág. ${ann.pageNumber}` : null,
              ann.percentage !== null ? `${Math.round(ann.percentage)}%` : null,
            ].filter(Boolean);
            const isEditing = editingId === ann.id;

            return (
              <li
                key={ann.id}
                className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-4 shadow-sm"
                style={{ borderLeftWidth: '5px', borderLeftColor: colorHex }}
              >
                <div className="flex flex-wrap items-start justify-between gap-2 pb-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-text">{ann.bookTitle}</p>
                    <p className="text-xs text-text-muted">
                      {KIND_LABELS[ann.kind]}
                      {ann.bookAuthor ? ` · ${ann.bookAuthor}` : ''}
                      {locParts.length > 0 ? ` · ${locParts.join(' · ')}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openBookReader(ann.bookId, ann.locatorValue)}
                      className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg px-2.5 text-xs font-medium text-text hover:bg-bg-subtle"
                    >
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      Abrir na página
                    </button>
                    {ann.kind !== 'drawing' && (
                      <button
                        type="button"
                        aria-label="Editar nota"
                        onClick={() => {
                          setEditingId(ann.id);
                          setEditingNote(ann.noteText ?? '');
                        }}
                        className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-text"
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Remover anotação"
                      onClick={() => void handleDelete(ann)}
                      className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {ann.quoteExact && (
                  <blockquote
                    className="my-2 border-l-2 pl-3 text-sm italic text-text"
                    style={{ borderColor: colorHex }}
                  >
                    {ann.quoteExact}
                  </blockquote>
                )}

                {ann.kind === 'drawing' && (
                  <div className="my-2 max-w-sm">
                    <DrawingPreview drawingJson={ann.drawingJson} />
                  </div>
                )}

                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleSaveNote(ann);
                    }}
                    className="mt-2 space-y-2"
                  >
                    <textarea
                      rows={3}
                      value={editingNote}
                      onChange={(e) => setEditingNote(e.target.value)}
                      placeholder="Escreva uma nota..."
                      autoFocus
                      className="w-full rounded-[var(--radius-md)] border border-border bg-bg p-2.5 text-sm text-text"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(null);
                          setEditingNote('');
                        }}
                        className="touch-target rounded-[var(--radius-sm)] px-3 text-xs text-text-muted hover:bg-bg-subtle"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 text-xs font-medium text-on-accent"
                      >
                        Salvar nota
                      </button>
                    </div>
                  </form>
                ) : (
                  ann.noteText && <p className="mt-2 text-sm text-text">{ann.noteText}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      </>
      )}
    </div>
  );
}
