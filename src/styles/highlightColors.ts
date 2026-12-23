import type { HighlightColorId } from '@/types/domain';

export interface HighlightColorToken {
  id: HighlightColorId;
  label: string;
  solid: string;
  soft: string;
}

export const HIGHLIGHT_COLORS: HighlightColorToken[] = [
  { id: 'amber', label: 'Âmbar', solid: '#D99B26', soft: 'rgba(217, 155, 38, 0.32)' },
  { id: 'sage', label: 'Verde-sálvia', solid: '#4F9E6E', soft: 'rgba(79, 158, 110, 0.30)' },
  { id: 'sky', label: 'Azul-céu', solid: '#3E84C9', soft: 'rgba(62, 132, 201, 0.28)' },
  { id: 'rose', label: 'Rosa', solid: '#C95A6E', soft: 'rgba(201, 90, 110, 0.28)' },
  { id: 'lavender', label: 'Lavanda', solid: '#8966C4', soft: 'rgba(137, 102, 196, 0.28)' },
];

export function getHighlightColor(id: string): HighlightColorToken {
  return HIGHLIGHT_COLORS.find((c) => c.id === id) ?? HIGHLIGHT_COLORS[0]!;
}
