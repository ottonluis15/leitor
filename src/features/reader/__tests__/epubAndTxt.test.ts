// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { SectionProgress, TOCProgress } from '@foliate/progress.js';
import { EPUB } from '@foliate/epub.js';
import { computeReflowChapterProgress } from '../readerProgress';
import { buildReflowCss } from '../readerStyles';
import { buildTxtChapterXhtml, createTxtFoliateBook } from '../txtBookAdapter';
import { BUILTIN_THEMES } from '@/styles/themes';
import type { ReaderPreferences } from '@/types/domain';

const BASE_PREFS: ReaderPreferences = {
  flowMode: 'paginated',
  pageTurnAnimation: true,
  fontFamily: 'literata',
  fontSizePx: 18,
  fontWeight: 400,
  lineHeight: 1.6,
  marginSize: 'medium',
  textAlign: 'justify',
  defaultMangaRtl: true,
  brightness: 1,
  useSystemBrightness: true,
  lightTemperature: 0,
  pagesLoadedAtOnce: 3,
};

describe('EPUB, TXT e estabilidade de progresso (v0.7.0)', () => {
  it('SectionProgress aplica fallback uniforme quando todos os tamanhos são zero (sem NaN)', () => {
    const sp = new SectionProgress(
      [
        { size: 0, linear: 'yes' },
        { size: 0, linear: 'yes' },
        { size: 0, linear: 'yes' },
        { size: 0, linear: 'yes' },
      ],
      1500,
      1600,
    );
    const p = sp.getProgress(1, 0.5, 0);
    expect(Number.isFinite(p.fraction)).toBe(true);
    expect(p.fraction).toBeCloseTo(0.375, 4);
    expect(p.location.total).toBeGreaterThan(0);
    expect(sp.getSection(0.5)).toEqual([2, expect.any(Number)]);
  });

  it('TOCProgress normaliza caminhos codificados com decodeURI', async () => {
    const tp = new TOCProgress();
    await tp.init({
      toc: [{ label: 'Capítulo 1', href: 'Text/Cap%201.xhtml#inicio' }],
      ids: ['Text/Cap 1.xhtml'],
      splitHref: (href: string) => href.split('#'),
      getFragment: (doc: Document, id: string) => doc.getElementById(id),
    });
    expect(tp.getProgress(0, null)?.label).toBe('Capítulo 1');
  });

  it('computeReflowChapterProgress prioriza sectionFraction estável ao mudar fonte/orientação', () => {
    const smallFont = computeReflowChapterProgress({
      bookFraction: 0.4,
      sectionFraction: 0.5,
      sectionPages: { current: 1, total: 3 },
    });
    const largeFont = computeReflowChapterProgress({
      bookFraction: 0.4,
      sectionFraction: 0.5,
      sectionPages: { current: 4, total: 9 },
    });
    expect(smallFont).toBe(50);
    expect(largeFont).toBe(50);
  });

  it('buildReflowCss inclui box-sizing, limites de imagem e margens menores em página dupla', () => {
    const singleCss = buildReflowCss(BUILTIN_THEMES.dark, BASE_PREFS, 'http://tauri.localhost', false);
    const doubleCss = buildReflowCss(BUILTIN_THEMES.dark, BASE_PREFS, 'http://tauri.localhost', true);
    expect(singleCss).toContain('box-sizing: border-box');
    expect(singleCss).toContain('max-height: 92vh');
    expect(singleCss).toContain('overflow-wrap: break-word');
    expect(singleCss).toContain('padding-inline: 48px !important;');
    expect(doubleCss).toContain('padding-inline: 24px !important;');
  });

  it('EPUB faz fallback para toc.ncx quando nav.xhtml está vazio', async () => {
    const files: Record<string, string> = {
      'META-INF/container.xml': `<?xml version="1.0"?>
        <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <rootfiles>
            <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
          </rootfiles>
        </container>`,
      'OEBPS/content.opf': `<?xml version="1.0"?>
        <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:identifier id="uid">urn:uuid:12345678-1234-1234-1234-123456789abc</dc:identifier>
            <dc:title>Teste NCX</dc:title>
          </metadata>
          <manifest>
            <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
            <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
            <item id="ch1" href="ch%201.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine toc="ncx">
            <itemref idref="ch1"/>
          </spine>
        </package>`,
      'OEBPS/nav.xhtml': `<?xml version="1.0"?>
        <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
          <body><nav epub:type="toc"><ol></ol></nav></body>
        </html>`,
      'OEBPS/toc.ncx': `<?xml version="1.0"?>
        <ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
          <navMap>
            <navPoint id="n1" playOrder="1">
              <navLabel><text>Capítulo Um</text></navLabel>
              <content src="ch%201.xhtml#p1"/>
            </navPoint>
          </navMap>
        </ncx>`,
    };

    const epub = await new EPUB({
      loadText: async (name: string) => files[name] ?? null,
      loadBlob: async () => null,
      getSize: () => 1024,
    }).init();

    expect(epub.toc).toHaveLength(1);
    expect(epub.toc?.[0]?.label).toBe('Capítulo Um');
    const resolved = epub.resolveHref('OEBPS/ch%201.xhtml#p1');
    expect(resolved?.index).toBe(0);
    expect(epub.splitTOCHref('OEBPS/ch%201.xhtml#se%C3%A7%C3%A3o')).toEqual([
      'OEBPS/ch 1.xhtml',
      'seção',
    ]);
  });

  it('txtBookAdapter só inclui no TOC e como <h1> capítulos com inToc = true', () => {
    const book = createTxtFoliateBook('Ensaio', null, {
      encoding: 'UTF-8',
      hasToc: true,
      chapters: [
        { title: 'Início', paragraphs: ['Dedicatória'], inToc: false },
        { title: 'Capítulo 1', paragraphs: ['Texto real'], inToc: true },
      ],
    });
    expect(book.toc).toEqual([{ label: 'Capítulo 1', href: 'txt-ch-1' }]);
    expect(buildTxtChapterXhtml('Trecho 1', ['Parágrafo'], false)).not.toContain('<h1>');
    expect(buildTxtChapterXhtml('Capítulo 1', ['Parágrafo'], true)).toContain('<h1>Capítulo 1</h1>');
    book.destroy();
  });
});
