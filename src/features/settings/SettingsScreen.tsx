import { useCallback, useEffect, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  Archive,
  FlaskConical,
  FolderSync,
  Keyboard,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { getDictionary } from '@/i18n';
import { detectBookPlatform } from '@/services/bookProtocol';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import {
  isPerfMonitorEnabled,
  setPerfMonitorEnabled,
} from '@/components/common/PerfMonitorOverlay';
import { SavedAppearancesSection } from '@/components/appearance/SavedAppearancesSection';
import { ShortcutsModal } from '@/features/reader/ShortcutsModal';
import { DictionarySettingsSection } from './DictionarySettingsSection';
import type { ThemeId } from '@/styles/themes';
import type {
  BackupExportSummary,
  BackupRestoreSummary,
  WatchedFolderRecord,
} from '@/types/domain';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsScreen() {
  const dict = getDictionary('pt-BR');
  const {
    settings,
    updateSettings,
    updateReaderPrefs,
    reloadSettings,
    navigate,
    isTauri,
    bumpLibrary,
    reprocessingLibrary,
    triggerCoverBackfill,
    reprocessLibrary,
    showToast,
  } = useAppStore();
  const isAndroid = detectBookPlatform() === 'android';
  const [folders, setFolders] = useState<WatchedFolderRecord[]>([]);
  const [busyFolderId, setBusyFolderId] = useState<string | null>(null);
  const [backupIncludeBooks, setBackupIncludeBooks] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [lastExport, setLastExport] = useState<BackupExportSummary | null>(null);
  const [lastRestore, setLastRestore] = useState<BackupRestoreSummary | null>(null);
  const [pendingRestorePath, setPendingRestorePath] = useState<string | null>(null);
  const [confirmAndroidRestore, setConfirmAndroidRestore] = useState(false);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [perfMonitorOn, setPerfMonitorOn] = useState(() => isPerfMonitorEnabled());

  const loadFolders = useCallback(async () => {
    if (!isTauri) return;
    try {
      setFolders(await tauriApi.listWatchedFolders());
    } catch {
      // Silencioso em inicialização
    }
  }, [isTauri]);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .listWatchedFolders()
      .then((list) => {
        if (!active) return;
        setFolders(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isTauri]);

  const handleRescan = async (folderId: string) => {
    setBusyFolderId(folderId);
    try {
      const summary = await tauriApi.rescanWatchedFolder(folderId);
      bumpLibrary();
      triggerCoverBackfill();
      await loadFolders();
      showToast({
        message: `Pasta atualizada: +${summary.added} adicionada(s), ${summary.missingMarked} marcada(s) como ausente.`,
      });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyFolderId(null);
    }
  };

  const handleRemoveFolder = async (folder: WatchedFolderRecord) => {
    await tauriApi.removeWatchedFolder(folder.id);
    await loadFolders();
    showToast({
      message: `Pasta "${folder.displayName}" removida do monitoramento (as obras continuam na biblioteca).`,
    });
  };

  const handleReprocessLibrary = async () => {
    const summary = await reprocessLibrary();
    if (!summary) return;
    showToast({
      message: `Reprocessamento concluído: ${summary.metadataUpdated} título(s)/autor(es) corrigido(s), ${summary.coversGenerated} capa(s) gerada(s). Capas de PDF são atualizadas em segundo plano.`,
    });
  };

  const handleExportBackup = async () => {
    if (!isTauri) return;
    setBackupError(null);
    setLastRestore(null);
    try {
      if (isAndroid) {
        setBackupBusy(true);
        const summary = await tauriApi.pickAndExportBackupZip(backupIncludeBooks);
        if (summary) {
          setLastExport(summary);
          showToast({
            message: summary.includesBookFiles
              ? `Backup completo exportado (${formatBytes(summary.sizeBytes)}, ${summary.includedBooksCount} obra(s)).`
              : `Backup leve exportado (${formatBytes(summary.sizeBytes)}).`,
          });
        }
        return;
      }

      const defaultName = backupIncludeBooks ? 'leitor-backup-completo.zip' : 'leitor-backup.zip';
      const targetPath = await save({
        title: backupIncludeBooks
          ? 'Exportar backup completo (com os livros)'
          : 'Exportar backup leve (sem os livros)',
        defaultPath: defaultName,
        filters: [{ name: 'Backup Leitor (ZIP)', extensions: ['zip'] }],
      });
      if (!targetPath) return;
      setBackupBusy(true);
      const summary = await tauriApi.exportBackupZip(targetPath, backupIncludeBooks);
      setLastExport(summary);
      showToast({
        message: summary.includesBookFiles
          ? `Backup completo exportado (${formatBytes(summary.sizeBytes)}, ${summary.includedBooksCount} obra(s)).`
          : `Backup leve exportado (${formatBytes(summary.sizeBytes)}).`,
      });
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const handlePickRestoreFile = async () => {
    if (!isTauri) return;
    setBackupError(null);
    if (isAndroid) {
      setConfirmAndroidRestore(true);
      return;
    }
    const selected = await open({
      title: 'Selecionar backup do Leitor (.zip)',
      multiple: false,
      directory: false,
      filters: [{ name: 'Backup Leitor (ZIP)', extensions: ['zip'] }],
    });
    if (typeof selected === 'string') {
      setPendingRestorePath(selected);
    }
  };

  const finishRestore = async (summary: BackupRestoreSummary) => {
    setLastRestore(summary);
    await reloadSettings();
    bumpLibrary();
    await loadFolders();
    const parts = [`${summary.booksCount} obra(s)`];
    if (summary.booksFilesRestored > 0) parts.push(`${summary.booksFilesRestored} arquivo(s) restaurado(s)`);
    if (summary.relinkedBooksCount > 0) parts.push(`${summary.relinkedBooksCount} religada(s) pelo hash`);
    if (summary.missingBooksCount > 0) parts.push(`${summary.missingBooksCount} ausente(s)`);
    showToast({ message: `Backup restaurado: ${parts.join(', ')}.` });
  };

  const handleConfirmRestore = async () => {
    if (!isTauri) return;
    if (isAndroid && confirmAndroidRestore) {
      setConfirmAndroidRestore(false);
      setBackupBusy(true);
      setBackupError(null);
      setLastExport(null);
      try {
        const summary = await tauriApi.pickAndRestoreBackupZip();
        if (summary) await finishRestore(summary);
      } catch (err) {
        setBackupError(err instanceof Error ? err.message : String(err));
      } finally {
        setBackupBusy(false);
      }
      return;
    }

    if (!pendingRestorePath) return;
    const sourcePath = pendingRestorePath;
    setPendingRestorePath(null);
    setBackupBusy(true);
    setBackupError(null);
    setLastExport(null);
    try {
      const summary = await tauriApi.restoreBackupZip(sourcePath);
      await finishRestore(summary);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : String(err));
    } finally {
      setBackupBusy(false);
    }
  };

  const themeOptions: Array<{ id: ThemeId; label: string }> = [
    { id: 'light', label: dict.themes.light },
    { id: 'cream', label: dict.themes.cream },
    { id: 'dark', label: dict.themes.dark },
    { id: 'oled', label: dict.themes.oled },
    { id: 'custom', label: dict.themes.custom },
  ];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Ajustes</h1>

      <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <h2 className="text-base font-semibold">Aparência</h2>
        <div className="flex flex-wrap gap-2" role="group" aria-label={dict.themes.label}>
          {themeOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => void updateSettings({ themeId: opt.id })}
              aria-pressed={settings.themeId === opt.id}
              className={`touch-target rounded-[var(--radius-pill)] px-4 py-2 text-sm font-medium transition-colors ${
                settings.themeId === opt.id
                  ? 'bg-accent-solid text-on-accent'
                  : 'border border-border bg-bg hover:bg-bg-subtle'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <SavedAppearancesSection />
      </section>

      <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <h2 className="text-base font-semibold">Leitura (padrões)</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-medium text-text-muted">Modo padrão</p>
            <div className="grid grid-cols-2 gap-2">
              {(['paginated', 'scrolled'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void updateReaderPrefs({ flowMode: mode })}
                  aria-pressed={settings.readerPrefs.flowMode === mode}
                  className={`touch-target rounded-[var(--radius-sm)] text-xs font-medium ${
                    settings.readerPrefs.flowMode === mode
                      ? 'bg-accent-solid text-on-accent'
                      : 'border border-border bg-bg hover:bg-bg-subtle'
                  }`}
                >
                  {mode === 'paginated' ? 'Paginado' : 'Contínuo (rolagem)'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-text-muted">Fonte padrão (refluível)</p>
            <select
              aria-label="Fonte padrão de leitura"
              value={settings.readerPrefs.fontFamily}
              onChange={(e) =>
                void updateReaderPrefs({
                  fontFamily: e.target.value as typeof settings.readerPrefs.fontFamily,
                })
              }
              className="touch-target w-full rounded-[var(--radius-sm)] border border-border bg-bg px-3 text-sm text-text"
            >
              <option value="literata">Literata (padrão)</option>
              <option value="inter">Inter</option>
              <option value="georgia">Georgia</option>
              <option value="system">Sistema</option>
            </select>
          </div>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs font-medium text-text">Páginas carregadas por vez</span>
            <span className="text-xs text-text-muted">Padrão: 3 · Em página dupla o par completo é sempre mantido.</span>
          </div>
          <div
            role="radiogroup"
            aria-label="Páginas carregadas por vez"
            className="inline-flex overflow-hidden rounded-[var(--radius-sm)] border border-border bg-bg"
          >
            {([1, 2, 3, 4, 5] as const).map((count, idx) => {
              const selected = (settings.readerPrefs.pagesLoadedAtOnce ?? 3) === count;
              return (
                <button
                  key={count}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => void updateReaderPrefs({ pagesLoadedAtOnce: count })}
                  className={`touch-target min-w-[44px] px-3 text-sm font-medium tabular-nums transition-colors duration-150 ${
                    idx > 0 ? 'border-l border-border' : ''
                  } ${
                    selected
                      ? 'bg-accent-solid text-on-accent'
                      : 'text-text-muted hover:bg-bg-subtle hover:text-text'
                  }`}
                >
                  {count}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-1">
          <label className="touch-target flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.readerPrefs.pageTurnAnimation}
              onChange={(e) => void updateReaderPrefs({ pageTurnAnimation: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
            Animação de virar página (respeita reduzir movimento do sistema)
          </label>
          <label className="touch-target flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.readerPrefs.defaultMangaRtl}
              onChange={(e) => void updateReaderPrefs({ defaultMangaRtl: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
            Mangás abrem Direita → Esquerda por padrão
          </label>
        </div>
      </section>

      <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Pastas monitoradas</h2>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!isTauri || reprocessingLibrary}
              onClick={() => void handleReprocessLibrary()}
              className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-1.5 text-xs font-medium hover:bg-bg-subtle disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${reprocessingLibrary ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {reprocessingLibrary ? 'Reprocessando...' : 'Reprocessar títulos e capas'}
            </button>
            <button
              type="button"
              onClick={() => navigate('import')}
              className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-1.5 text-xs font-medium hover:bg-bg-subtle"
            >
              + Adicionar pasta
            </button>
          </div>
        </div>

        {folders.length === 0 ? (
          <p className="text-sm text-text-muted">
            Nenhuma pasta monitorada cadastrada. Importe uma pasta para acompanhá-la aqui.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {folders.map((folder) => (
              <li key={folder.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="inline-flex items-center gap-2 font-medium text-text">
                    <FolderSync className="h-4 w-4 text-accent-text" aria-hidden="true" />
                    {folder.displayName}
                    <span className="text-xs font-normal text-text-muted">
                      ({folder.bookCount} obra(s))
                    </span>
                  </p>
                  <p className="truncate text-xs text-text-muted" title={folder.platformUri}>
                    {folder.platformUri}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleRescan(folder.id)}
                    disabled={busyFolderId === folder.id}
                    aria-label={`Reescanear ${folder.displayName}`}
                    className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg hover:bg-bg-subtle disabled:opacity-40"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveFolder(folder)}
                    aria-label={`Remover ${folder.displayName}`}
                    className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg text-danger hover:bg-bg-subtle"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <h2 className="text-base font-semibold">Backup e Restauração</h2>

        <fieldset className="grid gap-2.5 sm:grid-cols-2">
          <legend className="mb-1 text-xs font-semibold text-text-muted">
            O que incluir ao exportar
          </legend>
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border p-3 text-sm ${
              !backupIncludeBooks ? 'border-accent bg-bg-subtle' : 'border-border bg-bg'
            }`}
          >
            <input
              type="radio"
              name="backup-mode"
              checked={!backupIncludeBooks}
              onChange={() => setBackupIncludeBooks(false)}
              className="mt-1 accent-[var(--accent-solid)]"
            />
            <span>
              <span className="block font-medium text-text">Sem os livros (leve)</span>
              <span className="text-xs text-text-muted">
                Progresso, favoritos, notas, resenhas, grifos, desenhos, coleções, aparências e capas.
              </span>
            </span>
          </label>
          <label
            className={`flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-md)] border p-3 text-sm ${
              backupIncludeBooks ? 'border-accent bg-bg-subtle' : 'border-border bg-bg'
            }`}
          >
            <input
              type="radio"
              name="backup-mode"
              checked={backupIncludeBooks}
              onChange={() => setBackupIncludeBooks(true)}
              className="mt-1 accent-[var(--accent-solid)]"
            />
            <span>
              <span className="block font-medium text-text">Com os livros (completo)</span>
              <span className="text-xs text-text-muted">
                Tudo acima + cópia dos arquivos das obras para levar entre desktop e mobile.
              </span>
            </span>
          </label>
        </fieldset>

        <div
          role="note"
          className="flex items-start gap-3 rounded-[var(--radius-md)] border border-warning bg-bg p-4 text-sm text-text"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          {backupIncludeBooks ? (
            <p>
              <strong>Backup completo:</strong> inclui uma cópia dos arquivos originais disponíveis
              (pode gerar um arquivo grande). Os originais no disco não são alterados.
            </p>
          ) : (
            <p>
              <strong>Aviso:</strong> os arquivos originais das obras não serão incluídos neste
              backup. Ao restaurar em outro dispositivo, basta importar ou reescanear a pasta dos
              seus livros — o app religa progresso, notas, grifos, desenhos e coleções
              automaticamente pelo hash BLAKE3.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={!isTauri || backupBusy}
            onClick={() => void handleExportBackup()}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-45"
          >
            <Archive className="h-4 w-4" aria-hidden="true" />
            {backupBusy
              ? 'Processando...'
              : backupIncludeBooks
                ? 'Exportar backup completo (.zip)'
                : 'Exportar backup (.zip)'}
          </button>
          <button
            type="button"
            disabled={!isTauri || backupBusy}
            onClick={() => void handlePickRestoreFile()}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-sm font-medium hover:bg-bg-subtle disabled:opacity-45"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Restaurar backup (.zip)
          </button>
        </div>

        {(pendingRestorePath || confirmAndroidRestore) && (
          <div
            role="alertdialog"
            aria-label="Confirmar restauração de backup"
            className="space-y-3 rounded-[var(--radius-md)] border border-danger bg-bg p-4 text-sm"
          >
            <p className="font-semibold text-text">Confirmar restauração?</p>
            <p className="text-text-muted">
              A biblioteca, o progresso, as anotações, as coleções, as capas e as aparências atuais
              serão substituídos pelo backup
              {pendingRestorePath ? (
                <>
                  {' '}
                  de <code className="break-all">{pendingRestorePath}</code>
                </>
              ) : (
                ' selecionado'
              )}
              . Os arquivos originais no disco não serão alterados.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingRestorePath(null);
                  setConfirmAndroidRestore(false);
                }}
                className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-1.5 text-xs font-medium hover:bg-bg-subtle"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestore()}
                className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 py-1.5 text-xs font-semibold text-on-accent hover:opacity-90"
              >
                {isAndroid ? 'Escolher arquivo e restaurar' : 'Restaurar agora'}
              </button>
            </div>
          </div>
        )}

        {backupError && (
          <p role="alert" className="text-sm font-medium text-danger">
            {backupError}
          </p>
        )}

        {lastExport && (
          <div className="space-y-1 text-xs">
            <p className="text-success">
              Último backup exportado ({formatBytes(lastExport.sizeBytes)}): {lastExport.booksCount}{' '}
              obra(s), {lastExport.annotationsCount} anotação(ões), {lastExport.coversCount} capa(s)
              {lastExport.includesBookFiles
                ? ` e ${lastExport.includedBooksCount} arquivo(s) de obra`
                : ' (sem arquivos das obras)'}{' '}
              em <code className="break-all">{lastExport.outputPath}</code>.
            </p>
            {lastExport.failedBooks && lastExport.failedBooks.length > 0 && (
              <div role="alert" className="rounded-[var(--radius-sm)] border border-warning bg-bg p-2.5 text-warning">
                <p className="font-medium">
                  {lastExport.failedBooks.length} arquivo(s) não foram incluídos por erro de leitura ou por estarem vazios:
                </p>
                <ul className="mt-1 list-disc pl-4">
                  {lastExport.failedBooks.slice(0, 8).map((w) => (
                    <li key={`${w.bookId}-${w.fileName}`}>
                      <span className="font-medium">{w.fileName}:</span> {w.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {lastRestore && (
          <div className="space-y-1.5 text-xs text-success">
            <p>
              Restauração concluída (esquema v{lastRestore.schemaVersion}): {lastRestore.booksCount}{' '}
              obra(s), {lastRestore.annotationsCount} anotação(ões), {lastRestore.coversRestored}{' '}
              capa(s)
              {lastRestore.booksFilesRestored > 0
                ? `, ${lastRestore.booksFilesRestored} arquivo(s) extraído(s)`
                : ''}
              {lastRestore.relinkedBooksCount > 0
                ? `, ${lastRestore.relinkedBooksCount} religada(s) pelo hash`
                : ''}
              .
            </p>
            {lastRestore.warnings && lastRestore.warnings.length > 0 && (
              <div role="alert" className="rounded-[var(--radius-sm)] border border-danger bg-bg p-2.5 text-danger">
                <p className="font-medium">
                  {lastRestore.skippedCorruptFiles ?? lastRestore.warnings.length} arquivo(s) vazios ou corrompidos foram ignorados (nenhum arquivo válido foi substituído):
                </p>
                <ul className="mt-1 list-disc pl-4">
                  {lastRestore.warnings.slice(0, 8).map((w) => (
                    <li key={`${w.bookId}-${w.fileName}`}>
                      <span className="font-medium">{w.fileName}:</span> {w.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {lastRestore.missingBooksCount > 0 && (
              <p className="font-medium text-warning">
                {lastRestore.missingBooksCount} arquivo(s) não foram encontrados neste dispositivo —
                importe ou reescaneie a pasta dos livros para religá-los automaticamente pelo hash,
                ou use &ldquo;Relocalizar arquivo&rdquo; nos detalhes da obra.
              </p>
            )}
          </div>
        )}
      </section>

      <DictionarySettingsSection />

      <section className="space-y-2 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <h2 className="text-base font-semibold">Sobre e Diagnóstico</h2>
        <p className="text-sm text-text-muted">
          Leitor v0.5.0 · 100% offline, sem conta e não destrutivo (seus arquivos originais nunca
          são alterados). Licenças permissivas (zero AGPL). Distribuição via GitHub Releases.
        </p>
        <label className="touch-target flex cursor-pointer items-center gap-2 pt-1 text-sm">
          <input
            type="checkbox"
            checked={perfMonitorOn}
            onChange={(e) => {
              const next = e.target.checked;
              setPerfMonitorOn(next);
              setPerfMonitorEnabled(next);
            }}
            className="h-4 w-4 accent-[var(--accent-solid)]"
          />
          Monitor de desempenho (FPS, tempo de abertura e memória)
        </label>
        <div className="flex flex-wrap gap-2 pt-2">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-sm font-medium hover:bg-bg-subtle"
          >
            <Keyboard className="h-4 w-4 text-accent-text" aria-hidden="true" />
            Atalhos de teclado
          </button>
          <button
            type="button"
            onClick={() => navigate('poc')}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-sm font-medium hover:bg-bg-subtle"
          >
            <FlaskConical className="h-4 w-4 text-accent-text" aria-hidden="true" />
            Abrir diagnóstico das PoCs (Fase 0)
          </button>
          <button
            type="button"
            onClick={() => navigate('onboarding')}
            className="touch-target rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-sm font-medium hover:bg-bg-subtle"
          >
            Rever tela de boas-vindas
          </button>
        </div>
      </section>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}
