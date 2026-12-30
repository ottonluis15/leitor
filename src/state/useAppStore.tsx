import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  applyAppearancePresetToSettings,
  createAppearancePreset,
  deleteAppearancePresetFromList,
  renameAppearancePresetInList,
} from '@/components/appearance/appearancePresets';
import { registerAndroidBackHandler } from '@/services/androidSystemUi';
import { startCoverBackfill } from '@/services/coverBackfillService';
import { isTauriRuntime, tauriApi } from '@/services/tauriApi';
import { applyThemePalette, buildCustomTheme, BUILTIN_THEMES } from '@/styles/themes';
import type { AppSettings, BookItem, ReaderPreferences, ReprocessSummary } from '@/types/domain';

const REPROCESS_STORAGE_KEY = 'leitor:reprocess-v1-done';

export type AppRoute =
  | 'onboarding'
  | 'home'
  | 'library'
  | 'favorites'
  | 'collections'
  | 'tables'
  | 'details'
  | 'reader'
  | 'annotations'
  | 'import'
  | 'settings'
  | 'poc';

export interface ToastItem {
  id: string;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

export const DEFAULT_READER_PREFS: ReaderPreferences = {
  flowMode: 'paginated',
  pageTurnAnimation: true,
  fontFamily: 'literata',
  fontSizePx: 18,
  fontWeight: 400,
  lineHeight: 1.65,
  marginSize: 'medium',
  textAlign: 'left',
  defaultMangaRtl: true,
  brightness: 1,
  useSystemBrightness: true,
  lightTemperature: 0,
  pagesLoadedAtOnce: 3,
};

const DEFAULT_SETTINGS: AppSettings = {
  onboardingCompleted: false,
  themeId: 'cream',
  customTheme: {
    bg: '#16202A',
    text: '#E6ECF2',
    accent: '#D47A4E',
  },
  locale: 'pt-BR',
  libraryViewMode: 'grid',
  sidebarCollapsed: false,
  readerPrefs: DEFAULT_READER_PREFS,
  savedAppearances: [],
  activeAppearanceId: null,
};

interface AppContextValue {
  settings: AppSettings;
  settingsLoaded: boolean;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateReaderPrefs: (patch: Partial<ReaderPreferences>) => Promise<void>;
  saveAppearancePreset: (name: string) => void;
  applyAppearancePreset: (id: string) => void;
  renameAppearancePreset: (id: string, name: string) => void;
  deleteAppearancePreset: (id: string) => void;
  reloadSettings: () => Promise<void>;
  route: AppRoute;
  previousRoute: AppRoute;
  readerOriginRoute: 'home' | 'library';
  navigate: (next: AppRoute) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  libraryVersion: number;
  bumpLibrary: () => void;
  selectedBook: BookItem | null;
  setSelectedBook: (book: BookItem | null) => void;
  activeBookId: string | null;
  readerInitialLocator: string | null;
  openBookDetails: (bookId: string) => void;
  openBookReader: (bookId: string, initialLocator?: string | null) => void;
  toast: ToastItem | null;
  showToast: (item: Omit<ToastItem, 'id'>) => void;
  dismissToast: () => void;
  reprocessingLibrary: boolean;
  triggerCoverBackfill: (forceReset?: boolean) => void;
  reprocessLibrary: () => Promise<ReprocessSummary | null>;
  isTauri: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const isTauri = isTauriRuntime();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(!isTauri);
  const [route, setRoute] = useState<AppRoute>('home');
  const [previousRoute, setPreviousRoute] = useState<AppRoute>('library');
  const [readerOriginRoute, setReaderOriginRoute] = useState<'home' | 'library'>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [selectedBook, setSelectedBook] = useState<BookItem | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [readerInitialLocator, setReaderInitialLocator] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastItem | null>(null);
  const [reprocessingLibrary, setReprocessingLibrary] = useState(false);
  const startupMaintenanceRan = useRef(false);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  const persistSettings = useCallback(
    (next: AppSettings): Promise<void> => {
      settingsRef.current = next;
      setSettings(next);
      if (!isTauri) return Promise.resolve();
      const snapshot = next;
      const run = saveChainRef.current.then(() =>
        tauriApi.saveAppSettings(snapshot).catch((err: unknown) => {
          console.error('[useAppStore] Falha ao salvar ajustes:', err);
        }),
      );
      saveChainRef.current = run;
      return run;
    },
    [isTauri],
  );

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .getAppSettings()
      .then((loaded) => {
        if (!active) return;
        const merged: AppSettings = {
          ...DEFAULT_SETTINGS,
          ...loaded,
          readerPrefs: { ...DEFAULT_READER_PREFS, ...loaded.readerPrefs },
          savedAppearances: loaded.savedAppearances ?? [],
          activeAppearanceId: loaded.activeAppearanceId ?? null,
        };
        settingsRef.current = merged;
        setSettings(merged);
        if (!loaded.onboardingCompleted) {
          setRoute('onboarding');
        }
        setSettingsLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setSettingsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [isTauri]);

  const activePalette = useMemo(
    () =>
      settings.themeId === 'custom'
        ? buildCustomTheme(settings.customTheme)
        : BUILTIN_THEMES[settings.themeId],
    [settings.themeId, settings.customTheme],
  );

  useEffect(() => {
    applyThemePalette(activePalette);
  }, [activePalette]);

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const prev = settingsRef.current;
      const touchesAppearance =
        patch.themeId !== undefined ||
        patch.customTheme !== undefined ||
        patch.readerPrefs !== undefined;
      const next: AppSettings = {
        ...prev,
        ...patch,
        readerPrefs: patch.readerPrefs
          ? { ...prev.readerPrefs, ...patch.readerPrefs }
          : prev.readerPrefs,
        activeAppearanceId:
          patch.activeAppearanceId !== undefined
            ? patch.activeAppearanceId
            : touchesAppearance
              ? null
              : prev.activeAppearanceId,
      };
      await persistSettings(next);
    },
    [persistSettings],
  );

