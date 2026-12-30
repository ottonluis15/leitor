import { useState, type FormEvent } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import {
  createLocalId,
  READING_FIELD_TYPE_LABELS,
  safeHexColor,
  SELECT_PRESET_COLORS,
  type ReadingFieldDefinition,
  type ReadingFieldType,
  type ReadingSelectOption,
} from './tableModel';

interface TableNameModalProps {
  open: boolean;
  title: string;
  initialName?: string;
  submitLabel: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}

export function TableNameModal({
  open,
  title,
  initialName = '',
  submitLabel,
  onSubmit,
  onClose,
}: TableNameModalProps) {
  const [name, setName] = useState(initialName);
  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-text">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-text-muted">Nome da tabela</span>
            <input
              type="text"
              autoFocus
              value={name}
              placeholder="Ex.: Leituras 2026, Mangás favoritos..."
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2.5 text-sm text-text focus:border-accent focus:outline-none"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="touch-target rounded-[var(--radius-sm)] px-4 text-sm text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 text-sm font-medium text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AddFieldModalProps {
  open: boolean;
  onAdd: (field: ReadingFieldDefinition) => void;
  onClose: () => void;
}

export function AddFieldModal({ open, onAdd, onClose }: AddFieldModalProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ReadingFieldType>('text');

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const field: ReadingFieldDefinition = {
      id: createLocalId('fld'),
      name: trimmed,
      type,
      options:
        type === 'select'
          ? [
              { id: createLocalId('opt'), label: 'Opção 1', color: '#2563EB' },
              { id: createLocalId('opt'), label: 'Opção 2', color: '#16A34A' },
            ]
          : undefined,
    };
    onAdd(field);
    setName('');
    setType('text');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-text">Novo campo</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-text-muted">Nome do campo</span>
            <input
              type="text"
              autoFocus
              value={name}
              placeholder="Ex.: Volume, Nota, Data de conclusão..."
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2.5 text-sm text-text focus:border-accent focus:outline-none"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-text-muted">Tipo</span>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as ReadingFieldType)}
              className="w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2.5 text-sm text-text focus:border-accent focus:outline-none"
            >
              {(Object.keys(READING_FIELD_TYPE_LABELS) as ReadingFieldType[]).map((t) => (
                <option key={t} value={t}>
                  {READING_FIELD_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="touch-target rounded-[var(--radius-sm)] px-4 text-sm text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 text-sm font-medium text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
            >
              Adicionar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface FieldOptionsModalProps {
  field: ReadingFieldDefinition | null;
  onUpdateOptions: (fieldId: string, nextOptions: ReadingSelectOption[]) => void;
  onClose: () => void;
}

export function FieldOptionsModal({
  field,
  onUpdateOptions,
  onClose,
}: FieldOptionsModalProps) {
  const [newLabel, setNewLabel] = useState('');
  const [newColor, setNewColor] = useState(SELECT_PRESET_COLORS[1]!);

  if (!field) return null;
  const options = field.options ?? [];

  const handleAddOption = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    onUpdateOptions(field.id, [
      ...options,
      { id: createLocalId('opt'), label: trimmed, color: safeHexColor(newColor) },
    ]);
    setNewLabel('');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-text">Opções de “{field.name}”</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 max-h-64 space-y-2 overflow-y-auto pr-1">
          {options.map((opt) => (
            <div key={opt.id} className="flex items-center gap-2">
              <input
                type="color"
                value={safeHexColor(opt.color)}
                aria-label={`Cor de ${opt.label}`}
                onChange={(e) =>
                  onUpdateOptions(
                    field.id,
                    options.map((o) => (o.id === opt.id ? { ...o, color: e.target.value } : o)),
                  )
                }
                className="h-9 w-9 shrink-0 cursor-pointer rounded-[var(--radius-sm)] border border-border bg-bg p-0.5"
              />
              <input
                type="text"
                value={opt.label}
                aria-label="Rótulo da opção"
                onChange={(e) =>
                  onUpdateOptions(
                    field.id,
                    options.map((o) => (o.id === opt.id ? { ...o, label: e.target.value } : o)),
                  )
                }
                className="min-w-0 flex-1 rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                aria-label={`Remover ${opt.label}`}
                onClick={() =>
                  onUpdateOptions(
                    field.id,
                    options.filter((o) => o.id !== opt.id),
                  )
                }
                className="touch-target inline-flex shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-danger"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>

        <form onSubmit={handleAddOption} className="mt-4 flex items-center gap-2 border-t border-border pt-4">
          <input
            type="color"
            value={newColor}
            aria-label="Cor da nova opção"
            onChange={(e) => setNewColor(e.target.value)}
            className="h-9 w-9 shrink-0 cursor-pointer rounded-[var(--radius-sm)] border border-border bg-bg p-0.5"
          />
          <input
            type="text"
            value={newLabel}
            placeholder="Nova opção..."
            onChange={(e) => setNewLabel(e.target.value)}
            className="min-w-0 flex-1 rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-sm text-text focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={!newLabel.trim()}
            className="touch-target inline-flex shrink-0 items-center gap-1 rounded-[var(--radius-sm)] bg-accent-solid px-3 text-sm font-medium text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Criar
          </button>
        </form>
      </div>
    </div>
  );
}
