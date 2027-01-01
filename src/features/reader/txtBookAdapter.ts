import type { TxtDocument } from '@/types/domain';

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildTxtChapterXhtml(
  title: string,
  paragraphs: string[],
  includeHeading = true,
): string {
  const body = paragraphs
    .map((p) => `<p>${escapeXml(p)}</p>`)
    .join('\n');
  const heading = includeHeading ? `<h1>${escapeXml(title)}</h1>\n  ` : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>${escapeXml(title)}</title>
  <style>
    body { margin: 0; padding: 0; }
    h1 { font-size: 1.35em; line-height: 1.3; margin: 0 0 1em 0; }
    p { margin: 0 0 0.85em 0; }
  </style>
</head>
<body>
  ${heading}${body}
</body>
</html>`;
}

export interface TxtFoliateBook {
  metadata: { title: string; author?: string; language: string };
  dir: 'ltr';
  toc: Array<{ label: string; href: string }>;
  sections: Array<{
    id: string;
    load: () => Promise<string>;
    unload: () => void;
    createDocument: () => Promise<Document>;
    size: number;
  }>;
  splitTOCHref: (href: string) => [string, string | null];
  getTOCFragment: (doc: Document, id: string) => Element | null;
  resolveHref: (href: string) => { index: number; anchor: (doc: Document) => Element } | null;
  destroy: () => void;
}

/**
 * Adapta um `TxtDocument` decodificado no Rust para a interface de livro do `<foliate-view>`,
 * herdando temas, fontes, espaçamento, margens, paginação, busca e progresso por CFI.
 */
export function createTxtFoliateBook(
  title: string,
  author: string | null,
  doc: TxtDocument,
): TxtFoliateBook {
  const blobUrls = new Map<string, string>();
  const parser = new DOMParser();

  const sections = doc.chapters.map((chapter, idx) => {
    const id = `txt-ch-${idx}`;
    const hasRealHeading = chapter.inToc ?? doc.hasToc !== false;
    const xhtml = buildTxtChapterXhtml(chapter.title, chapter.paragraphs, hasRealHeading);
    const size = xhtml.length;

    return {
      id,
      size,
      load: async () => {
        const existing = blobUrls.get(id);
        if (existing) return existing;
        const blob = new Blob([xhtml], { type: 'application/xhtml+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        blobUrls.set(id, url);
        return url;
      },
      unload: () => {
        const existing = blobUrls.get(id);
        if (existing) {
          URL.revokeObjectURL(existing);
          blobUrls.delete(id);
        }
      },
      createDocument: async () => parser.parseFromString(xhtml, 'application/xhtml+xml'),
    };
  });

  const toc = doc.chapters
    .map((chapter, idx) => ({ chapter, idx }))
    .filter(({ chapter }) => chapter.inToc ?? doc.hasToc !== false)
    .map(({ chapter, idx }) => ({
      label: chapter.title,
      href: `txt-ch-${idx}`,
    }));

  return {
    metadata: {
      title,
      author: author ?? undefined,
      language: 'pt-BR',
    },
    dir: 'ltr',
    toc,
    sections,
    splitTOCHref: (href: string) => {
      const [base, frag] = href.split('#');
      return [base ?? href, frag ?? null];
    },
    getTOCFragment: (dom: Document, id: string) => dom.getElementById(id),
    resolveHref: (href: string) => {
      const clean = href.split('#')[0] ?? href;
      const index = sections.findIndex((s) => s.id === clean);
      if (index === -1) return null;
      return {
        index,
        anchor: (dom: Document) => dom.body,
      };
    },
    destroy: () => {
      for (const url of blobUrls.values()) {
        URL.revokeObjectURL(url);
      }
      blobUrls.clear();
    },
  };
}
