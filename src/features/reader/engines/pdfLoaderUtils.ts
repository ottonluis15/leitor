/**
 * Resolve o tamanho real em bytes de um PDF sobre `book://` de forma segura
 * inclusive no Android WebView, onde `HEAD` pode omitir ou zerar `Content-Length`.
 */
export async function resolvePdfByteLength(
  url: string,
  fallbackFileSize: number,
  fetchFn: typeof fetch = fetch,
): Promise<number> {
  const parseHeaderInt = (val: string | null): number => {
    if (!val) return 0;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };

  let totalLen = 0;
  const head = await fetchFn(url, { method: 'HEAD' });
  if (head.status === 404) {
    throw new Error(
      'Arquivo PDF não encontrado. Reimporte a pasta ou use "Relocalizar arquivo" nos detalhes da obra.',
    );
  }
  if (head.status === 422) {
    throw new Error(
      'Arquivo PDF vazio (0 bytes). Reimporte o arquivo original ou restaure um backup íntegro.',
    );
  }
  if (head.ok) {
    totalLen =
      parseHeaderInt(head.headers.get('x-leitor-file-size')) ||
      parseHeaderInt(head.headers.get('content-length'));
  }

  // Fallback Range bytes=0-0 para contornar WebViews que zeram Content-Length em HEAD.
  if (totalLen <= 0) {
    const probe = await fetchFn(url, { headers: { Range: 'bytes=0-0' } });
    if (probe.status === 404) {
      throw new Error(
        'Arquivo PDF não encontrado. Reimporte a pasta ou use "Relocalizar arquivo" nos detalhes da obra.',
      );
    }
    if (probe.status === 422) {
      throw new Error(
        'Arquivo PDF vazio (0 bytes). Reimporte o arquivo original ou restaure um backup íntegro.',
      );
    }
    const contentRange = probe.headers.get('content-range');
    if (contentRange) {
      const match = contentRange.match(/\/(\d+)\s*$/);
      if (match?.[1]) {
        totalLen = parseHeaderInt(match[1]);
      }
    }
    if (totalLen <= 0) {
      totalLen = parseHeaderInt(probe.headers.get('x-leitor-file-size'));
    }
  }

  if (totalLen <= 0 && fallbackFileSize > 0) {
    totalLen = Math.floor(fallbackFileSize);
  }

  if (totalLen <= 0) {
    throw new Error(
      'Arquivo PDF vazio (0 bytes) ou inacessível. Verifique o arquivo original ou relocalize a obra nos detalhes.',
    );
  }

  return totalLen;
}
