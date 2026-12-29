import { describe, expect, it, vi } from 'vitest';
import { resolvePdfByteLength } from '../pdfLoaderUtils';

describe('resolvePdfByteLength (Item 1)', () => {
  it('prefere X-Leitor-File-Size quando disponível no HEAD', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(null, {
        status: 200,
        headers: { 'x-leitor-file-size': '123456', 'content-length': '0' },
      }),
    ) as unknown as typeof fetch;
    await expect(resolvePdfByteLength('http://book.localhost/raw/1', 0, mockFetch)).resolves.toBe(
      123456,
    );
  });

  it('usa fallback Range bytes=0-0 quando HEAD devolve Content-Length: 0 (Android WebView)', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 200, headers: { 'content-length': '0' } }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([0x25]), {
          status: 206,
          headers: { 'content-range': 'bytes 0-0/987654' },
        }),
      ) as unknown as typeof fetch;

    await expect(resolvePdfByteLength('http://book.localhost/raw/2', 0, mockFetch)).resolves.toBe(
      987654,
    );
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('rejeita explicitamente PDF vazio (422) ou 0 bytes com mensagem clara', async () => {
    const mock422 = vi.fn(async () => new Response('empty', { status: 422 })) as unknown as typeof fetch;
    await expect(resolvePdfByteLength('http://book.localhost/raw/3', 5000, mock422)).rejects.toThrow(
      /vazio \(0 bytes\)/,
    );

    const mockZero = vi.fn(async () =>
      new Response(null, { status: 200, headers: { 'content-length': '0' } }),
    ) as unknown as typeof fetch;
    await expect(resolvePdfByteLength('http://book.localhost/raw/4', 0, mockZero)).rejects.toThrow(
      /vazio \(0 bytes\)/,
    );
  });
});
