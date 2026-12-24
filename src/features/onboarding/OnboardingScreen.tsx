import { BookMarked, FolderOpen, FilePlus2, ArrowRight } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { getDictionary } from '@/i18n';
import { detectBookPlatform } from '@/services/bookProtocol';
import { useAppStore } from '@/state/useAppStore';
import { tauriApi } from '@/services/tauriApi';
import type { ThemeId } from '@/styles/themes';

export function OnboardingScreen() {
  const dict = getDictionary('pt-BR');
  const { settings, updateSettings, navigate, bumpLibrary, triggerCoverBackfill, showToast, isTauri } =
    useAppStore();
  const isAndroid = detectBookPlatform() === 'android';

  const themes: Array<{ id: Exclude<ThemeId, 'custom'>; label: string; bg: string; fg: string }> = [
    { id: 'light', label: dict.themes.light, bg: '#FFFFFF', fg: '#1A1A1A' },
    { id: 'cream', label: dict.themes.cream, bg: '#F6EFDF', fg: '#3B3226' },
    { id: 'dark', label: dict.themes.dark, bg: '#1E1F22', fg: '#E3E3E3' },
    { id: 'oled', label: dict.themes.oled, bg: '#000000', fg: '#CFCFCF' },
  ];

  const completeAndGo = async (target: 'home' | 'import' = 'home') => {
    await updateSettings({ onboardingCompleted: true });
    navigate(target);
  };

  const handleImportFolder = async () => {
    if (!isTauri) {
      await completeAndGo('import');
      return;
    }
    if (isAndroid) {
      try {
        const summary = await tauriApi.pickAndImportFolder(true);
        if (!summary) return;
        await updateSettings({ onboardingCompleted: true });
        navigate('import');
        bumpLibrary();
        triggerCoverBackfill();
        showToast({
          message: `${summary.added} obra(s) importada(s) de "${summary.sourceLabel}".`,
        });
      } catch (err) {
        showToast({ message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    const selected = await open({
      directory: true,
      multiple: false,
      title: 'Escolher primeira pasta de livros, HQs ou mangás',
    });
    if (typeof selected !== 'string') return;
    await updateSettings({ onboardingCompleted: true });
    navigate('import');
    try {
      const summary = await tauriApi.importFolder(selected, true);
      bumpLibrary();
      triggerCoverBackfill();
      showToast({
        message: `${summary.added} obra(s) importada(s) de "${summary.sourceLabel}".`,
      });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleImportFiles = async () => {
    if (!isTauri) {
      await completeAndGo('import');
      return;
    }
    if (isAndroid) {
      try {
        const summary = await tauriApi.pickAndImportFiles();
        if (!summary) return;
        await updateSettings({ onboardingCompleted: true });
        navigate('import');
        bumpLibrary();
        triggerCoverBackfill();
        showToast({ message: `${summary.added} obra(s) adicionada(s).` });
      } catch (err) {
        showToast({ message: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    const selected = await open({
      multiple: true,
      title: 'Escolher arquivos para importar',
      filters: [
        {
          name: 'Livros, HQs e Mangás',
          extensions: ['epub', 'pdf', 'mobi', 'azw3', 'fb2', 'txt', 'cbz', 'cbr', 'cb7'],
        },
      ],
    });
    const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
    if (paths.length === 0) return;
    await updateSettings({ onboardingCompleted: true });
    navigate('import');
    try {
      const summary = await tauriApi.importFiles(paths);
      bumpLibrary();
      triggerCoverBackfill();
      showToast({ message: `${summary.added} obra(s) adicionada(s).` });
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-bg px-4 py-10 text-text">
      <div className="w-full max-w-lg rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <span className="mb-4 inline-flex h-14 w-14 items-center justify-center rounded-[var(--radius-lg)] bg-accent-solid text-on-accent">
            <BookMarked className="h-7 w-7" aria-hidden="true" />
          </span>
          <h1 className="text-2xl font-semibold text-text">Bem-vindo ao seu leitor</h1>
          <p className="mt-2 max-w-sm text-sm text-text-muted">
            Seus livros, HQs e mangás em um espaço calmo, 100% offline, sem conta e sem alterar seus
            arquivos originais.
          </p>
        </div>

        <section className="mt-8 space-y-3">
          <h2 className="text-sm font-semibold text-text">1. Escolha seu tema inicial</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {themes.map((t) => {
              const active = settings.themeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => void updateSettings({ themeId: t.id })}
                  aria-pressed={active}
                  className={`touch-target flex flex-col items-center justify-center gap-1.5 rounded-[var(--radius-md)] border px-3 py-3 text-xs font-medium transition-colors ${
                    active ? 'border-accent ring-2 ring-accent/40' : 'border-border'
                  }`}
                  style={{ backgroundColor: t.bg, color: t.fg }}
                >
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="rounded-[var(--radius-md)] border border-border bg-bg p-4">
            <p className="text-xs text-text-muted">Prévia em Literata:</p>
            <p className="mt-1 font-serif text-base leading-relaxed text-text">
              &ldquo;Era uma manhã tranquila. O vento atravessava as páginas abertas com o cheiro
              leve de papel e café fresco.&rdquo;
            </p>
          </div>
        </section>

        <section className="mt-8 space-y-3">
          <h2 className="text-sm font-semibold text-text">2. Comece sua biblioteca</h2>
          <button
            type="button"
            onClick={() => void handleImportFolder()}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-[var(--radius-md)] bg-accent-solid px-4 py-3 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            Escolher primeira pasta de obras
          </button>
          <button
            type="button"
            onClick={() => void handleImportFiles()}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-4 py-3 text-sm font-medium text-text hover:bg-bg-subtle"
          >
            <FilePlus2 className="h-4 w-4" aria-hidden="true" />
            Importar arquivos avulsos
          </button>
        </section>

        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={() => void completeAndGo('home')}
            className="touch-target inline-flex items-center gap-1.5 rounded-[var(--radius-sm)] px-4 py-2 text-sm text-text-muted hover:text-text"
          >
            Pular por agora
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
