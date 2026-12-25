import { describe, expect, it } from 'vitest';
import {
  detectBookDictionaryPair,
  extractLookupWord,
} from '../dictionaryLanguage';

describe('dictionaryLanguage (Item 21)', () => {
  it('detecta o par inicial pelo metadado de idioma do livro', () => {
    expect(detectBookDictionaryPair('en-US')).toBe('en-pt');
    expect(detectBookDictionaryPair('English')).toBe('en-pt');
    expect(detectBookDictionaryPair('es-ES')).toBe('es-pt');
    expect(detectBookDictionaryPair('Spanish')).toBe('es-pt');
    expect(detectBookDictionaryPair('pt-BR')).toBe('pt-en');
    expect(detectBookDictionaryPair(null)).toBe('en-pt');
  });

  it('limpa pontuação e aceita apenas palavras/expressões curtas', () => {
    expect(extractLookupWord('  "went," ')).toBe('went');
    expect(extractLookupWord('¡hicieron!')).toBe('hicieron');
    expect(extractLookupWord('in front of')).toBe('in front of');
    expect(extractLookupWord('uma frase muito longa com mais de três palavras')).toBeNull();
    expect(extractLookupWord('...')).toBeNull();
  });
});
