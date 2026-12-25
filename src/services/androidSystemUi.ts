/**
 * Ponte segura entre a interface web e o `MainActivity.kt` no Android.
 * Resolve:
 *  - Área segura real (status bar, notch/recorte de câmera, barra de navegação)
 *  - Modo imersivo (ex.: leitura em paisagem)
 *  - Brilho nativo da janela (usado na Etapa 2 / Bloco D, já exposto com segurança)
 * Fora do Android, todas as funções são no-op seguras.
 */

interface LeitorAndroidBridge {
  getSafeAreaInsets?: () => string;
  setImmersiveMode?: (enabled: boolean) => void;
  setScreenBrightness?: (value: number) => void;
  restoreSystemBrightness?: () => void;
}

declare global {
  interface Window {
    __LeitorAndroidBridge?: LeitorAndroidBridge;
    __LEITOR_SET_SAFE_AREA__?: (top: number, bottom: number, left: number, right: number) => void;
  }
}

export interface SafeAreaInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function applySafeAreaInsets(insets: SafeAreaInsets): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement.style;
  const sanitize = (v: number) => (Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : 0);
  root.setProperty('--safe-top', `${sanitize(insets.top)}px`);
  root.setProperty('--safe-bottom', `${sanitize(insets.bottom)}px`);
  root.setProperty('--safe-left', `${sanitize(insets.left)}px`);
  root.setProperty('--safe-right', `${sanitize(insets.right)}px`);
}

function readBridgeInsets(): SafeAreaInsets | null {
  if (typeof window === 'undefined') return null;
  const raw = window.__LeitorAndroidBridge?.getSafeAreaInsets?.();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SafeAreaInsets>;
    if (
      typeof parsed.top === 'number' &&
      typeof parsed.bottom === 'number' &&
      typeof parsed.left === 'number' &&
      typeof parsed.right === 'number'
    ) {
      return {
        top: parsed.top,
        bottom: parsed.bottom,
        left: parsed.left,
        right: parsed.right,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function initAndroidSystemUi(): () => void {
  if (typeof window === 'undefined') return () => {};

  window.__LEITOR_SET_SAFE_AREA__ = (top: number, bottom: number, left: number, right: number) => {
    applySafeAreaInsets({ top, bottom, left, right });
  };

  const sync = () => {
    const insets = readBridgeInsets();
    if (insets) applySafeAreaInsets(insets);
  };

  sync();
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);

  return () => {
    window.removeEventListener('resize', sync);
    window.removeEventListener('orientationchange', sync);
  };
}

export function setAndroidImmersiveMode(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.__LeitorAndroidBridge?.setImmersiveMode?.(enabled);
  } catch {
    // No-op fora do Android
  }
}

export function setAndroidScreenBrightness(value: number): void {
  if (typeof window === 'undefined') return;
  try {
    const clamped = Math.max(0.01, Math.min(1, value));
    window.__LeitorAndroidBridge?.setScreenBrightness?.(clamped);
  } catch {
    // No-op fora do Android
  }
}

export function restoreAndroidScreenBrightness(): void {
  if (typeof window === 'undefined') return;
  try {
    window.__LeitorAndroidBridge?.restoreSystemBrightness?.();
  } catch {
    // No-op fora do Android
  }
}
