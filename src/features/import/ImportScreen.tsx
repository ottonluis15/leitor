import { useCallback, useEffect, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AlertCircle,
  CheckCircle2,
  FilePlus2,
  FolderOpen,
  History,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import { detectBookPlatform } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { FilterChip } from '@/components/common/FilterChip';
import { EmptyState } from '@/components/common/EmptyState';
import type {
  FolderImageInspection,
  ImageSubfolderMode,
  ImportItemRecord,
  ImportProgressEvent,
  ImportRunRecord,
  ImportSummary,
} from '@/types/domain';

type OutcomeTab = 'added' | 'skipped' | 'errors';

export function ImportScreen() {
  const { isTauri, bumpLibrary, triggerCoverBackfill, showToast } = useAppStore();
  const isAndroid = detectBookPlatform() === 'android';
  const [includeSubdirs, setIncludeSubdirs] = useState(true);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<ImportProgressEvent | null>(null);
  const [lastSummary, setLastSummary] = useState<ImportSummary | null>(null);
  const [runs, setRuns] = useState<ImportRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runItems, setRunItems] = useState<ImportItemRecord[]>([]);
  const [outcomeTab, setOutcomeTab] = useState<OutcomeTab>('added');
  const [pendingInspection, setPendingInspection] = useState<FolderImageInspection | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    if (!isTauri) return;
    try {
      const list = await tauriApi.listImportRuns(15);
      setRuns(list);
      if (list[0] && !selectedRunId) {
        setSelectedRunId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [isTauri, selectedRunId]);

  useEffect(() => {
    if (!isTauri) return;
    let unlisten: (() => void) | undefined;
    void tauriApi.onImportProgress((ev) => {
      setProgress(ev);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listImportRuns(15)
      .then((list) => {
        if (!active) return;
        setRuns(list);
        if (list[0]) {
          setSelectedRunId((cur) => cur ?? list[0]!.id);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri || !selectedRunId) return;
    let active = true;
    tauriApi
      .getImportRunItems(selectedRunId)
      .then((items) => {
        if (!active) return;
        setRunItems(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isTauri, selectedRunId]);

  const finishWithSummary = async (summary: ImportSummary) => {
    setLastSummary(summary);
    setSelectedRunId(summary.runId);
    const items = await tauriApi.getImportRunItems(summary.runId);
    setRunItems(items);
    if (summary.errors > 0) setOutcomeTab('errors');
    else if (summary.added === 0 && summary.skipped > 0) setOutcomeTab('skipped');
    else setOutcomeTab('added');
    bumpLibrary();
    triggerCoverBackfill();
    await loadRuns();
    showToast({
      message: summary.cancelled
        ? `Importação cancelada (${summary.added} adicionadas, ${summary.relinked} religadas).`
        : summary.relinked > 0
          ? `${summary.added} adicionada(s), ${summary.relinked} religada(s) pelo hash, ${summary.skipped} ignorada(s), ${summary.errors} erro(s).`
          : `${summary.added} adicionada(s), ${summary.skipped} ignorada(s), ${summary.errors} erro(s).`,
    });
  };

  const handleImportFiles = async () => {
    if (!isTauri) return;
    setError(null);
    if (isAndroid) {
      setImporting(true);
      setProgress(null);
      try {
        const summary = await tauriApi.pickAndImportFiles();
        if (summary) await finishWithSummary(summary);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setImporting(false);
      }
      return;
    }

    const selected = await open({
      multiple: true,
      title: 'Selecionar livros, HQs ou mangás',
      filters: [
        {
          name: 'Formatos suportados',
          extensions: [
            'epub',
            'pdf',
            'mobi',
            'azw3',
            'fb2',
            'txt',
            'cbz',
            'cbr',
            'cb7',
            'png',
            'jpg',
            'jpeg',
            'webp',
            'gif',
            'avif',
          ],
        },
      ],
    });
    const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
    if (paths.length === 0) return;

    setImporting(true);
    setProgress(null);
    try {
      const summary = await tauriApi.importFiles(paths);
      await finishWithSummary(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const runInspectedFolderImport = async (
    inspection: FolderImageInspection,
    mode: ImageSubfolderMode,
  ) => {
    setPendingInspection(null);
    setImporting(true);
    setProgress(null);
    try {
      const summary = await tauriApi.importFolder(
        inspection.folderUri,
        includeSubdirs,
        mode,
        inspection.displayName,
      );
      await finishWithSummary(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleImportFolder = async () => {
    if (!isTauri) return;
    setError(null);
    if (isAndroid) {
      try {
        const inspection = await tauriApi.pickFolderForImport(includeSubdirs);
        if (!inspection) return;
        if (inspection.hasImageSubfolders && includeSubdirs) {
          setPendingInspection(inspection);
        } else {
          await runInspectedFolderImport(inspection, 'separate_books');
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Selecionar pasta para importar',
    });
    if (typeof selected !== 'string') return;

    try {
      const inspection = await tauriApi.inspectFolderImageStructure(selected, includeSubdirs);
      if (inspection.hasImageSubfolders && includeSubdirs) {
        setPendingInspection(inspection);
      } else {
        await runInspectedFolderImport(inspection, 'separate_books');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const addedItems = runItems.filter((i) => i.outcome === 'added');
  const skippedItems = runItems.filter((i) => i.outcome === 'duplicate' || i.outcome === 'unsupported');
  const errorItems = runItems.filter((i) => i.outcome === 'drm' || i.outcome === 'error');
  const visibleItems =
    outcomeTab === 'added' ? addedItems : outcomeTab === 'skipped' ? skippedItems : errorItems;

  const progressPct =
    progress && progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Importar para a Biblioteca</h1>
        <p className="mt-1 text-sm text-text-muted">
          Seus arquivos originais nunca são alterados. Arquivos duplicados são detectados
          automaticamente via hash BLAKE3.
        </p>
      </div>

      <section className="rounded-[var(--radius-lg)] border border-dashed border-border bg-bg-elevated p-6 text-center">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void handleImportFiles()}
            disabled={!isTauri || importing}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-5 py-2.5 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50"
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            Selecionar arquivos
          </button>
          <button
            type="button"
            onClick={() => void handleImportFolder()}
            disabled={!isTauri || importing}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-5 py-2.5 text-sm font-medium text-text hover:bg-bg-subtle disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            Selecionar pasta
          </button>
        </div>

        <label className="touch-target mt-4 inline-flex cursor-pointer items-center gap-2 text-sm text-text-muted">
          <input
            type="checkbox"
            checked={includeSubdirs}
            onChange={(e) => setIncludeSubdirs(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-solid)]"
          />
          Incluir subpastas automaticamente
        </label>

        <p className="mt-3 text-xs text-text-muted">
          Formatos aceitos: EPUB, PDF, MOBI, AZW3, FB2, TXT, CBZ, CBR, CB7 e pastas/arquivos de
          imagens (PNG, JPG, JPEG, WEBP, GIF, AVIF). Sem suporte a DRM.
        </p>
        {isAndroid && (
          <p className="mt-1.5 text-xs text-text-muted">
            No Android, o seletor nativo concede acesso persistente à pasta escolhida e às suas
            subpastas sem copiar nem alterar os arquivos originais.
          </p>
        )}
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[var(--radius-md)] border border-danger bg-bg-elevated p-4 text-sm text-danger"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {importing && progress && (
        <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium">
              Importando ({progress.current} de {progress.total}) — {progressPct}%
            </p>
            <button
              type="button"
              onClick={() => void tauriApi.cancelImport()}
              className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-1.5 text-xs font-medium text-danger hover:bg-bg-subtle"
            >
              Cancelar
            </button>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-[var(--radius-pill)] bg-bg-subtle">
            <div className="h-full bg-accent transition-[width] duration-150" style={{ width: `${progressPct}%` }} />
          </div>
          <p className="mt-2 truncate text-xs text-text-muted">
            Processando: {progress.currentFile || '...'}
          </p>
        </section>
      )}

      {lastSummary && !importing && (
        <section className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Adicionados</p>
            <p className="mt-1 text-2xl font-semibold text-success">{lastSummary.added}</p>
          </div>
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Ignorados (duplicados/não suport.)</p>
            <p className="mt-1 text-2xl font-semibold text-text">{lastSummary.skipped}</p>
          </div>
          <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-4">
            <p className="text-xs text-text-muted">Erros (DRM/corrompidos)</p>
            <p className="mt-1 text-2xl font-semibold text-danger">{lastSummary.errors}</p>
          </div>
        </section>
      )}

      {selectedRunId && (
        <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5">
          <div className="flex flex-wrap gap-2">
            <FilterChip
              label={`Adicionados (${addedItems.length})`}
              active={outcomeTab === 'added'}
              onClick={() => setOutcomeTab('added')}
              icon={<CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
            />
            <FilterChip
              label={`Ignorados (${skippedItems.length})`}
              active={outcomeTab === 'skipped'}
              onClick={() => setOutcomeTab('skipped')}
              icon={<MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />}
            />
            <FilterChip
              label={`Erros (${errorItems.length})`}
              active={outcomeTab === 'errors'}
              onClick={() => setOutcomeTab('errors')}
              icon={<XCircle className="h-3.5 w-3.5" aria-hidden="true" />}
            />
          </div>

          {visibleItems.length === 0 ? (
            <p className="py-6 text-center text-sm text-text-muted">
              Nenhum item nesta categoria para esta importação.
            </p>
          ) : (
            <ul className="max-h-80 divide-y divide-border overflow-y-auto">
              {visibleItems.map((item) => (
                <li key={item.id} className="py-3 text-sm">
                  <p className="font-medium text-text">{item.fileName}</p>
                  <p className="mt-0.5 text-xs text-text-muted">{item.detailMessage ?? item.outcome}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {runs.length > 0 && (
        <section className="space-y-3">
          <h2 className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            Importações recentes
          </h2>
          <div className="divide-y divide-border rounded-[var(--radius-lg)] border border-border bg-bg-elevated">
            {runs.map((run) => (
              <button
                key={run.id}
                type="button"
                onClick={() => setSelectedRunId(run.id)}
                className={`touch-target flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left text-sm transition-colors hover:bg-bg-subtle ${
                  selectedRunId === run.id ? 'bg-bg-subtle' : ''
                }`}
              >
                <span className="font-medium text-text">{run.sourceLabel}</span>
                <span className="text-xs text-text-muted">
                  +{run.addedCount} · {run.skippedCount} ign. · {run.errorCount} err.
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!isTauri && (
        <EmptyState
          icon={<FolderOpen className="h-6 w-6" aria-hidden="true" />}
          title="Abra no app desktop Tauri"
          description="A importação de arquivos e pastas usa o pipeline Rust e o SQLite local."
        />
      )}

      {pendingInspection && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="subfolder-mode-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={() => setPendingInspection(null)}
        >
          <div
            className="w-full max-w-md rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="subfolder-mode-title" className="text-base font-semibold text-text">
              Como importar as subpastas de imagens?
            </h2>
            <p className="mt-2 text-sm text-text-muted">
              A pasta <strong className="text-text">{pendingInspection.displayName}</strong> contém{' '}
              <span className="tabular-nums">{pendingInspection.totalImages}</span> imagem(ns) em{' '}
              <span className="tabular-nums">{pendingInspection.imageSubfolderNames.length}</span>{' '}
              subpasta(s).
            </p>
            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={() => void runInspectedFolderImport(pendingInspection, 'chapters')}
                className="touch-target flex w-full flex-col items-start rounded-[var(--radius-md)] border border-border bg-bg px-4 py-3 text-left transition-colors duration-150 hover:border-accent hover:bg-bg-subtle"
              >
                <span className="text-sm font-medium text-text">
                  Subpastas como capítulos de uma única obra
                </span>
                <span className="mt-0.5 text-xs text-text-muted">
                  Cria 1 HQ com todas as imagens em ordem natural e cada subpasta no sumário.
                </span>
              </button>
              <button
                type="button"
                onClick={() => void runInspectedFolderImport(pendingInspection, 'separate_books')}
                className="touch-target flex w-full flex-col items-start rounded-[var(--radius-md)] border border-border bg-bg px-4 py-3 text-left transition-colors duration-150 hover:border-accent hover:bg-bg-subtle"
              >
                <span className="text-sm font-medium text-text">
                  Subpastas como obras separadas
                </span>
                <span className="mt-0.5 text-xs text-text-muted">
                  Cada subpasta de imagens aparece como um item independente na biblioteca.
                </span>
              </button>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setPendingInspection(null)}
                className="touch-target rounded-[var(--radius-sm)] px-4 py-2 text-sm text-text-muted transition-colors duration-150 hover:bg-bg-subtle hover:text-text"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
