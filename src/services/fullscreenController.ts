import { detectBookPlatform } from '@/services/bookProtocol';
import { setAndroidImmersiveMode } from '@/services/androidSystemUi';

let androidImmersiveState = false;

/**
 * Consulta o estado atual de tela cheia (Desktop Tauri / Fullscreen API / Android imersivo).
 */
export async function getAppFullscreen(): Promise<boolean> {
  if (detectBookPlatform() === 'android') {
    return androidImmersiveState;
  }

  try {
    const tauriWindow = await import('@tauri-apps/api/window');
    if (typeof tauriWindow.getCurrentWindow === 'function') {
      return await tauriWindow.getCurrentWindow().isFullscreen();
    }
  } catch {
    // Fallback web fora do Tauri
  }

  return Boolean(typeof document !== 'undefined' && document.fullscreenElement);
}

/**
 * Define explicitamente o modo tela cheia / imersivo em Desktop e Android.
 */
export async function setAppFullscreen(enabled: boolean): Promise<boolean> {
  if (detectBookPlatform() === 'android') {
    androidImmersiveState = enabled;
    setAndroidImmersiveMode(enabled);
    return enabled;
  }

  try {
    const tauriWindow = await import('@tauri-apps/api/window');
    if (typeof tauriWindow.getCurrentWindow === 'function') {
      const win = tauriWindow.getCurrentWindow();
      await win.setFullscreen(enabled);
      return enabled;
    }
  } catch {
    // Fallback web fora do Tauri
  }

  try {
    if (enabled) {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      }
      return true;
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen?.();
    }
    return false;
  } catch {
    return Boolean(typeof document !== 'undefined' && document.fullscreenElement);
  }
}

/**
 * Alterna tela cheia / modo imersivo.
 */
export async function toggleAppFullscreen(): Promise<boolean> {
  const current = await getAppFullscreen();
  return setAppFullscreen(!current);
}
