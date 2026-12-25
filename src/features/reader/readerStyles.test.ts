import { BUILTIN_THEMES } from '@/styles/themes';
import { DEFAULT_READER_PREFS } from '@/state/useAppStore';
import { buildReflowCss, marginPxFor } from './readerStyles';

describe('readerStyles', () => {
  it('injeta cores do tema, fontes offline e tipografia no CSS do leitor refluível', () => {
    const css = buildReflowCss(
      BUILTIN_THEMES.oled,
      {
        ...DEFAULT_READER_PREFS,
        fontFamily: 'literata',
        fontSizePx: 22,
        fontWeight: 500,
        lineHeight: 1.8,
        marginSize: 'large',
        textAlign: 'justify',
      },
      'http://localhost:1420',
    );

    expect(css).toContain('background: #000000');
    expect(css).toContain('color: #CFCFCF');
    expect(css).toContain('font-size: 22px');
    expect(css).toContain('font-weight: 500');
    expect(css).toContain('line-height: 1.8');
    expect(css).toContain('text-align: justify');
    expect(css).toContain('literata-latin-wght-normal.woff2');
    expect(css).toContain(`padding-inline: ${marginPxFor('large')}px`);
  });
});
