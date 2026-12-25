export interface ComfortOverlayInput {
  brightness: number; // 0.15 .. 1.0
  lightTemperature: number; // -100 (fria) .. 0 (neutra) .. +100 (quente)
  isAndroid: boolean;
  isOled: boolean;
}

export interface ComfortOverlayStyles {
  /** Opacidade da camada de escurecimento no desktop (0 no Android, onde o brilho é nativo). */
  dimOpacity: number;
  /** Cor RGBA da camada de temperatura de luz ou null quando neutra. */
  tempOverlayColor: string | null;
}

export function fontWeightLabel(weight: number): string {
  if (weight <= 325) return 'Leve';
  if (weight <= 425) return 'Normal';
  if (weight <= 525) return 'Médio';
  if (weight <= 625) return 'Seminegrito';
  return 'Negrito';
}

export function temperatureLabel(temp: number): string {
  if (temp <= -60) return 'Bem fria';
  if (temp <= -15) return 'Fria';
  if (temp < 15) return 'Neutra';
  if (temp < 60) return 'Quente';
  return 'Bem quente';
}

/**
 * Calcula overlays não-destrutivos de conforto visual:
 * - Brilho: no Android usa janela nativa (MainActivity.kt); no desktop usa escurecimento suave.
 * - Temperatura de luz: filtro âmbar quente ou azulado frio preservando contraste WCAG AA.
 */
export function computeComfortOverlays({
  brightness,
  lightTemperature,
  isAndroid,
  isOled,
}: ComfortOverlayInput): ComfortOverlayStyles {
  const safeBrightness = Math.max(0.15, Math.min(1, Number.isFinite(brightness) ? brightness : 1));
  const safeTemp = Math.max(-100, Math.min(100, Number.isFinite(lightTemperature) ? lightTemperature : 0));

  const dimOpacity = isAndroid ? 0 : Math.max(0, Math.min(0.76, (1 - safeBrightness) * 0.85));

  let tempOverlayColor: string | null = null;
  if (safeTemp > 2) {
    const strength = safeTemp / 100;
    const maxAlpha = isOled ? 0.18 : 0.26;
    const alpha = Math.round(strength * maxAlpha * 1000) / 1000;
    tempOverlayColor = `rgba(255, 166, 72, ${alpha})`;
  } else if (safeTemp < -2) {
    const strength = Math.abs(safeTemp) / 100;
    const maxAlpha = 0.18;
    const alpha = Math.round(strength * maxAlpha * 1000) / 1000;
    tempOverlayColor = `rgba(142, 198, 255, ${alpha})`;
  }

  return { dimOpacity, tempOverlayColor };
}
