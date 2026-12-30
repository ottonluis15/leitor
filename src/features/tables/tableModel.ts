export type ReadingFieldType = 'text' | 'number' | 'date' | 'select' | 'checkbox';

export interface ReadingSelectOption {
  id: string;
  label: string;
  color: string;
}

export interface ReadingFieldDefinition {
  id: string;
  name: string;
  type: ReadingFieldType;
  locked?: boolean;
  options?: ReadingSelectOption[];
}

export type ReadingCellValue = string | number | boolean | null;

export interface ParsedReadingTableRow {
  id: string;
  tableId: string;
  bookId: string | null;
  rowOrder: number;
  values: Record<string, ReadingCellValue>;
  editedFields: string[];
  createdAt: number;
  updatedAt: number;
}

export interface TableSortConfig {
  fieldId: string;
  direction: 'asc' | 'desc';
}

export const READING_FIELD_TYPE_LABELS: Record<ReadingFieldType, string> = {
  text: 'Texto',
  number: 'Número',
  date: 'Data',
  select: 'Seleção',
  checkbox: 'Caixa de marcar',
};

export const SELECT_PRESET_COLORS = [
  '#64748B',
  '#2563EB',
  '#0284C7',
  '#16A34A',
  '#9333EA',
  '#C2683C',
  '#D97706',
  '#DC2626',
  '#DB2777',
];

export const DEFAULT_READING_FIELDS: ReadingFieldDefinition[] = [
  { id: 'title', name: 'Título', type: 'text', locked: true },
  {
    id: 'status',
    name: 'Status de leitura',
    type: 'select',
    options: [
      { id: 'want', label: 'Quero ler', color: '#64748B' },
      { id: 'reading', label: 'Lendo', color: '#2563EB' },
      { id: 'finished', label: 'Lido', color: '#16A34A' },
      { id: 'paused', label: 'Pausado', color: '#D97706' },
      { id: 'dropped', label: 'Abandonado', color: '#DC2626' },
    ],
  },
  {
    id: 'media_type',
    name: 'Tipo',
    type: 'select',
    options: [
      { id: 'manga', label: 'Mangá', color: '#9333EA' },
      { id: 'comic', label: 'HQ', color: '#0284C7' },
      { id: 'book', label: 'Livro', color: '#C2683C' },
    ],
  },
  { id: 'notes', name: 'Observação', type: 'text' },
];

export function createLocalId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function safeHexColor(raw: string | undefined, fallback = '#64748B'): string {
  if (!raw) return fallback;
  const cleaned = raw.trim();
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cleaned) ? cleaned : fallback;
}

/** Decide cor de texto com contraste adequado (WCAG AA) sobre fundo hexadecimal. */
export function getContrastTextColor(hex: string): string {
  const clean = safeHexColor(hex).replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.6 ? '#141414' : '#FFFFFF';
}

export function getDefaultCellValue(field: ReadingFieldDefinition): ReadingCellValue {
  if (field.type === 'checkbox') return false;
  return '';
}

export function parseFieldsJson(raw: string): ReadingFieldDefinition[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (item): item is ReadingFieldDefinition =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ReadingFieldDefinition).id === 'string' &&
          typeof (item as ReadingFieldDefinition).name === 'string' &&
          typeof (item as ReadingFieldDefinition).type === 'string',
      );
    }
  } catch {
    // fallback abaixo
  }
  return DEFAULT_READING_FIELDS;
}

export function parseRowValuesJson(raw: string): Record<string, ReadingCellValue> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, ReadingCellValue>;
    }
  } catch {
    // fallback
  }
  return {};
}

export function parseEditedFieldsJson(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    // fallback
  }
  return [];
}

/** Reordena colunas arrastando um campo para a posição de outro. */
export function reorderFields(
  fields: ReadingFieldDefinition[],
  fromId: string,
  toId: string,
): ReadingFieldDefinition[] {
  if (fromId === toId) return fields;
  const fromIdx = fields.findIndex((f) => f.id === fromId);
  const toIdx = fields.findIndex((f) => f.id === toId);
  if (fromIdx < 0 || toIdx < 0) return fields;
  const next = [...fields];
  const [moved] = next.splice(fromIdx, 1);
  if (!moved) return fields;
  next.splice(toIdx, 0, moved);
  return next;
}

