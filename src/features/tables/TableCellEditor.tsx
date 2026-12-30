import {
  getContrastTextColor,
  safeHexColor,
  type ReadingCellValue,
  type ReadingFieldDefinition,
} from './tableModel';

interface TableCellEditorProps {
  field: ReadingFieldDefinition;
  value: ReadingCellValue;
  onChange: (nextValue: ReadingCellValue) => void;
  compact?: boolean;
}

export function TableCellEditor({
  field,
  value,
  onChange,
  compact = false,
}: TableCellEditorProps) {
  const inputBase = compact
    ? 'w-full rounded-[var(--radius-sm)] border border-transparent bg-transparent px-2 py-1.5 text-sm text-text transition-colors duration-150 hover:border-border focus:border-accent focus:bg-bg focus:outline-none'
    : 'w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-sm text-text transition-colors duration-150 focus:border-accent focus:outline-none';

  switch (field.type) {
    case 'text':
      return (
        <input
          type="text"
          value={String(value ?? '')}
          placeholder={field.id === 'title' ? 'Título da obra...' : 'Escrever...'}
          aria-label={field.name}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputBase} ${field.id === 'title' ? 'font-medium' : ''}`}
        />
      );

    case 'number':
      return (
        <input
          type="number"
          value={value === null || value === undefined || value === '' ? '' : String(value)}
          placeholder="0"
          aria-label={field.name}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
          className={`${inputBase} tabular-nums`}
        />
      );

    case 'date':
      return (
        <input
          type="date"
          value={String(value ?? '')}
          aria-label={field.name}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputBase} tabular-nums`}
        />
      );

    case 'checkbox':
      return (
        <label className="touch-target inline-flex cursor-pointer items-center justify-center px-2">
          <input
            type="checkbox"
            checked={Boolean(value)}
            aria-label={field.name}
            onChange={(e) => onChange(e.target.checked)}
            className="h-4 w-4 cursor-pointer accent-[var(--accent-solid)]"
          />
        </label>
      );

    case 'select': {
      const options = field.options ?? [];
      const selected = options.find((o) => o.id === String(value ?? ''));
      const pillBg = selected ? safeHexColor(selected.color) : undefined;
      const pillFg = pillBg ? getContrastTextColor(pillBg) : undefined;

      return (
        <select
          value={String(value ?? '')}
          aria-label={field.name}
          onChange={(e) => onChange(e.target.value)}
          style={
            selected && pillBg && pillFg
              ? {
                  backgroundColor: pillBg,
                  color: pillFg,
                  borderColor: 'transparent',
                }
              : undefined
          }
          className={`w-full cursor-pointer rounded-[var(--radius-sm)] border px-2.5 py-1.5 text-sm font-medium transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-accent/40 ${
            selected
              ? ''
              : 'border-transparent bg-transparent text-text-muted hover:border-border hover:bg-bg-subtle'
          }`}
        >
          <option value="" className="bg-bg text-text">
            Selecionar...
          </option>
          {options.map((opt) => (
            <option key={opt.id} value={opt.id} className="bg-bg text-text">
              {opt.label}
            </option>
          ))}
        </select>
      );
    }
  }
}
