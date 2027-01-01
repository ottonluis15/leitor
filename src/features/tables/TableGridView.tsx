import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  GripVertical,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import { ActionTooltip } from '@/components/common/ActionTooltip';
import { TableCellEditor } from './TableCellEditor';
import {
  computeAutoScrollVelocity,
  resolveDropColumnIndex,
  type ColumnHitRect,
} from './columnDragMath';
import {
  type ParsedReadingTableRow,
  type ReadingCellValue,
  type ReadingFieldDefinition,
  type TableSortConfig,
} from './tableModel';

interface TableGridViewProps {
  fields: ReadingFieldDefinition[];
  rows: ParsedReadingTableRow[];
  sort: TableSortConfig | null;
  emptyMessage: string;
  onToggleSort: (fieldId: string) => void;
  onRenameField: (fieldId: string, name: string) => void;
  onReorderFields: (fromId: string, toId: string) => void;
  onMoveField: (fieldId: string, offset: -1 | 1) => void;
  onDeleteField: (field: ReadingFieldDefinition) => void;
  onManageOptions: (field: ReadingFieldDefinition) => void;
  onAddField: () => void;
  onUpdateCell: (rowId: string, fieldId: string, value: ReadingCellValue) => void;
  onDeleteRow: (row: ParsedReadingTableRow) => void;
}

interface ActiveColumnDrag {
  fieldId: string;
  fieldName: string;
  pointerId: number;
  x: number;
  y: number;
  targetId: string | null;
}

