import { buildTxtChapterXhtml, createTxtFoliateBook } from './txtBookAdapter';

describe('txtBookAdapter', () => {
  it('escapa HTML malicioso dentro de arquivos TXT ao gerar XHTML', () => {
    const xhtml = buildTxtChapterXhtml('Capítulo <1>', [
      'Texto normal & <script>alert(1)</script> "seguro".',
    ]);
    expect(xhtml).not.toContain('<script>');
    expect(xhtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(xhtml).toContain('Capítulo &lt;1&gt;');
    expect(xhtml).toContain('&amp;');
  });

  it('expõe interface foliate-js compatível com TOC e navegação por capítulo', async () => {
    const book = createTxtFoliateBook('Meu TXT', 'Autor', {
      encoding: 'UTF-8',
      chapters: [
        { title: 'Cap 1', paragraphs: ['Linha 1'] },
        { title: 'Cap 2', paragraphs: ['Linha 2'] },
      ],
    });

    expect(book.sections).toHaveLength(2);
    expect(book.toc[1]?.label).toBe('Cap 2');
    expect(book.resolveHref('txt-ch-1')?.index).toBe(1);
    expect(book.resolveHref('inexistente')).toBeNull();

    const dom = await book.sections[0]!.createDocument();
    expect(dom.querySelector('h1')?.textContent).toBe('Cap 1');
    expect(dom.querySelector('p')?.textContent).toBe('Linha 1');
    book.destroy();
  });
});