  const updateReaderPrefs = useCallback(
    async (patch: Partial<ReaderPreferences>) => {
      const prev = settingsRef.current;
      const next: AppSettings = {
        ...prev,
        readerPrefs: { ...prev.readerPrefs, ...patch },
        activeAppearanceId: null,
      };
      await persistSettings(next);
    },
    [persistSettings],
  );

  const saveAppearancePreset = useCallback(
    (name: string) => {
      const prev = settingsRef.current;
      const { preset, nextList } = createAppearancePreset(prev, name);
      void persistSettings({
        ...prev,
        savedAppearances: nextList,
        activeAppearanceId: preset.id,
      });
    },
    [persistSettings],
  );

  const applyAppearancePreset = useCallback(
    (id: string) => {
      const prev = settingsRef.current;
      const patch = applyAppearancePresetToSettings(prev, id);
      if (!patch) return;
      void persistSettings({
        ...prev,
        ...patch,
        readerPrefs: patch.readerPrefs
          ? { ...prev.readerPrefs, ...patch.readerPrefs }
          : prev.readerPrefs,
      });
    },
    [persistSettings],
  );

  const renameAppearancePreset = useCallback(
    (id: string, name: string) => {
      const prev = settingsRef.current;
      const nextList = renameAppearancePresetInList(prev.savedAppearances ?? [], id, name);
      void persistSettings({
        ...prev,
        savedAppearances: nextList,
      });
    },
    [persistSettings],
  );

  const deleteAppearancePreset = useCallback(
    (id: string) => {
      const prev = settingsRef.current;
      const { nextList, nextActiveId } = deleteAppearancePresetFromList(
        prev.savedAppearances ?? [],
        prev.activeAppearanceId,
        id,
      );
      void persistSettings({
        ...prev,
        savedAppearances: nextList,
        activeAppearanceId: nextActiveId,
      });
    },
    [persistSettings],
  );

