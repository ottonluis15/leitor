import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { AlertCircle, CheckCircle2, FolderOpen, FolderSync, HardDrive, RefreshCw } from 'lucide-react';
import { isTauriRuntime, tauriApi } from '@/services/tauriApi';
import type { FolderScanResult, SystemDiagnostics, WatchedFolderRecord } from '@/types/domain';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FoldersPoc() {
  const [diagnostics, setDiagnostics] = useState<SystemDiagnostics | null>(null);
  const [folders, setFolders] = useState<WatchedFolderRecord[]>([]);
  const [lastScan, setLastScan] = useState<FolderScanResult | null>(null);
  const [includeSubdirs, setIncludeSubdirs] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tauri = isTauriRuntime();

  const loadInitial = useCallback(async () => {
    if (!tauri) return;
    try {
      const [diag, list] = await Promise.all([
        tauriApi.getDiagnostics(),
        tauriApi.listWatchedFolders(),
      ]);
      setDiagnostics(diag);
      setFolders(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [tauri]);

  useEffect(() => {
    if (!tauri) return;
    let active = true;
    Promise.all([tauriApi.getDiagnostics(), tauriApi.listWatchedFolders()])
      .then(([diag, list]) => {
        if (!active) return;
        setDiagnostics(diag);
        setFolders(list);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [tauri]);

  const handlePickFolder = async () => {
    if (!tauri) return;
    setError(null);
    try {
      const selected = await open({ directory: true, multiple: false, title: 'Escolher pasta de obras' });
      if (typeof selected !== 'string') return;
      setBusy(true);
      const result = await tauriApi.registerFolder(selected, includeSubdirs);
      setLastScan(result);
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRescan = async (folderId: string) => {
    if (!tauri) return;
    setError(null);
    setBusy(true);
    try {
      const result = await tauriApi.rescanFolder(folderId);
      setLastScan(result);
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <h2 className="text-lg font-semibold">PoC 1 — Acesso persistente a pastas e SQLite</h2>
            <p className="max-w-2xl text-sm text-text-muted">
              Registra uma pasta no banco SQLite sem modificar arquivos originais e executa varredura
              recursiva via trait <code className="rounded bg-bg-subtle px-1 py-0.5">PlatformStorage</code>{' '}
              (Desktop FS no Windows/macOS/Linux; SAF no Android via{' '}
              <code className="rounded bg-bg-subtle px-1 py-0.5">tauri-plugin-android-fs</code>; Security-Scoped
              Bookmarks no iOS via{' '}
              <code className="rounded bg-bg-subtle px-1 py-0.5">tauri-plugin-scoped-bookmarks</code>).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <label className="touch-target flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeSubdirs}
                onChange={(e) => setIncludeSubdirs(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent-solid)]"
              />
              Incluir subpastas
            </label>
            <button
              type="button"
              onClick={handlePickFolder}
              disabled={!tauri || busy}
              className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FolderOpen className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Escaneando...' : 'Escolher pasta'}
            </button>
          </div>
        </div>

        {!tauri && (
          <div className="mt-4 flex items-start gap-2 rounded-[var(--radius-sm)] border border-border bg-bg p-4 text-sm text-text-muted">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              Executando no navegador (fora do shell Tauri). Abra com{' '}
              <code className="rounded bg-bg-subtle px-1 py-0.5">npm.cmd run tauri dev</code> para testar
              a seleção nativa de pastas, SQLite e varredura Rust.
            </span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-[var(--radius-sm)] border border-danger bg-bg p-4 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
      </section>

      {diagnostics && (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Sistema / Estratégia</p>
            <p className="mt-1 text-sm font-semibold">{diagnostics.os}</p>
            <p className="mt-1 text-xs text-text-muted">{diagnostics.persistentFolderStrategy}</p>
          </div>
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Schema SQLite</p>
            <p className="mt-1 text-sm font-semibold">v{diagnostics.schemaVersion}</p>
            <p className="mt-1 text-xs text-text-muted">Journal: {diagnostics.journalMode.toUpperCase()}</p>
          </div>
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Cache LRU de páginas</p>
            <p className="mt-1 text-sm font-semibold">{formatBytes(diagnostics.cacheBytes)}</p>
            <p className="mt-1 truncate text-xs text-text-muted" title={diagnostics.cacheDir}>
              {diagnostics.cacheDir}
            </p>
          </div>
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Pastas registradas</p>
            <p className="mt-1 inline-flex items-center gap-2 text-sm font-semibold">
              <HardDrive className="h-4 w-4 text-accent-text" aria-hidden="true" />
              {folders.length}
            </p>
            <p className="mt-1 text-xs text-text-muted">Persistidas em watched_folders</p>
          </div>
        </section>
      )}

      <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <h3 className="text-base font-semibold">Pastas salvas</h3>
        {folders.length === 0 ? (
          <p className="mt-3 text-sm text-text-muted">
            Nenhuma pasta registrada ainda. Escolha uma pasta acima e depois feche e reabra o app para
            confirmar que a referência persiste no SQLite.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-border">
            {folders.map((folder) => (
              <li key={folder.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <FolderSync className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />
                    <span className="truncate font-medium">{folder.displayName}</span>
                    <span className="rounded-[var(--radius-pill)] bg-bg-subtle px-2 py-0.5 text-xs text-text-muted">
                      {folder.status}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-text-muted" title={folder.platformUri}>
                    {folder.platformUri}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleRescan(folder.id)}
                  disabled={busy}
                  className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2 text-sm font-medium transition-colors hover:bg-bg-subtle"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Reescanear
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {lastScan && (
        <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-base font-semibold">
              <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
              Resultado da última varredura
            </h3>
            <span className="text-xs text-text-muted">
              {lastScan.supportedFiles} suportados de {lastScan.totalFiles} arquivos · {lastScan.elapsedMs} ms
            </span>
          </div>
          <div className="mt-4 max-h-64 overflow-auto rounded-[var(--radius-sm)] border border-border bg-bg">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-bg-subtle text-text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Arquivo</th>
                  <th className="px-3 py-2 font-medium">Extensão</th>
                  <th className="px-3 py-2 font-medium">Tamanho</th>
                  <th className="px-3 py-2 font-medium">Suportado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lastScan.sampleEntries.map((entry) => (
                  <tr key={entry.uri}>
                    <td className="max-w-xs truncate px-3 py-2" title={entry.uri}>
                      {entry.fileName}
                    </td>
                    <td className="px-3 py-2 uppercase">{entry.extension || '—'}</td>
                    <td className="px-3 py-2">{formatBytes(entry.size)}</td>
                    <td className="px-3 py-2">
                      {entry.supported ? (
                        <span className="font-medium text-success">Sim</span>
                      ) : (
                        <span className="text-text-muted">Ignorado</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
