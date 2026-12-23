import { useCallback, useEffect, useState } from 'react';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  Archive,
  FlaskConical,
  FolderSync,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { formatMessage, getDictionary } from '@/i18n';
import { tauriApi } from '@/services/tauriApi';
import { useAppStore } from '@/state/useAppStore';
import { computeContrastRatio, type ThemeId } from '@/styles/themes';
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
    showToast,
  } = useAppStore();
  const [folders, setFolders] = useState<WatchedFolderRecord[]>([]);
  const [busyFolderId, setBusyFolderId] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [lastExport, setLastExport] = useState<BackupExportSummary | null>(null);
  const [lastRestore, setLastRestore] = useState<BackupRestoreSummary | null>(null);
  const [pendingRestorePath, setPendingRestorePath] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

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

  const handleExportBackup = async () => {
    if (!isTauri) return;
    setBackupError(null);
    setLastRestore(null);
    try {
      const targetPath = await save({
        title: 'Exportar backup do Leitor',
        defaultPath: 'leitor-backup.zip',
        filters: [{ name: 'Backup Leitor (ZIP)', extensions: ['zip'] }],
      });
      if (!targetPath) return;
      setBackupBusy(true);
      const summary = await tauriApi.exportBackupZip(targetPath);
      setLastExport(summary);
      showToast({
        message: `Backup exportado (${formatBytes(summary.sizeBytes)}).`,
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

  const handleConfirmRestore = async () => {
    if (!pendingRestorePath || !isTauri) return;
    const sourcePath = pendingRestorePath;
    setPendingRestorePath(null);
    setBackupBusy(true);
    setBackupError(null);
    setLastExport(null);
    try {
      const summary = await tauriApi.restoreBackupZip(sourcePath);
      setLastRestore(summary);
      await reloadSettings();
      bumpLibrary();
      await loadFolders();
      showToast({
        message:
          summary.missingBooksCount > 0
            ? `Backup restaurado (${summary.booksCount} obra(s), ${summary.missingBooksCount} arquivo(s) ausente(s) neste dispositivo).`
            : `Backup restaurado com sucesso (${summary.booksCount} obra(s)).`,
      });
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

  const customRatio = computeContrastRatio(settings.customTheme.text, settings.customTheme.bg);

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

        {settings.themeId === 'custom' && (
          <div className="flex flex-wrap items-center gap-4 rounded-[var(--radius-md)] border border-border bg-bg p-4 text-sm">
            <label className="flex items-center gap-2">
              {dict.themes.bgColor}
              <input
                type="color"
                value={settings.customTheme.bg}
                onChange={(e) =>
                  void updateSettings({
                    customTheme: { ...settings.customTheme, bg: e.target.value },
                  })
                }
              />
            </label>
            <label className="flex items-center gap-2">
              {dict.themes.textColor}
              <input
                type="color"
                value={settings.customTheme.text}
                onChange={(e) =>
                  void updateSettings({
                    customTheme: { ...settings.customTheme, text: e.target.value },
                  })
                }
              />
            </label>
            <label className="flex items-center gap-2">
              {dict.themes.accentColor}
              <input
                type="color"
                value={settings.customTheme.accent}
                onChange={(e) =>
                  void updateSettings({
                    customTheme: { ...settings.customTheme, accent: e.target.value },
                  })
                }
              />
            </label>
            <span className={customRatio >= 4.5 ? 'font-medium text-success' : 'font-medium text-danger'}>
              {formatMessage(
                customRatio >= 4.5 ? dict.themes.wcagPass : dict.themes.wcagFail,
                { ratio: customRatio.toFixed(2) },
              )}
            </span>
          </div>
        )}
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
          <button
            type="button"
            onClick={() => navigate('import')}
            className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-1.5 text-xs font-medium hover:bg-bg-subtle"
          >
            + Adicionar pasta
          </button>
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

        <div
          role="note"
          className="flex items-start gap-3 rounded-[var(--radius-md)] border border-warning bg-bg p-4 text-sm text-text"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
          <p>
            <strong>Aviso importante:</strong> este backup inclui apenas o banco SQLite
            (biblioteca, progresso, favoritos, coleções, avaliações, resenhas e anotações), as
            capas em cache e as configurações.{' '}
            <strong>Os arquivos originais das obras (EPUB, PDF, MOBI, HQs etc.) não são incluídos</strong>{' '}
            e devem ser mantidos separadamente.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={!isTauri || backupBusy}
            onClick={() => void handleExportBackup()}
            className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-2 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-45"
          >
            <Archive className="h-4 w-4" aria-hidden="true" />
            {backupBusy ? 'Processando...' : 'Exportar backup (.zip)'}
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

        {pendingRestorePath && (
          <div
            role="alertdialog"
            aria-label="Confirmar restauração de backup"
            className="space-y-3 rounded-[var(--radius-md)] border border-danger bg-bg p-4 text-sm"
          >
            <p className="font-semibold text-text">Confirmar restauração?</p>
            <p className="text-text-muted">
              A biblioteca, o progresso, as anotações, as capas e as configurações atuais serão
              substituídos pelo conteúdo de <code className="break-all">{pendingRestorePath}</code>.
              Os arquivos originais no disco não serão alterados.
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestorePath(null)}
                className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 py-1.5 text-xs font-medium hover:bg-bg-subtle"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestore()}
                className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 py-1.5 text-xs font-semibold text-on-accent hover:opacity-90"
              >
                Restaurar agora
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
          <p className="text-xs text-success">
            Último backup exportado ({formatBytes(lastExport.sizeBytes)}): {lastExport.booksCount}{' '}
            obra(s), {lastExport.annotationsCount} anotação(ões) e {lastExport.coversCount} capa(s)
            em <code className="break-all">{lastExport.outputPath}</code>.
          </p>
        )}

        {lastRestore && (
          <p className="text-xs text-success">
            Restauração concluída (esquema v{lastRestore.schemaVersion}): {lastRestore.booksCount}{' '}
            obra(s), {lastRestore.annotationsCount} anotação(ões) e {lastRestore.coversRestored}{' '}
            capa(s) restaurada(s).
            {lastRestore.missingBooksCount > 0 && (
              <span className="block pt-1 font-medium text-warning">
                {lastRestore.missingBooksCount} arquivo(s) não foram encontrados neste dispositivo —
                use &ldquo;Relocalizar arquivo&rdquo; na tela de detalhes da obra se eles mudaram de
                pasta.
              </span>
            )}
          </p>
        )}
      </section>

      <section className="space-y-2 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <h2 className="text-base font-semibold">Sobre e Diagnóstico</h2>
        <p className="text-sm text-text-muted">
          Leitor v0.1.0 · 100% offline, sem conta e não destrutivo (seus arquivos originais nunca
          são alterados). Licenças permissivas (zero AGPL). Distribuição via GitHub Releases.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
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
    </div>
  );
}
