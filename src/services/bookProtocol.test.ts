import {
  buildComicPageUrl,
  buildComicThumbUrl,
  buildCoverUrl,
  buildEpubEntryUrl,
  buildRawBookUrl,
  getBookProtocolBase,
} from './bookProtocol';

describe('bookProtocol', () => {
  it('usa http://book.localhost no Windows e Android', () => {
    expect(getBookProtocolBase('windows')).toBe('http://book.localhost');
    expect(getBookProtocolBase('android')).toBe('http://book.localhost');
  });

  it('usa book://localhost no macOS, iOS e Linux', () => {
    expect(getBookProtocolBase('macos')).toBe('book://localhost');
    expect(getBookProtocolBase('ios')).toBe('book://localhost');
    expect(getBookProtocolBase('linux')).toBe('book://localhost');
  });

  it('monta URLs seguras com encoding de segmentos e capas WebP', () => {
    expect(buildRawBookUrl('abc-123', 'windows')).toBe('http://book.localhost/raw/abc-123');
    expect(buildEpubEntryUrl('abc-123', 'OEBPS/Capítulo 1.xhtml', 'windows')).toBe(
      'http://book.localhost/epub/abc-123/OEBPS/Cap%C3%ADtulo%201.xhtml',
    );
    expect(buildComicPageUrl('abc-123', 7, 'ios')).toBe('book://localhost/page/abc-123/7');
    expect(buildComicThumbUrl('abc-123', 7, 'android')).toBe('http://book.localhost/thumb/abc-123/7');
    expect(buildCoverUrl('abc-123', 'thumb', 'windows')).toBe(
      'http://book.localhost/cover/abc-123/thumb',
    );
    expect(buildCoverUrl('abc-123', 'detail', 'linux')).toBe(
      'book://localhost/cover/abc-123/detail',
    );
  });
});
