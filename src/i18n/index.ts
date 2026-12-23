import ptBR from './locales/pt-BR.json';

export type Locale = 'pt-BR';

const dictionaries = {
  'pt-BR': ptBR,
} as const;

type Dictionary = typeof ptBR;

export function getDictionary(locale: Locale = 'pt-BR'): Dictionary {
  return dictionaries[locale];
}

export function formatMessage(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in params ? String(params[key]) : `{${key}}`,
  );
}
