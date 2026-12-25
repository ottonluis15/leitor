import type { DictionaryPairId } from '@/types/domain';

export const DICTIONARY_PAIR_LABELS: Record<DictionaryPairId, string> = {
  'en-pt': 'EN → PT',
  'pt-en': 'PT → EN',
  'en-es': 'EN → ES',
  'es-en': 'ES → EN',
  'pt-es': 'PT → ES',
  'es-pt': 'ES → PT',
};

export const ALL_DICTIONARY_PAIRS: DictionaryPairId[] = [
  'en-pt',
  'pt-en',
  'en-es',
  'es-en',
  'pt-es',
  'es-pt',
];

/**
 * Sugere o par de dicionário inicial a partir do metadado `language` do livro.
 * O usuário pode trocar manualmente a qualquer momento e a escolha é lembrada por livro.
 */
export function detectBookDictionaryPair(language: string | null | undefined): DictionaryPairId {
  const norm = (language ?? '').trim().toLowerCase();
  if (norm.startsWith('en') || norm.includes('english') || norm.includes('ingl')) {
    return 'en-pt';
  }
  if (norm.startsWith('es') || norm.includes('spa') || norm.includes('españ') || norm.includes('espanh')) {
    return 'es-pt';
  }
  if (norm.startsWith('pt') || norm.includes('por') || norm.includes('portug')) {
    return 'pt-en';
  }
  return 'en-pt';
}

/**
 * Extrai palavra ou expressão curta selecionada (limpando pontuação das bordas).
 */
export function extractLookupWord(rawSelection: string): string | null {
  const cleaned = rawSelection
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!cleaned || cleaned.length > 48) return null;
  if (cleaned.split(' ').length > 3) return null;
  return cleaned;
}

export function formatDictBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