export function TableGridView({
  fields,
  rows,
  sort,
  emptyMessage,
  onToggleSort,
  onRenameField,
  onReorderFields,
  onMoveField,
  onDeleteField,
  onManageOptions,
  onAddField,
  onUpdateCell,
  onDeleteRow,
}: TableGridViewProps) {
  const [dragState, setDragState] = useState<ActiveColumnDrag | null>(null);
  const scrollWrapperRef = useRef<HTMLDivElement | null>(null);
  const headerRefs = useRef<Map<string, HTMLTableCellElement>>(new Map());
  const dragRef = useRef<ActiveColumnDrag | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const fieldsRef = useRef(fields);
  const onReorderRef = useRef(onReorderFields);

  useEffect(() => {
    fieldsRef.current = fields;
    onReorderRef.current = onReorderFields;
  });

  const stopAutoScroll = useCallback(() => {
    if (autoScrollRafRef.current !== null) {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const updateDropTarget = useCallback((pointerX: number) => {
    const current = dragRef.current;
    if (!current) return;
    const rects: ColumnHitRect[] = [];
    for (const f of fieldsRef.current) {
      const th = headerRefs.current.get(f.id);
      if (!th) continue;
      const r = th.getBoundingClientRect();
      rects.push({ id: f.id, left: r.left, width: r.width });
    }
    const nextTarget = resolveDropColumnIndex(pointerX, rects);
    current.targetId = nextTarget;
  }, []);

  const startAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null) return;
    const tick = () => {
      const current = dragRef.current;
      const wrapper = scrollWrapperRef.current;
      if (!current || !wrapper) {
        autoScrollRafRef.current = null;
        return;
      }
      const rect = wrapper.getBoundingClientRect();
      const velocity = computeAutoScrollVelocity(current.x, rect.left, rect.right, 56, 14);
      if (velocity !== 0) {
        wrapper.scrollLeft += velocity;
        updateDropTarget(current.x);
        setDragState({ ...current });
      }
      autoScrollRafRef.current = window.requestAnimationFrame(tick);
    };
    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [updateDropTarget]);

  const finishDrag = useCallback(
    (commit: boolean) => {
      stopAutoScroll();
      const active = dragRef.current;
      dragRef.current = null;
      setDragState(null);
      if (commit && active && active.targetId && active.targetId !== active.fieldId) {
        onReorderRef.current(active.fieldId, active.targetId);
      }
    },
    [stopAutoScroll],
  );

  useEffect(() => {
    return () => {
      stopAutoScroll();
    };
  }, [stopAutoScroll]);

  const handleGripPointerDown = (
    e: ReactPointerEvent<HTMLButtonElement>,
    field: ReadingFieldDefinition,
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    const initial: ActiveColumnDrag = {
      fieldId: field.id,
      fieldName: field.name,
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      targetId: field.id,
    };
    dragRef.current = initial;
    updateDropTarget(e.clientX);
    setDragState({ ...initial });
    startAutoScrollLoop();
  };

  const handleGripPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.preventDefault();
    active.x = e.clientX;
    active.y = e.clientY;
    updateDropTarget(e.clientX);
    setDragState({ ...active });
  };

  const handleGripPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.preventDefault();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignora se já liberado
    }
    finishDrag(true);
  };

  const handleGripPointerCancel = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    finishDrag(false);
  };

  const titleFieldId = fields.find((f) => f.id === 'title')?.id ?? fields[0]?.id ?? null;

  return (
    <div
      ref={scrollWrapperRef}
      className="overflow-x-auto rounded-[var(--radius-lg)] border border-border bg-bg-elevated"
    >
      <table className="w-full min-w-[640px] border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-border bg-bg-subtle/60">
            <th className="w-12 px-2 py-2.5 text-center text-xs font-medium text-text-muted tabular-nums">
              Nº
            </th>
            {fields.map((field, index) => {
              const isSorted = sort?.fieldId === field.id;
              const isTitleSticky = field.id === titleFieldId;
              const isDragging = dragState?.fieldId === field.id;
              const isDropTarget =
                Boolean(dragState) &&
                dragState?.targetId === field.id &&
                dragState?.fieldId !== field.id;
              const widthClass =
                field.id === 'title'
                  ? 'min-w-[200px]'
                  : field.id === 'notes'
                    ? 'min-w-[220px]'
                    : field.type === 'checkbox'
                      ? 'w-24'
                      : field.type === 'select'
                        ? 'min-w-[150px]'
                        : 'min-w-[130px]';

              return (
                <th
                  key={field.id}
                  ref={(el) => {
                    if (el) headerRefs.current.set(field.id, el);
                    else headerRefs.current.delete(field.id);
                  }}
                  className={`group relative px-2 py-2 align-middle text-xs font-medium text-text-muted transition-opacity duration-150 ${widthClass} ${
                    isTitleSticky
                      ? 'sticky left-0 z-10 border-r border-border bg-bg-elevated'
                      : ''
                  } ${isDragging ? 'opacity-40' : ''}`}
                >
                  {isDropTarget && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 z-20 w-0.5 bg-accent"
                    />
                  )}
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex min-w-0 flex-1 items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Arrastar para reordenar coluna ${field.name}`}
                        title="Arraste para reordenar coluna"
                        style={{ touchAction: 'none' }}
                        onPointerDown={(e) => handleGripPointerDown(e, field)}
                        onPointerMove={handleGripPointerMove}
                        onPointerUp={handleGripPointerUp}
                        onPointerCancel={handleGripPointerCancel}
                        className="inline-flex h-7 w-6 shrink-0 cursor-grab select-none items-center justify-center rounded text-text-muted/70 transition-colors duration-150 hover:bg-bg hover:text-text active:cursor-grabbing"
                      >
                        <GripVertical className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </button>
                      {field.locked ? (
                        <button
                          type="button"
                          onClick={() => onToggleSort(field.id)}
                          className="inline-flex min-w-0 items-center gap-1 truncate text-left text-xs font-semibold text-text hover:text-accent-text"
                        >
                          <span className="truncate">{field.name}</span>
                          {isSorted &&
                            (sort.direction === 'asc' ? (
                              <ArrowUp className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <ArrowDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ))}
                        </button>
                      ) : (
                        <input
                          type="text"
                          value={field.name}
                          aria-label="Renomear campo"
                          onChange={(e) => onRenameField(field.id, e.target.value)}
                          className="w-full min-w-[60px] rounded bg-transparent px-1 py-0.5 text-xs font-semibold text-text transition-colors duration-150 hover:bg-bg focus:bg-bg focus:outline-none focus:ring-1 focus:ring-accent"
                        />
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5 opacity-80 transition-opacity duration-150 group-hover:opacity-100">
                      <ActionTooltip label="Ordenar">
                        <button
                          type="button"
                          aria-label={`Ordenar por ${field.name}`}
                          onClick={() => onToggleSort(field.id)}
                          className={`rounded p-1 transition-colors duration-150 hover:bg-bg hover:text-text ${
                            isSorted ? 'text-accent-text' : 'text-text-muted'
                          }`}
                        >
                          {isSorted && sort.direction === 'desc' ? (
                            <ArrowDown className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <ArrowUp className="h-3 w-3" aria-hidden="true" />
                          )}
                        </button>
                      </ActionTooltip>
                      <ActionTooltip label="Mover para esquerda">
                        <button
                          type="button"
                          disabled={index === 0}
                          aria-label={`Mover ${field.name} para esquerda`}
                          onClick={() => onMoveField(field.id, -1)}
                          className="rounded p-1 text-text-muted transition-colors duration-150 hover:bg-bg hover:text-text disabled:opacity-25"
                        >
                          <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </ActionTooltip>
                      <ActionTooltip label="Mover para direita">
                        <button
                          type="button"
                          disabled={index === fields.length - 1}
                          aria-label={`Mover ${field.name} para direita`}
                          onClick={() => onMoveField(field.id, 1)}
                          className="rounded p-1 text-text-muted transition-colors duration-150 hover:bg-bg hover:text-text disabled:opacity-25"
                        >
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </ActionTooltip>
                      {field.type === 'select' && (
                        <ActionTooltip label="Editar opções">
                          <button
                            type="button"
                            aria-label={`Editar opções de ${field.name}`}
                            onClick={() => onManageOptions(field)}
                            className="rounded p-1 text-text-muted transition-colors duration-150 hover:bg-bg hover:text-text"
                          >
                            <Settings2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </ActionTooltip>
                      )}
                      {!field.locked && (
                        <ActionTooltip label="Excluir campo">
                          <button
                            type="button"
                            aria-label={`Excluir campo ${field.name}`}
                            onClick={() => onDeleteField(field)}
                            className="rounded p-1 text-text-muted transition-colors duration-150 hover:bg-bg hover:text-danger"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </ActionTooltip>
                      )}
                    </div>
                  </div>
                </th>
              );
            })}
            <th className="w-24 px-2 py-2 text-right">
              <button
                type="button"
                onClick={onAddField}
                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium text-accent-text transition-colors duration-150 hover:bg-bg"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Campo
              </button>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.length === 0 ? (
            <tr>
              <td
                colSpan={fields.length + 2}
                className="px-4 py-12 text-center text-sm text-text-muted"
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => (
              <tr
                key={row.id}
                className="transition-colors duration-150 hover:bg-bg-subtle/40"
              >
                <td className="px-2 py-1.5 text-center text-xs text-text-muted tabular-nums">
                  {rowIndex + 1}
                </td>
                {fields.map((field) => {
                  const isTitleSticky = field.id === titleFieldId;
                  return (
                    <td
                      key={field.id}
                      className={`px-1.5 py-1 ${
                        isTitleSticky
                          ? 'sticky left-0 z-10 border-r border-border bg-bg-elevated'
                          : ''
                      } ${field.type === 'checkbox' ? 'text-center' : ''}`}
                    >
                      <TableCellEditor
                        field={field}
                        value={row.values[field.id] ?? null}
                        onChange={(val) => onUpdateCell(row.id, field.id, val)}
                        compact
                      />
                    </td>
                  );
                })}
                <td className="px-2 py-1 text-right">
                  <ActionTooltip label="Remover linha">
                    <button
                      type="button"
                      onClick={() => onDeleteRow(row)}
                      aria-label="Remover linha"
                      className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg hover:text-danger"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </ActionTooltip>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {dragState &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            aria-hidden="true"
            style={{
              transform: `translate3d(${Math.round(dragState.x - 16)}px, ${Math.round(dragState.y - 20)}px, 0)`,
            }}
            className="pointer-events-none fixed left-0 top-0 z-50 flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-accent bg-bg-elevated px-3 py-1.5 text-xs font-semibold text-text shadow-xl"
          >
            <GripVertical className="h-3.5 w-3.5 text-accent-text" aria-hidden="true" />
            <span>{dragState.fieldName}</span>
          </div>,
          document.body,
        )}
    </div>
  );
}
