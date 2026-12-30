import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy,
  History,
  LayoutList,
  Pencil,
  Plus,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { useViewportInfo } from '@/hooks/useBreakpoint';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import type { ReadingTableRecord, ReadingTableRowRecord } from '@/types/domain';
import { AddFieldModal, FieldOptionsModal, TableNameModal } from './FieldModals';
import { ImportFromHistoryModal } from './ImportFromHistoryModal';
import { TableCardView } from './TableCardView';
import { TableGridView } from './TableGridView';
import {
  DEFAULT_READING_FIELDS,
  filterReadingRows,
  getDefaultCellValue,
  moveFieldByOffset,
  parseEditedFieldsJson,
  parseFieldsJson,
  parseRowValuesJson,
  reorderFields,
  sortReadingRows,
  type ParsedReadingTableRow,
  type ReadingCellValue,
  type ReadingFieldDefinition,
  type ReadingSelectOption,
  type TableSortConfig,
} from './tableModel';

function parseRow(rec: ReadingTableRowRecord): ParsedReadingTableRow {
  return {
    id: rec.id,
    tableId: rec.tableId,
    bookId: rec.bookId,
    rowOrder: rec.rowOrder,
    values: parseRowValuesJson(rec.valuesJson),
    editedFields: parseEditedFieldsJson(rec.editedFieldsJson),
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

export function TablesScreen() {
  const { isTauri, showToast } = useAppStore();
  const viewport = useViewportInfo();

  const [tables, setTables] = useState<ReadingTableRecord[]>([]);
  const [activeTableId, setActiveTableId] = useState<string | null>(null);
  const [rows, setRows] = useState<ParsedReadingTableRow[]>([]);
  const [loading, setLoading] = useState(isTauri);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<'table' | 'cards'>(() =>
    viewport.isMobile ? 'cards' : 'table',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [selectFilters, setSelectFilters] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<TableSortConfig | null>(null);

  const [createTableOpen, setCreateTableOpen] = useState(false);
  const [renameTableOpen, setRenameTableOpen] = useState(false);
  const [addFieldOpen, setAddFieldOpen] = useState(false);
  const [optionsField, setOptionsField] = useState<ReadingFieldDefinition | null>(null);
  const [importHistoryOpen, setImportHistoryOpen] = useState(false);

  const selectTable = useCallback((nextId: string | null) => {
    setActiveTableId(nextId);
    setSelectFilters({});
    setSort(null);
    if (!nextId) {
      setRows([]);
    }
  }, []);

  const loadTables = useCallback(
    async (selectId?: string | null) => {
      if (!isTauri) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        let list = await tauriApi.listReadingTables();
        if (list.length === 0) {
          const def = await tauriApi.ensureDefaultReadingTable();
          list = [def];
        }
        setTables(list);
        const preferred =
          selectId && list.some((t) => t.id === selectId) ? selectId : list[0]?.id ?? null;
        selectTable(preferred);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [isTauri, selectTable],
  );

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listReadingTables()
      .then(async (list) => {
        if (list.length === 0) {
          const def = await tauriApi.ensureDefaultReadingTable();
          return [def];
        }
        return list;
      })
      .then((list) => {
        if (!active) return;
        setTables(list);
        setActiveTableId(list[0]?.id ?? null);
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
  }, [isTauri]);

  const loadRows = useCallback(
    async (tableId: string) => {
      if (!isTauri) return;
      try {
        const list = await tauriApi.listReadingTableRows(tableId);
        setRows(list.map(parseRow));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [isTauri],
  );

  useEffect(() => {
    if (!isTauri || !activeTableId) return;
    let active = true;
    tauriApi
      .listReadingTableRows(activeTableId)
      .then((list) => {
        if (!active) return;
        setRows(list.map(parseRow));
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isTauri, activeTableId]);

  const activeTable = useMemo(
    () => tables.find((t) => t.id === activeTableId) ?? null,
    [tables, activeTableId],
  );

  const fields = useMemo(
    () => (activeTable ? parseFieldsJson(activeTable.fieldsJson) : DEFAULT_READING_FIELDS),
    [activeTable],
  );

  const selectColumns = useMemo(
    () => fields.filter((f) => f.type === 'select' && (f.options?.length ?? 0) > 0),
    [fields],
  );

  const visibleRows = useMemo(() => {
    const filtered = filterReadingRows(rows, fields, searchQuery, selectFilters);
    return sortReadingRows(filtered, fields, sort);
  }, [rows, fields, searchQuery, selectFilters, sort]);

  const persistFields = async (nextFields: ReadingFieldDefinition[]) => {
    if (!activeTable) return;
    const fieldsJson = JSON.stringify(nextFields);
    setTables((prev) =>
      prev.map((t) => (t.id === activeTable.id ? { ...t, fieldsJson } : t)),
    );
    try {
      await tauriApi.updateReadingTable(activeTable.id, { fieldsJson });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleCreateTable = async (name: string) => {
    try {
      const created = await tauriApi.createReadingTable(
        name,
        JSON.stringify(DEFAULT_READING_FIELDS),
      );
      setTables((prev) => [...prev, created]);
      selectTable(created.id);
      showToast({ message: `Tabela “${created.name}” criada.` });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRenameTable = async (name: string) => {
    if (!activeTable) return;
    try {
      const updated = await tauriApi.updateReadingTable(activeTable.id, { name });
      setTables((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      showToast({ message: 'Tabela renomeada.' });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleDuplicateTable = async () => {
    if (!activeTable) return;
    try {
      const copy = await tauriApi.duplicateReadingTable(activeTable.id);
      setTables((prev) => [...prev, copy]);
      selectTable(copy.id);
      showToast({ message: `Tabela duplicada: “${copy.name}”.` });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleDeleteTable = async () => {
    if (!activeTable) return;
    const target = activeTable;
    try {
      await tauriApi.softDeleteReadingTable(target.id);
      const remaining = tables.filter((t) => t.id !== target.id);
      setTables(remaining);
      selectTable(remaining[0]?.id ?? null);
      showToast({
        message: `Tabela “${target.name}” excluída.`,
        undoLabel: 'Desfazer',
        onUndo: () => {
          void tauriApi.restoreReadingTable(target.id).then(() => loadTables(target.id));
        },
      });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAddRow = async () => {
    if (!activeTable) return;
    const values: Record<string, ReadingCellValue> = {};
    for (const f of fields) {
      values[f.id] = getDefaultCellValue(f);
    }
    try {
      const created = await tauriApi.createReadingTableRow(
        activeTable.id,
        null,
        JSON.stringify(values),
      );
      setRows((prev) => [...prev, parseRow(created)]);
      setTables((prev) =>
        prev.map((t) => (t.id === activeTable.id ? { ...t, rowCount: t.rowCount + 1 } : t)),
      );
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleUpdateCell = (rowId: string, fieldId: string, value: ReadingCellValue) => {
    const target = rows.find((r) => r.id === rowId);
    if (!target) return;
    const nextValues = { ...target.values, [fieldId]: value };
    const nextEdited = target.editedFields.includes(fieldId)
      ? target.editedFields
      : [...target.editedFields, fieldId];
    setRows((prev) =>
      prev.map((r) =>
        r.id === rowId ? { ...r, values: nextValues, editedFields: nextEdited } : r,
      ),
    );
    void tauriApi
      .updateReadingTableRow(rowId, JSON.stringify(nextValues), JSON.stringify(nextEdited))
      .catch((err: unknown) => {
        showToast({ message: err instanceof Error ? err.message : String(err) });
      });
  };

  const handleDeleteRow = async (row: ParsedReadingTableRow) => {
    try {
      await tauriApi.softDeleteReadingTableRow(row.id);
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      if (activeTable) {
        setTables((prev) =>
          prev.map((t) =>
            t.id === activeTable.id ? { ...t, rowCount: Math.max(0, t.rowCount - 1) } : t,
          ),
        );
      }
      showToast({
        message: 'Linha removida.',
        undoLabel: 'Desfazer',
        onUndo: () => {
          void tauriApi.restoreReadingTableRow(row.id).then(() => {
            if (activeTableId) void loadRows(activeTableId);
          });
        },
      });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleAddField = (field: ReadingFieldDefinition) => {
    void persistFields([...fields, field]);
    showToast({ message: `Campo “${field.name}” adicionado.` });
  };

  const handleDeleteField = (field: ReadingFieldDefinition) => {
    if (field.locked) return;
    if (sort?.fieldId === field.id) setSort(null);
    const nextFields = fields.filter((f) => f.id !== field.id);
    void persistFields(nextFields);
    showToast({
      message: `Campo “${field.name}” removido.`,
      undoLabel: 'Desfazer',
      onUndo: () => {
        void persistFields(fields);
      },
    });
  };

  const handleUpdateFieldOptions = (fieldId: string, nextOptions: ReadingSelectOption[]) => {
    const nextFields = fields.map((f) => (f.id === fieldId ? { ...f, options: nextOptions } : f));
    void persistFields(nextFields);
    const updated = nextFields.find((f) => f.id === fieldId) ?? null;
    setOptionsField(updated);
  };

  const handleToggleSort = (fieldId: string) => {
    setSort((prev) => {
      if (!prev || prev.fieldId !== fieldId) return { fieldId, direction: 'asc' };
      if (prev.direction === 'asc') return { fieldId, direction: 'desc' };
      return null;
    });
  };

  const handleImportHistory = async (bookIds: string[]) => {
    if (!activeTable) return;
    const res = await tauriApi.importHistoryBooksIntoTable(activeTable.id, bookIds);
    await loadRows(activeTable.id);
    setTables((prev) =>
      prev.map((t) =>
        t.id === activeTable.id ? { ...t, rowCount: t.rowCount + res.addedCount } : t,
      ),
    );
    showToast({
      message:
        res.skippedDuplicates > 0
          ? `${res.addedCount} obra(s) importada(s), ${res.skippedDuplicates} duplicata(s) ignorada(s).`
          : `${res.addedCount} obra(s) importada(s) do histórico.`,
    });
  };

  if (!isTauri) {
    return (
      <EmptyState
        icon={<Table2 className="h-6 w-6" aria-hidden="true" />}
        title="Abra no app desktop Tauri"
        description="As tabelas de leitura são salvas no SQLite local e incluídas no backup."
      />
    );
  }

  if (loading) {
    return <p className="py-12 text-center text-sm text-text-muted">Carregando tabelas...</p>;
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadTables(activeTableId)} />;
  }

  const effectiveEmpty =
    searchQuery || Object.values(selectFilters).some(Boolean)
      ? 'Nenhuma linha corresponde aos filtros atuais.'
      : 'Esta tabela ainda está vazia. Adicione uma linha manualmente ou importe do histórico.';

  return (
    <div className="space-y-5">
      {/* Cabeçalho e seletor de múltiplas tabelas */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-text">Tabelas de leitura</h1>
          <p className="mt-1 text-sm text-text-muted">
            Organize mangás, HQs e livros com campos personalizados e sincronize do seu histórico.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeTable && (
            <>
              <ActionTooltip label="Renomear tabela">
                <button
                  type="button"
                  onClick={() => setRenameTableOpen(true)}
                  aria-label="Renomear tabela"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2.5 text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                </button>
              </ActionTooltip>
              <ActionTooltip label="Duplicar tabela">
                <button
                  type="button"
                  onClick={() => void handleDuplicateTable()}
                  aria-label="Duplicar tabela"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2.5 text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
                >
                  <Copy className="h-4 w-4" aria-hidden="true" />
                </button>
              </ActionTooltip>
              <ActionTooltip label="Excluir tabela">
                <button
                  type="button"
                  onClick={() => void handleDeleteTable()}
                  aria-label="Excluir tabela"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-2.5 text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-danger"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </ActionTooltip>
            </>
          )}
          <button
            type="button"
            onClick={() => setCreateTableOpen(true)}
            className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-sm font-medium text-text transition-colors duration-150 hover:bg-bg-subtle"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Nova tabela
          </button>
        </div>
      </div>

      {/* Abas das tabelas */}
      {tables.length > 0 && (
        <div
          role="tablist"
          aria-label="Tabelas disponíveis"
          className="flex items-center gap-1 overflow-x-auto border-b border-border"
        >
          {tables.map((t) => {
            const active = t.id === activeTableId;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => selectTable(t.id)}
                className={`touch-target inline-flex shrink-0 items-center gap-2 border-b-2 px-3.5 py-2.5 text-sm font-medium transition-colors duration-150 ${
                  active
                    ? 'border-accent text-accent-text'
                    : 'border-transparent text-text-muted hover:text-text'
                }`}
              >
                <span>{t.name}</span>
                <span className="text-xs text-text-muted tabular-nums">{t.rowCount}</span>
              </button>
            );
          })}
        </div>
      )}

      {!activeTable ? (
        <EmptyState
          icon={<Table2 className="h-6 w-6" aria-hidden="true" />}
          title="Nenhuma tabela criada"
          description="Crie sua primeira tabela para acompanhar leituras, volumes ou recomendações."
          action={
            <button
              type="button"
              onClick={() => setCreateTableOpen(true)}
              className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 text-sm font-medium text-on-accent hover:opacity-90"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Criar tabela
            </button>
          }
        />
      ) : (
        <>
          {/* Toolbar de busca, filtros, visão e ações */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  placeholder="Buscar na tabela..."
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-52 rounded-[var(--radius-sm)] border border-border bg-bg-elevated py-2 pl-9 pr-3 text-sm text-text focus:border-accent focus:outline-none sm:w-64"
                />
              </div>

              {selectColumns.slice(0, 2).map((col) => (
                <select
                  key={col.id}
                  aria-label={`Filtrar por ${col.name}`}
                  value={selectFilters[col.id] ?? ''}
                  onChange={(e) =>
                    setSelectFilters((prev) => ({ ...prev, [col.id]: e.target.value }))
                  }
                  className="rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
                >
                  <option value="">{col.name}: todos</option>
                  {(col.options ?? []).map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              ))}

              <div className="inline-flex rounded-[var(--radius-sm)] border border-border bg-bg-elevated p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  aria-pressed={viewMode === 'table'}
                  className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    viewMode === 'table'
                      ? 'bg-accent-solid text-on-accent'
                      : 'text-text-muted hover:text-text'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Tabela
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('cards')}
                  aria-pressed={viewMode === 'cards'}
                  className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 ${
                    viewMode === 'cards'
                      ? 'bg-accent-solid text-on-accent'
                      : 'text-text-muted hover:text-text'
                  }`}
                >
                  <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
                  Cartões
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setImportHistoryOpen(true)}
                className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-sm font-medium text-text transition-colors duration-150 hover:bg-bg-subtle"
              >
                <History className="h-4 w-4" aria-hidden="true" />
                Importar do histórico
              </button>
              <button
                type="button"
                onClick={() => void handleAddRow()}
                className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] bg-accent-solid px-4 text-sm font-medium text-on-accent transition-opacity duration-150 hover:opacity-90"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Nova linha
              </button>
            </div>
          </div>

          {viewMode === 'table' ? (
            <TableGridView
              fields={fields}
              rows={visibleRows}
              sort={sort}
              emptyMessage={effectiveEmpty}
              onToggleSort={handleToggleSort}
              onRenameField={(id, name) =>
                void persistFields(fields.map((f) => (f.id === id ? { ...f, name } : f)))
              }
              onReorderFields={(fromId, toId) =>
                void persistFields(reorderFields(fields, fromId, toId))
              }
              onMoveField={(id, offset) => void persistFields(moveFieldByOffset(fields, id, offset))}
              onDeleteField={handleDeleteField}
              onManageOptions={(f) => setOptionsField(f)}
              onAddField={() => setAddFieldOpen(true)}
              onUpdateCell={handleUpdateCell}
              onDeleteRow={(row) => void handleDeleteRow(row)}
            />
          ) : (
            <TableCardView
              fields={fields}
              rows={visibleRows}
              emptyMessage={effectiveEmpty}
              onUpdateCell={handleUpdateCell}
              onDeleteRow={(row) => void handleDeleteRow(row)}
            />
          )}
        </>
      )}

      <TableNameModal
        open={createTableOpen}
        title="Nova tabela"
        submitLabel="Criar"
        onSubmit={(name) => void handleCreateTable(name)}
        onClose={() => setCreateTableOpen(false)}
      />

      <TableNameModal
        key={activeTable?.id ?? 'rename'}
        open={renameTableOpen}
        title="Renomear tabela"
        initialName={activeTable?.name ?? ''}
        submitLabel="Salvar"
        onSubmit={(name) => void handleRenameTable(name)}
        onClose={() => setRenameTableOpen(false)}
      />

      <AddFieldModal
        open={addFieldOpen}
        onAdd={handleAddField}
        onClose={() => setAddFieldOpen(false)}
      />

      <FieldOptionsModal
        field={optionsField}
        onUpdateOptions={handleUpdateFieldOptions}
        onClose={() => setOptionsField(null)}
      />

      <ImportFromHistoryModal
        open={importHistoryOpen}
        tableId={activeTableId}
        onImport={handleImportHistory}
        onClose={() => setImportHistoryOpen(false)}
      />
    </div>
  );
}
