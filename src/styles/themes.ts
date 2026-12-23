export type ThemeId = 'light' | 'cream' | 'dark' | 'oled' | 'custom';

export interface ThemePalette {
  id: ThemeId;
  bg: string;
  bgElevated: string;
  bgSubtle: string;
  text: string;
  textMuted: string;
  border: string;
  accent: string;
  accentText: string;
  accentSolid: string;
  onAccent: string;
  danger: string;
  success: string;
  warning: string;
  focusRing: string;
}

export interface CustomThemeInput {
  bg: string;
  text: string;
  accent: string;
}

export const BUILTIN_THEMES: Record<Exclude<ThemeId, 'custom'>, ThemePalette> = {
  light: {
    id: 'light',
    bg: '#FFFFFF',
    bgElevated: '#F7F7F6',
    bgSubtle: '#EFEEEC',
    text: '#1A1A1A',
    textMuted: '#595959',
    border: '#E0DFDC',
    accent: '#C2683C',
    accentText: '#A34E24',
    accentSolid: '#A85127',
    onAccent: '#FFFFFF',
    danger: '#B42318',
    success: '#067647',
    warning: '#9A5B13',
    focusRing: '#A34E24',
  },
  cream: {
    id: 'cream',
    bg: '#F6EFDF',
    bgElevated: '#EFE6D1',
    bgSubtle: '#E6DAC0',
    text: '#3B3226',
    textMuted: '#635644',
    border: '#D5C7AC',
    accent: '#B85D32',
    accentText: '#8C401B',
    accentSolid: '#9A4820',
    onAccent: '#FFFFFF',
    danger: '#9E2A20',
    success: '#1D6B42',
    warning: '#87510C',
    focusRing: '#8C401B',
  },
  dark: {
    id: 'dark',
    bg: '#1E1F22',
    bgElevated: '#282A2E',
    bgSubtle: '#32353B',
    text: '#E3E3E3',
    textMuted: '#B0B3B8',
    border: '#3C3F46',
    accent: '#D47A4E',
    accentText: '#E5946B',
    accentSolid: '#C2683C',
    onAccent: '#141414',
    danger: '#F97066',
    success: '#47CD89',
    warning: '#FEC84B',
    focusRing: '#E5946B',
  },
  oled: {
    id: 'oled',
    bg: '#000000',
    bgElevated: '#121212',
    bgSubtle: '#1D1D1D',
    text: '#CFCFCF',
    textMuted: '#9E9E9E',
    border: '#2E2E2E',
    accent: '#D87E52',
    accentText: '#EA986E',
    accentSolid: '#D47A4E',
    onAccent: '#0D0D0D',
    danger: '#F97066',
    success: '#47CD89',
    warning: '#FEC84B',
    focusRing: '#EA986E',
  },
};

function parseHexColor(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace('#', '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const r = parseInt((clean[0] ?? '0') + (clean[0] ?? '0'), 16);
    const g = parseInt((clean[1] ?? '0') + (clean[1] ?? '0'), 16);
    const b = parseInt((clean[2] ?? '0') + (clean[2] ?? '0'), 16);
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [r, g, b];
  }
  return null;
}

function channelToLinear(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb;
  return 0.2126 * channelToLinear(r) + 0.7152 * channelToLinear(g) + 0.0722 * channelToLinear(b);
}

/** Calcula razão de contraste WCAG 2.1 entre duas cores hexadecimais (1:1 a 21:1). */
export function computeContrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function meetsWcagAA(foreground: string, background: string, isLargeText = false): boolean {
  const minRatio = isLargeText ? 3.0 : 4.5;
  return computeContrastRatio(foreground, background) >= minRatio;
}

function mixHex(a: string, b: string, weightB: number): string {
  const ca = parseHexColor(a) ?? [255, 255, 255];
  const cb = parseHexColor(b) ?? [0, 0, 0];
  const w = Math.max(0, Math.min(1, weightB));
  const toHex = (v: number) =>
    Math.round(v)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(ca[0] * (1 - w) + cb[0] * w)}${toHex(ca[1] * (1 - w) + cb[1] * w)}${toHex(ca[2] * (1 - w) + cb[2] * w)}`;
}

/** Deriva uma paleta completa acessível para tema personalizado. */
export function buildCustomTheme(input: CustomThemeInput): ThemePalette {
  const bgLum = relativeLuminance(input.bg);
  const isDark = bgLum < 0.25;
  const onAccent =
    computeContrastRatio('#FFFFFF', input.accent) >= computeContrastRatio('#111111', input.accent)
      ? '#FFFFFF'
      : '#111111';

  return {
    id: 'custom',
    bg: input.bg,
    bgElevated: mixHex(input.bg, isDark ? '#FFFFFF' : '#000000', isDark ? 0.06 : 0.03),
    bgSubtle: mixHex(input.bg, isDark ? '#FFFFFF' : '#000000', isDark ? 0.12 : 0.07),
    text: input.text,
    textMuted: mixHex(input.text, input.bg, 0.3),
    border: mixHex(input.bg, input.text, 0.18),
    accent: input.accent,
    accentText: meetsWcagAA(input.accent, input.bg)
      ? input.accent
      : mixHex(input.accent, isDark ? '#FFFFFF' : '#000000', 0.28),
    accentSolid: input.accent,
    onAccent,
    danger: isDark ? '#F97066' : '#B42318',
    success: isDark ? '#47CD89' : '#067647',
    warning: isDark ? '#FEC84B' : '#9A5B13',
    focusRing: input.accent,
  };
}

export function applyThemePalette(palette: ThemePalette): void {
  const root = document.documentElement;
  root.dataset.theme = palette.id;
  root.style.setProperty('--bg', palette.bg);
  root.style.setProperty('--bg-elevated', palette.bgElevated);
  root.style.setProperty('--bg-subtle', palette.bgSubtle);
  root.style.setProperty('--text', palette.text);
  root.style.setProperty('--text-muted', palette.textMuted);
  root.style.setProperty('--border', palette.border);
  root.style.setProperty('--accent', palette.accent);
  root.style.setProperty('--accent-text', palette.accentText);
  root.style.setProperty('--accent-solid', palette.accentSolid);
  root.style.setProperty('--on-accent', palette.onAccent);
  root.style.setProperty('--danger', palette.danger);
  root.style.setProperty('--success', palette.success);
  root.style.setProperty('--warning', palette.warning);
  root.style.setProperty('--focus-ring', palette.focusRing);
}