/** Move uma coluna um passo à esquerda (`-1`) ou à direita (`+1`). */
export function moveFieldByOffset(
  fields: ReadingFieldDefinition[],
  fieldId: string,
  offset: -1 | 1,
): ReadingFieldDefinition[] {
  const idx = fields.findIndex((f) => f.id === fieldId);
  const targetIdx = idx + offset;
  if (idx < 0 || targetIdx < 0 || targetIdx >= fields.length) return fields;
  const next = [...fields];
  const [moved] = next.splice(idx, 1);
  if (!moved) return fields;
  next.splice(targetIdx, 0, moved);
  return next;
}

/**
 * Filtra linhas por busca global em todas as células (incluindo rótulos de opções `select`)
 * e por filtros ativos de colunas de seleção.
 */
export function filterReadingRows(
  rows: ParsedReadingTableRow[],
  fields: ReadingFieldDefinition[],
  searchQuery: string,
  selectFilters: Record<string, string>,
): ParsedReadingTableRow[] {
  const needle = searchQuery.trim().toLowerCase();

  return rows.filter((row) => {
    for (const [fieldId, optionId] of Object.entries(selectFilters)) {
      if (!optionId) continue;
      if (String(row.values[fieldId] ?? '') !== optionId) {
        return false;
      }
    }

    if (!needle) return true;

    for (const field of fields) {
      const val = row.values[field.id];
      if (val === null || val === undefined || val === '') continue;
      if (field.type === 'select') {
        const label = field.options?.find((o) => o.id === String(val))?.label ?? '';
        if (label.toLowerCase().includes(needle)) return true;
      } else if (field.type === 'checkbox') {
        const label = val ? 'sim marcado' : 'não';
        if (label.includes(needle)) return true;
      } else if (String(val).toLowerCase().includes(needle)) {
        return true;
      }
    }
    return false;
  });
}

/** Ordena linhas mantendo células vazias no final para todos os 5 tipos de campo. */
export function sortReadingRows(
  rows: ParsedReadingTableRow[],
  fields: ReadingFieldDefinition[],
  sort: TableSortConfig | null,
): ParsedReadingTableRow[] {
  if (!sort) return rows;
  const field = fields.find((f) => f.id === sort.fieldId);
  if (!field) return rows;

  const dir = sort.direction === 'asc' ? 1 : -1;

  return [...rows].sort((a, b) => {
    const rawA = a.values[field.id];
    const rawB = b.values[field.id];

    const emptyA = rawA === null || rawA === undefined || rawA === '';
    const emptyB = rawB === null || rawB === undefined || rawB === '';
    if (emptyA && emptyB) return 0;
    if (emptyA) return 1;
    if (emptyB) return -1;

    if (field.type === 'number') {
      const na = Number(rawA);
      const nb = Number(rawB);
      if (Number.isNaN(na) && Number.isNaN(nb)) return 0;
      if (Number.isNaN(na)) return 1;
      if (Number.isNaN(nb)) return -1;
      return (na - nb) * dir;
    }

    if (field.type === 'date') {
      return String(rawA).localeCompare(String(rawB)) * dir;
    }

    if (field.type === 'checkbox') {
      return ((rawA ? 1 : 0) - (rawB ? 1 : 0)) * dir;
    }

    if (field.type === 'select') {
      const labelA = field.options?.find((o) => o.id === String(rawA))?.label ?? String(rawA);
      const labelB = field.options?.find((o) => o.id === String(rawB))?.label ?? String(rawB);
      return labelA.localeCompare(labelB, 'pt-BR', { sensitivity: 'base' }) * dir;
    }

    return String(rawA).localeCompare(String(rawB), 'pt-BR', { sensitivity: 'base' }) * dir;
  });
}

export function resolveTitleField(fields: ReadingFieldDefinition[]): ReadingFieldDefinition | null {
  return (
    fields.find((f) => f.id === 'title') ??
    fields.find((f) => f.type === 'text') ??
    fields[0] ??
    null
  );
}
