import { useState } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { TableCellEditor } from './TableCellEditor';
import {
  getContrastTextColor,
  resolveTitleField,
  safeHexColor,
  type ParsedReadingTableRow,
  type ReadingCellValue,
  type ReadingFieldDefinition,
} from './tableModel';

interface TableCardViewProps {
  fields: ReadingFieldDefinition[];
  rows: ParsedReadingTableRow[];
  emptyMessage: string;
  onUpdateCell: (rowId: string, fieldId: string, value: ReadingCellValue) => void;
  onDeleteRow: (row: ParsedReadingTableRow) => void;
}

export function TableCardView({
  fields,
  rows,
  emptyMessage,
  onUpdateCell,
  onDeleteRow,
}: TableCardViewProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const titleField = resolveTitleField(fields);
  const selectFields = fields.filter((f) => f.type === 'select').slice(0, 2);

  if (rows.length === 0) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated px-4 py-12 text-center text-sm text-text-muted">
        {emptyMessage}
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg-elevated">
      {rows.map((row, idx) => {
        const expanded = expandedId === row.id;
        const titleVal = titleField ? String(row.values[titleField.id] ?? '').trim() : '';

        return (
          <li key={row.id} className="px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => setExpandedId(expanded ? null : row.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-baseline gap-2">
                  <span className="shrink-0 text-xs text-text-muted tabular-nums">
                    {idx + 1}.
                  </span>
                  <span className="truncate text-sm font-medium text-text">
                    {titleVal || 'Sem título'}
                  </span>
                </div>
                {selectFields.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5 pl-5">
                    {selectFields.map((sf) => {
                      const optId = String(row.values[sf.id] ?? '');
                      const opt = sf.options?.find((o) => o.id === optId);
                      if (!opt) return null;
                      const bg = safeHexColor(opt.color);
                      const fg = getContrastTextColor(bg);
                      return (
                        <span
                          key={sf.id}
                          style={{ backgroundColor: bg, color: fg }}
                          className="rounded-[6px] px-2 py-0.5 text-xs font-medium"
                        >
                          {opt.label}
                        </span>
                      );
                    })}
                  </div>
                )}
              </button>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : row.id)}
                  aria-label={expanded ? 'Recolher detalhes' : 'Editar linha'}
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
                >
                  {expanded ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteRow(row)}
                  aria-label="Remover linha"
                  className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-danger"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {expanded && (
              <div className="mt-3 space-y-3 border-t border-border pt-3">
                {fields.map((field) => (
                  <div key={field.id} className="space-y-1">
                    <span className="text-xs font-medium text-text-muted">{field.name}</span>
                    <TableCellEditor
                      field={field}
                      value={row.values[field.id] ?? null}
                      onChange={(val) => onUpdateCell(row.id, field.id, val)}
                    />
                  </div>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