  const reloadSettings = useCallback(async () => {
    if (!isTauri) return;
    const loaded = await tauriApi.getAppSettings();
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...loaded,
      readerPrefs: { ...DEFAULT_READER_PREFS, ...loaded.readerPrefs },
      savedAppearances: loaded.savedAppearances ?? [],
      activeAppearanceId: loaded.activeAppearanceId ?? null,
    };
    settingsRef.current = merged;
    setSettings(merged);
  }, [isTauri]);

  const navigate = useCallback((next: AppRoute) => {
    setRoute((cur) => {
      if (cur !== 'reader' && cur !== 'details') {
        setPreviousRoute(cur);
      }
      return next;
    });
  }, []);

  const openBookDetails = useCallback((bookId: string) => {
    setActiveBookId(bookId);
    setRoute((cur) => {
      if (cur !== 'reader' && cur !== 'details') {
        setPreviousRoute(cur);
      }
      return 'details';
    });
  }, []);

  const openBookReader = useCallback(
    (bookId: string, initialLocator: string | null = null) => {
      setActiveBookId(bookId);
      setReaderInitialLocator(initialLocator);
      const origin: 'home' | 'library' =
        route === 'home' || (route === 'details' && previousRoute === 'home')
          ? 'home'
          : 'library';
      setReaderOriginRoute(origin);
      setRoute('reader');
    },
    [route, previousRoute],
  );

  // Botão/gesto voltar no Android fora do leitor: navega para a tela anterior antes de fechar o app.
  useEffect(() => {
    return registerAndroidBackHandler(() => {
      if (route === 'reader' || route === 'home' || route === 'onboarding') {
        return false;
      }
      if (selectedBook) {
        setSelectedBook(null);
        return true;
      }
      if (route === 'details') {
        setRoute(previousRoute === 'details' ? 'library' : previousRoute);
        return true;
      }
      setRoute('home');
      return true;
    });
  }, [route, previousRoute, selectedBook]);

  const bumpLibrary = useCallback(() => {
    setLibraryVersion((v) => v + 1);
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const showToast = useCallback((item: Omit<ToastItem, 'id'>) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToast({ ...item, id });
  }, []);

  const triggerCoverBackfill = useCallback(
    (forceReset = false) => {
      if (!isTauri) return;
      startCoverBackfill({
        forceReset,
        onBatchSaved: () => {
          setLibraryVersion((v) => v + 1);
        },
      });
    },
    [isTauri],
  );

  const reprocessLibrary = useCallback(async (): Promise<ReprocessSummary | null> => {
    if (!isTauri || reprocessingLibrary) return null;
    setReprocessingLibrary(true);
    try {
      const summary = await tauriApi.reprocessLibraryBooks();
      try {
        window.localStorage.setItem(REPROCESS_STORAGE_KEY, '1');
      } catch {
        // Ignora bloqueio de storage
      }
      if (summary.metadataUpdated > 0 || summary.coversGenerated > 0) {
        setLibraryVersion((v) => v + 1);
      }
      triggerCoverBackfill(true);
      return summary;
    } catch (err) {
      showToast({ message: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      setReprocessingLibrary(false);
    }
  }, [isTauri, reprocessingLibrary, triggerCoverBackfill, showToast]);

  useEffect(() => {
    if (!isTauri || !settingsLoaded || startupMaintenanceRan.current) return;
    startupMaintenanceRan.current = true;

    let alreadyReprocessed: boolean;
    try {
      alreadyReprocessed = window.localStorage.getItem(REPROCESS_STORAGE_KEY) === '1';
    } catch {
      alreadyReprocessed = false;
    }

    if (!alreadyReprocessed) {
      void tauriApi
        .reprocessLibraryBooks()
        .then((summary) => {
          try {
            window.localStorage.setItem(REPROCESS_STORAGE_KEY, '1');
          } catch {
            // Ignora bloqueio de storage
          }
          if (summary.metadataUpdated > 0 || summary.coversGenerated > 0) {
            setLibraryVersion((v) => v + 1);
          }
        })
        .catch(() => {})
        .finally(() => {
          triggerCoverBackfill();
        });
    } else {
      triggerCoverBackfill();
    }
  }, [isTauri, settingsLoaded, triggerCoverBackfill]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      setToast((current) => (current?.id === toast.id ? null : current));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const value = useMemo<AppContextValue>(
    () => ({
      settings,
      settingsLoaded,
      updateSettings,
      updateReaderPrefs,
      saveAppearancePreset,
      applyAppearancePreset,
      renameAppearancePreset,
      deleteAppearancePreset,
      reloadSettings,
      route,
      previousRoute,
      readerOriginRoute,
      navigate,
      searchQuery,
      setSearchQuery,
      libraryVersion,
      bumpLibrary,
      selectedBook,
      setSelectedBook,
      activeBookId,
      readerInitialLocator,
      openBookDetails,
      openBookReader,
      toast,
      showToast,
      dismissToast,
      reprocessingLibrary,
      triggerCoverBackfill,
      reprocessLibrary,
      isTauri,
    }),
    [
      settings,
      settingsLoaded,
      updateSettings,
      updateReaderPrefs,
      saveAppearancePreset,
      applyAppearancePreset,
      renameAppearancePreset,
      deleteAppearancePreset,
      reloadSettings,
      route,
      previousRoute,
      readerOriginRoute,
      navigate,
      searchQuery,
      libraryVersion,
      bumpLibrary,
      selectedBook,
      activeBookId,
      readerInitialLocator,
      openBookDetails,
      openBookReader,
      toast,
      showToast,
      dismissToast,
      reprocessingLibrary,
      triggerCoverBackfill,
      reprocessLibrary,
      isTauri,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAppStore(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppStore precisa estar dentro de <AppProvider>.');
  }
  return ctx;
}
