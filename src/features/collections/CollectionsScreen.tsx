import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  FolderKanban,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { BookCard } from '@/components/book/BookCard';
import { CoverImage } from '@/components/book/CoverImage';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import type { BookItem, CollectionWithCount } from '@/types/domain';

export function CollectionsScreen() {
  const { isTauri, libraryVersion, bumpLibrary, openBookDetails, showToast } = useAppStore();
  const [collections, setCollections] = useState<CollectionWithCount[]>([]);
  const [activeCollection, setActiveCollection] = useState<CollectionWithCount | null>(null);
  const [collectionBooks, setCollectionBooks] = useState<BookItem[]>([]);
  const [newName, setNewName] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Picker modal para adicionar obras à coleção aberta
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [allBooks, setAllBooks] = useState<BookItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [selectedToAdd, setSelectedToAdd] = useState<Set<string>>(new Set());

  const reload = useCallback(async () => {
    if (!isTauri) return;
    setError(null);
    try {
      const list = await tauriApi.listCollections();
      setCollections(list);
      if (activeCollection) {
        const refreshed = list.find((c) => c.id === activeCollection.id) ?? null;
        setActiveCollection(refreshed);
        if (refreshed) {
          const page = await tauriApi.listBooks({ collectionId: refreshed.id, limit: 500 });
          setCollectionBooks(page.items);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [isTauri, activeCollection]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listCollections()
      .then((list) => {
        if (!active) return;
        setCollections(list);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isTauri, libraryVersion]);

  useEffect(() => {
    if (!isTauri || !activeCollection) return;
    let active = true;
    tauriApi
      .listBooks({ collectionId: activeCollection.id, limit: 500 })
      .then((page) => {
        if (!active) return;
        setCollectionBooks(page.items);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isTauri, activeCollection, libraryVersion]);

  useEffect(() => {
    if (!isTauri || !pickerOpen) return;
    let active = true;
    tauriApi
      .listBooks({ search: pickerSearch.trim() || undefined, limit: 300, sortBy: 'title', sortDir: 'asc' })
      .then((page) => {
        if (!active) return;
        setAllBooks(page.items);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setPickerLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isTauri, pickerOpen, pickerSearch]);

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || !isTauri) return;
    setFormError(null);
    try {
      const created = await tauriApi.createCollection(trimmed);
      setNewName('');
      bumpLibrary();
      showToast({ message: `Coleção "${created.name}" criada.` });
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRename = async (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    setFormError(null);
    try {
      await tauriApi.renameCollection(id, trimmed);
      setEditingId(null);
      bumpLibrary();
      showToast({ message: `Coleção renomeada para "${trimmed}".` });
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (col: CollectionWithCount) => {
    try {
      await tauriApi.deleteCollection(col.id);
      if (activeCollection?.id === col.id) {
        setActiveCollection(null);
        setCollectionBooks([]);
      }
      bumpLibrary();
      showToast({ message: `Coleção "${col.name}" excluída (as obras continuam na biblioteca).` });
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveFromCollection = async (col: CollectionWithCount, book: BookItem) => {
    await tauriApi.removeBookFromCollection(col.id, book.id);
    setCollectionBooks((prev) => prev.filter((b) => b.id !== book.id));
    bumpLibrary();
    showToast({
      message: `"${book.title}" removido de "${col.name}".`,
      undoLabel: 'Desfazer',
      onUndo: () => {
        void tauriApi.addBookToCollection(col.id, book.id).then(() => {
          bumpLibrary();
          void reload();
        });
      },
    });
  };

  const handleConfirmAddBooks = async () => {
    if (!activeCollection || selectedToAdd.size === 0) return;
    const ids = Array.from(selectedToAdd);
    await Promise.all(ids.map((id) => tauriApi.addBookToCollection(activeCollection.id, id)));
    setSelectedToAdd(new Set());
    setPickerOpen(false);
    setPickerSearch('');
    bumpLibrary();
    showToast({ message: `${ids.length} obra(s) adicionada(s) a "${activeCollection.name}".` });
    await reload();
  };

  const handleToggleFav = async (book: BookItem) => {
    await tauriApi.toggleFavorite(book.id);
    bumpLibrary();
  };

  if (activeCollection) {
    const existingIds = new Set(collectionBooks.map((b) => b.id));
    const availableToAdd = allBooks.filter((b) => !existingIds.has(b.id));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setActiveCollection(null);
                setEditingId(null);
                setFormError(null);
              }}
              aria-label="Voltar para coleções"
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated hover:bg-bg-subtle"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            {editingId === activeCollection.id ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRename(activeCollection.id);
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  aria-label="Novo nome da coleção"
                  className="h-10 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-sm text-text"
                  autoFocus
                />
                <button
                  type="submit"
                  className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-semibold text-on-accent"
                >
                  Salvar
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="touch-target rounded-[var(--radius-sm)] border border-border px-3 text-xs text-text-muted hover:bg-bg-subtle"
                >
                  Cancelar
                </button>
              </form>
            ) : (
              <div className="min-w-0">
                <h1 className="truncate text-2xl font-semibold">{activeCollection.name}</h1>
                <p className="text-xs text-text-muted">{collectionBooks.length} obra(s)</p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedToAdd(new Set());
                setPickerSearch('');
                setPickerLoading(true);
                setPickerOpen(true);
              }}
              className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-xs font-semibold text-on-accent hover:opacity-90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Adicionar obras
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(activeCollection.id);
                setEditingName(activeCollection.name);
              }}
              aria-label={`Renomear ${activeCollection.name}`}
              className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 py-2 text-xs font-medium hover:bg-bg-subtle"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              Renomear
            </button>
            <button
              type="button"
              onClick={() => void handleDelete(activeCollection)}
              aria-label={`Excluir ${activeCollection.name}`}
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 py-2 text-xs font-medium text-danger hover:bg-bg-subtle"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {formError && (
          <p role="alert" className="rounded-[var(--radius-sm)] border border-danger bg-bg-elevated px-3 py-2 text-xs font-medium text-danger">
            {formError}
          </p>
        )}

        {collectionBooks.length === 0 ? (
          <EmptyState
            icon={<FolderKanban className="h-6 w-6" aria-hidden="true" />}
            title="Coleção vazia"
            description="Adicione obras usando o botão acima ou na tela de detalhes de qualquer livro, HQ ou mangá."
            action={
              <button
                type="button"
                onClick={() => {
                  setPickerLoading(true);
                  setPickerOpen(true);
                }}
                className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Adicionar obras
              </button>
            }
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {collectionBooks.map((book) => (
              <div key={book.id} className="group relative flex flex-col gap-1.5">
                <BookCard
                  book={book}
                  onOpen={(b) => openBookDetails(b.id)}
                  onToggleFavorite={(b) => void handleToggleFav(b)}
                />
                <button
                  type="button"
                  onClick={() => void handleRemoveFromCollection(activeCollection, book)}
                  className="touch-target inline-flex items-center justify-center gap-1 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2 py-1 text-[11px] font-medium text-text-muted hover:bg-bg-subtle hover:text-danger"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  Remover da coleção
                </button>
              </div>
            ))}
          </div>
        )}

        {pickerOpen && (
          <div
            role="dialog"
            aria-label={`Adicionar obras em ${activeCollection.name}`}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            onClick={() => setPickerOpen(false)}
          >
            <div
              className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-[var(--radius-lg)] border border-border bg-bg p-5 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 pb-3">
                <h2 className="text-base font-semibold">
                  Adicionar obras em &ldquo;{activeCollection.name}&rdquo;
                </h2>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  aria-label="Fechar"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] hover:bg-bg-subtle"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="relative mb-3">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={pickerSearch}
                  onChange={(e) => {
                    setPickerLoading(true);
                    setPickerSearch(e.target.value);
                  }}
                  placeholder="Buscar por título ou autor..."
                  aria-label="Buscar obras para adicionar"
                  className="h-10 w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated pl-9 pr-3 text-sm text-text placeholder:text-text-muted"
                />
              </div>

              <div className="min-h-[160px] flex-1 overflow-y-auto pr-1">
                {pickerLoading ? (
                  <p className="py-10 text-center text-xs text-text-muted">Carregando obras...</p>
                ) : availableToAdd.length === 0 ? (
                  <p className="py-10 text-center text-xs text-text-muted">
                    Todas as obras correspondentes já estão nesta coleção.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {availableToAdd.map((book) => {
                      const checked = selectedToAdd.has(book.id);
                      return (
                        <li key={book.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedToAdd((prev) => {
                                const next = new Set(prev);
                                if (next.has(book.id)) next.delete(book.id);
                                else next.add(book.id);
                                return next;
                              });
                            }}
                            aria-pressed={checked}
                            className={`flex w-full items-center gap-3 rounded-[var(--radius-md)] border p-2 text-left transition-colors ${
                              checked
                                ? 'border-accent bg-bg-subtle'
                                : 'border-border bg-bg-elevated hover:bg-bg-subtle'
                            }`}
                          >
                            <div className="h-12 w-8 shrink-0 overflow-hidden rounded bg-bg-subtle">
                              <CoverImage book={book} size="thumb" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-text">{book.title}</p>
                              <p className="truncate text-xs text-text-muted">
                                {book.author ?? 'Autor desconhecido'} · {book.format.toUpperCase()}
                              </p>
                            </div>
                            <span
                              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                                checked
                                  ? 'border-accent bg-accent-solid text-on-accent'
                                  : 'border-border bg-bg'
                              }`}
                              aria-hidden="true"
                            >
                              {checked && <Check className="h-3.5 w-3.5" />}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <span className="text-xs text-text-muted">
                  {selectedToAdd.size} selecionada(s)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPickerOpen(false)}
                    className="touch-target rounded-[var(--radius-sm)] border border-border px-3.5 py-2 text-xs font-medium hover:bg-bg-subtle"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={selectedToAdd.size === 0}
                    onClick={() => void handleConfirmAddBooks()}
                    className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 py-2 text-xs font-semibold text-on-accent hover:opacity-90 disabled:opacity-45"
                  >
                    Adicionar ({selectedToAdd.size})
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Coleções</h1>
        <span className="text-sm text-text-muted">{collections.length} coleção(ões)</span>
      </div>

      {isTauri && (
        <div className="space-y-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreate();
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="Nome da nova coleção (ex.: Fantasia, Mangás)"
              aria-label="Nome da nova coleção"
              className="h-11 min-w-[220px] flex-1 rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 text-sm text-text placeholder:text-text-muted"
            />
            <button
              type="submit"
              disabled={!newName.trim()}
              className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Criar coleção
            </button>
          </form>
          {formError && (
            <p role="alert" className="text-xs font-medium text-danger">
              {formError}
            </p>
          )}
        </div>
      )}

      {error && <ErrorState message={error} onRetry={() => void reload()} />}

      {!isTauri ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" aria-hidden="true" />}
          title="Abra no app desktop Tauri"
          description="As coleções são armazenadas localmente no banco SQLite."
        />
      ) : collections.length === 0 ? (
        <EmptyState
          icon={<FolderKanban className="h-6 w-6" aria-hidden="true" />}
          title="Nenhuma coleção criada"
          description="Crie prateleiras personalizadas para agrupar séries, gêneros ou listas de leitura."
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((col) => (
            <div
              key={col.id}
              className="flex flex-col justify-between rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-4"
            >
              {editingId === col.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRename(col.id);
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    aria-label="Novo nome da coleção"
                    className="h-10 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-border bg-bg px-2.5 text-sm"
                    autoFocus
                  />
                  <button
                    type="submit"
                    className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-3 text-xs font-medium text-on-accent"
                  >
                    Salvar
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    aria-label="Cancelar"
                    className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border px-2 text-text-muted"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveCollection(col)}
                  className="text-left"
                >
                  <h2 className="truncate text-base font-semibold text-text">{col.name}</h2>
                  <p className="mt-1 text-xs text-text-muted">{col.bookCount} obra(s)</p>
                </button>
              )}

              <div className="mt-4 flex justify-end gap-1 border-t border-border pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(col.id);
                    setEditingName(col.name);
                    setFormError(null);
                  }}
                  aria-label={`Renomear ${col.name}`}
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-text"
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(col)}
                  aria-label={`Excluir ${col.name}`}
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle hover:text-danger"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
