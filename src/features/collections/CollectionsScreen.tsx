import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, FolderKanban, Pencil, Plus, Trash2 } from 'lucide-react';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { BookCard } from '@/components/book/BookCard';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import type { BookItem, CollectionWithCount } from '@/types/domain';

export function CollectionsScreen() {
  const { isTauri, libraryVersion, bumpLibrary, openBookDetails, showToast } = useAppStore();
  const [collections, setCollections] = useState<CollectionWithCount[]>([]);
  const [activeCollection, setActiveCollection] = useState<CollectionWithCount | null>(null);
  const [collectionBooks, setCollectionBooks] = useState<BookItem[]>([]);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);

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

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || !isTauri) return;
    try {
      await tauriApi.createCollection(trimmed);
      setNewName('');
      bumpLibrary();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRename = async (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed) return;
    try {
      await tauriApi.renameCollection(id, trimmed);
      setEditingId(null);
      bumpLibrary();
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleFav = async (book: BookItem) => {
    await tauriApi.toggleFavorite(book.id);
    bumpLibrary();
  };

  if (activeCollection) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setActiveCollection(null)}
            aria-label="Voltar para coleções"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated hover:bg-bg-subtle"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <div>
            <h1 className="text-2xl font-semibold">{activeCollection.name}</h1>
            <p className="text-xs text-text-muted">{collectionBooks.length} obra(s)</p>
          </div>
        </div>

        {collectionBooks.length === 0 ? (
          <EmptyState
            icon={<FolderKanban className="h-6 w-6" aria-hidden="true" />}
            title="Coleção vazia"
            description="Abra qualquer obra na Biblioteca e selecione esta coleção para adicioná-la aqui."
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {collectionBooks.map((book) => (
              <BookCard
                key={book.id}
                book={book}
                onOpen={(b) => openBookDetails(b.id)}
                onToggleFavorite={(b) => void handleToggleFav(b)}
              />
            ))}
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
            onChange={(e) => setNewName(e.target.value)}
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
