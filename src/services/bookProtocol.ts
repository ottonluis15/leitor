import type { CoverSize } from '@/types/domain';

export type BookPlatform = 'windows' | 'android' | 'macos' | 'ios' | 'linux';

/** Detecta a plataforma atual via userAgent para montar a URL do protocolo customizado Tauri 2. */
export function detectBookPlatform(userAgent = navigator.userAgent): BookPlatform {
  const ua = userAgent.toLowerCase();
  if (ua.includes('android')) return 'android';
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) return 'ios';
  if (ua.includes('windows')) return 'windows';
  if (ua.includes('mac os') || ua.includes('macintosh')) return 'macos';
  return 'linux';
}

/**
 * No Tauri 2:
 * - Windows e Android mapeiam esquemas customizados para `http://<scheme>.localhost`.
 * - macOS, iOS e Linux usam `<scheme>://localhost`.
 */
export function getBookProtocolBase(platform: BookPlatform = detectBookPlatform()): string {
  if (platform === 'windows' || platform === 'android') {
    return 'http://book.localhost';
  }
  return 'book://localhost';
}

export function encodeBookPath(relativePath: string): string {
  return relativePath
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function buildRawBookUrl(bookId: string, platform?: BookPlatform): string {
  return `${getBookProtocolBase(platform)}/raw/${encodeURIComponent(bookId)}`;
}

export function buildEpubEntryUrl(
  bookId: string,
  entryPath: string,
  platform?: BookPlatform,
): string {
  return `${getBookProtocolBase(platform)}/epub/${encodeURIComponent(bookId)}/${encodeBookPath(entryPath)}`;
}

export function buildComicPageUrl(
  bookId: string,
  pageIndex: number,
  platform?: BookPlatform,
): string {
  return `${getBookProtocolBase(platform)}/page/${encodeURIComponent(bookId)}/${pageIndex}`;
}

export function buildComicThumbUrl(
  bookId: string,
  pageIndex: number,
  platform?: BookPlatform,
): string {
  return `${getBookProtocolBase(platform)}/thumb/${encodeURIComponent(bookId)}/${pageIndex}`;
}

export function buildCoverUrl(
  bookId: string,
  size: CoverSize = 'thumb',
  platform?: BookPlatform,
  version?: string | null,
): string {
  const base = `${getBookProtocolBase(platform)}/cover/${encodeURIComponent(bookId)}/${size}`;
  return version ? `${base}?v=${encodeURIComponent(version)}` : base;
}
