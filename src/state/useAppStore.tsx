import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { isTauriRuntime, tauriApi } from '@/services/tauriApi';
import { applyThemePalette, buildCustomTheme, BUILTIN_THEMES } from '@/styles/themes';
import type { AppSettings, BookItem, ReaderPreferences } from '@/types/domain';

export type AppRoute =
  | 'onboarding'
  | 'home'
  | 'library'
  | 'favorites'
  | 'collections'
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
  lineHeight: 1.65,
  marginSize: 'medium',
  textAlign: 'left',
  defaultMangaRtl: true,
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
};

interface AppContextValue {
  settings: AppSettings;
  settingsLoaded: boolean;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updateReaderPrefs: (patch: Partial<ReaderPreferences>) => Promise<void>;
  reloadSettings: () => Promise<void>;
  route: AppRoute;
  previousRoute: AppRoute;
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
  isTauri: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const isTauri = isTauriRuntime();
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(!isTauri);
  const [route, setRoute] = useState<AppRoute>('home');
  const [previousRoute, setPreviousRoute] = useState<AppRoute>('library');
  const [searchQuery, setSearchQuery] = useState('');
  const [libraryVersion, setLibraryVersion] = useState(0);
  const [selectedBook, setSelectedBook] = useState<BookItem | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [readerInitialLocator, setReaderInitialLocator] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastItem | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    let active = true;
    tauriApi
      .getAppSettings()
      .then((loaded) => {
        if (!active) return;
        setSettings({
          ...DEFAULT_SETTINGS,
          ...loaded,
          readerPrefs: { ...DEFAULT_READER_PREFS, ...loaded.readerPrefs },
        });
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
      setSettings((prev) => {
        const next: AppSettings = {
          ...prev,
          ...patch,
          readerPrefs: patch.readerPrefs
            ? { ...prev.readerPrefs, ...patch.readerPrefs }
            : prev.readerPrefs,
        };
        if (isTauri) {
          void tauriApi.saveAppSettings(next).catch((err: unknown) => {
            console.error('[useAppStore] Falha ao salvar ajustes:', err);
          });
        }
        return next;
      });
    },
    [isTauri],
  );

  const updateReaderPrefs = useCallback(
    async (patch: Partial<ReaderPreferences>) => {
      setSettings((prev) => {
        const next: AppSettings = {
          ...prev,
          readerPrefs: { ...prev.readerPrefs, ...patch },
        };
        if (isTauri) {
          void tauriApi.saveAppSettings(next).catch((err: unknown) => {
            console.error('[useAppStore] Falha ao salvar preferências de leitura:', err);
          });
        }
        return next;
      });
    },
    [isTauri],
  );

  const reloadSettings = useCallback(async () => {
    if (!isTauri) return;
    const loaded = await tauriApi.getAppSettings();
    setSettings({
      ...DEFAULT_SETTINGS,
      ...loaded,
      readerPrefs: { ...DEFAULT_READER_PREFS, ...loaded.readerPrefs },
    });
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

  const openBookReader = useCallback((bookId: string, initialLocator: string | null = null) => {
    setActiveBookId(bookId);
    setReaderInitialLocator(initialLocator);
    setRoute('reader');
  }, []);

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
      reloadSettings,
      route,
      previousRoute,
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
      isTauri,
    }),
    [
      settings,
      settingsLoaded,
      updateSettings,
      updateReaderPrefs,
      reloadSettings,
      route,
      previousRoute,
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
