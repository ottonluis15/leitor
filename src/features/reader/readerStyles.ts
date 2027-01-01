import type { ThemePalette } from '@/styles/themes';
import type { ReaderPreferences } from '@/types/domain';

function fontStackFor(family: ReaderPreferences['fontFamily']): string {
  switch (family) {
    case 'literata':
      return "'LiterataEmbedded', 'Literata Variable', 'Literata', Georgia, serif";
    case 'inter':
      return "'InterEmbedded', 'Inter Variable', 'Inter', system-ui, sans-serif";
    case 'georgia':
      return 'Georgia, "Times New Roman", serif';
    case 'system':
      return 'system-ui, -apple-system, sans-serif';
  }
}

export function marginPxFor(size: ReaderPreferences['marginSize']): number {
  switch (size) {
    case 'small':
      return 20;
    case 'medium':
      return 48;
    case 'large':
      return 84;
  }
}

/**
 * Gera a folha de estilo CSS injetada nos capítulos do `<foliate-view>` (EPUB/MOBI/AZW3/FB2/TXT),
 * garantindo fontes embutidas 100% offline, tema ativo e preferências tipográficas.
 */
export function buildReflowCss(
  palette: ThemePalette,
  prefs: ReaderPreferences,
  origin = typeof window !== 'undefined' ? window.location.origin : '',
  doublePage = false,
): string {
  const fontFaceRules = origin
    ? `
@font-face {
  font-family: 'LiterataEmbedded';
  src: url('${origin}/fonts/literata-latin-wght-normal.woff2') format('woff2');
  font-weight: 200 900;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'LiterataEmbedded';
  src: url('${origin}/fonts/literata-latin-wght-italic.woff2') format('woff2');
  font-weight: 200 900;
  font-style: italic;
  font-display: swap;
}
@font-face {
  font-family: 'InterEmbedded';
  src: url('${origin}/fonts/inter-latin-wght-normal.woff2') format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
`
    : '';

  const stack = fontStackFor(prefs.fontFamily);
  const pad = doublePage ? Math.min(marginPxFor(prefs.marginSize), 24) : marginPxFor(prefs.marginSize);
  const weight = Math.max(300, Math.min(700, Math.round(prefs.fontWeight ?? 400)));
  const boldWeight = Math.min(900, weight + 200);

  return `
${fontFaceRules}
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  background: ${palette.bg} !important;
  color: ${palette.text} !important;
  font-family: ${stack} !important;
  font-size: ${prefs.fontSizePx}px !important;
  font-weight: ${weight} !important;
  line-height: ${prefs.lineHeight} !important;
  text-align: ${prefs.textAlign} !important;
}
body {
  padding-inline: ${pad}px !important;
  overflow-wrap: break-word;
  word-wrap: break-word;
}
table {
  max-width: 100% !important;
  overflow-wrap: break-word;
}
p, li, blockquote, dd, dt {
  font-family: inherit !important;
  font-weight: inherit !important;
  color: inherit !important;
  line-height: ${prefs.lineHeight} !important;
  text-align: ${prefs.textAlign} !important;
}
strong, b, h1, h2, h3, h4, h5, h6 {
  font-weight: ${boldWeight} !important;
}
a {
  color: ${palette.accentText} !important;
}
img, svg, video {
  max-width: 100% !important;
  max-height: 92vh !important;
  height: auto !important;
  object-fit: contain;
  break-inside: avoid;
}
`;
}
