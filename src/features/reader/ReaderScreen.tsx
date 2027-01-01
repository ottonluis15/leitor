import { Bookmark } from 'lucide-react';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { detectBookPlatform } from '@/services/bookProtocol';
import { detectBookDictionaryPair, extractLookupWord } from '@/services/dictionaryLanguage';
import { tauriApi } from '@/services/tauriApi';
import {
  getAndroidSystemBrightness,
  registerAndroidBackHandler,
  restoreAndroidScreenBrightness,
  setAndroidImmersiveMode,
  setAndroidScreenBrightness,
  setAndroidSuppressSelectionMenu,
} from '@/services/androidSystemUi';
import { useViewportInfo } from '@/hooks/useBreakpoint';
import { useAppStore } from '@/state/useAppStore';
import { buildCustomTheme, BUILTIN_THEMES } from '@/styles/themes';
import { HIGHLIGHT_COLORS } from '@/styles/highlightColors';
import { ErrorState } from '@/components/common/ErrorState';
import { ToastUndo } from '@/components/common/ToastUndo';
import {
  HighlightPopover,
  type TextSelectionInfo,
} from '@/components/annotations/HighlightPopover';
import { DrawingToolbar, type DrawingTool } from '@/components/annotations/DrawingToolbar';
import {
  parseDrawingPayload,
  serializeDrawingPayload,
} from '@/components/annotations/drawingGeometry';
import type { StabilizerLevel } from '@/components/annotations/strokeSmoothing';
import type { DrawingStroke, LayoutSnapshot } from '@/features/poc/anchorEngine';
import { ReaderAnnotationsProvider } from './ReaderAnnotationsContext';
import { ReaderBottomBar, ReaderTopBar } from './ReaderHud';
import { ReaderLeftPanel } from './ReaderLeftPanel';
import { ReaderAppearancePanel, type AppearancePanelTab } from './ReaderAppearancePanel';
import { ReaderSearchPanel } from './ReaderSearchPanel';
import { GoToPageModal } from './GoToPageModal';
import { ShortcutsModal } from './ShortcutsModal';
import { DictionaryLookupCard } from './DictionaryLookupCard';
import {
  computeComfortOverlays,
  resolveAndroidTargetBrightness,
} from './visualComfort';
import {
  getAppFullscreen,
  setAppFullscreen,
} from '@/services/fullscreenController';
import { computeShortcutZoom } from './zoomController';
const ReflowEngine = lazy(() =>
  import('./engines/ReflowEngine').then((m) => ({ default: m.ReflowEngine })),
);
const PdfEngine = lazy(() =>
  import('./engines/PdfEngine').then((m) => ({ default: m.PdfEngine })),
);
const ComicEngine = lazy(() =>
  import('./engines/ComicEngine').then((m) => ({ default: m.ComicEngine })),
);
import type {
  AnnotationItem,
  BookItem,
  BookmarkRecord,
  HighlightColorId,
  PerBookReaderPrefs,
} from '@/types/domain';
import type { ReaderHandle, ReaderLocation, TocItem } from './readerTypes';

export function ReaderScreen() {
  const {
    isTauri,
    settings,
    activeBookId,
    readerInitialLocator,
    updateReaderPrefs,
    readerOriginRoute,
    navigate,
    bumpLibrary,
    showToast,
  } = useAppStore();
  const viewport = useViewportInfo();

  const [book, setBook] = useState<BookItem | null>(null);
  const [perBookPrefs, setPerBookPrefs] = useState<PerBookReaderPrefs>({});
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [thumbnails, setThumbnails] = useState<Array<{ index: number; label: string; src: string }>>([]);
  const [location, setLocation] = useState<ReaderLocation | null>(null);
  const [initialPct, setInitialPct] = useState<number | null>(null);
  const [peekAnchor, setPeekAnchor] = useState<ReaderLocation | null>(null);
  const [hudVisible, setHudVisible] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearanceTab, setAppearanceTab] = useState<AppearancePanelTab>('appearance');
  const [focusedAnnotationId, setFocusedAnnotationId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [goToPageOpen, setGoToPageOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [lookupWord, setLookupWord] = useState<string | null>(null);
  const [selection, setSelection] = useState<TextSelectionInfo | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawingTool>('pen');
  const [drawColor, setDrawColor] = useState<string>(HIGHLIGHT_COLORS[0]!.solid);
  const [drawWidthScale, setDrawWidthScale] = useState(1);
  const [drawStabilizer, setDrawStabilizer] = useState<StabilizerLevel>('smooth');
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const engineRef = useRef<ReaderHandle | null>(null);
  const latestLocationRef = useRef<ReaderLocation | null>(null);
  const peekAnchorRef = useRef<ReaderLocation | null>(null);
  const commentEditingRef = useRef(false);
  const sessionStartRef = useRef<number>(0);
  const drawingSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const drawingIdByLocatorRef = useRef<Map<string, string>>(new Map());
  const annotationsRef = useRef<AnnotationItem[]>([]);
  const undoByPageRef = useRef<Map<string, DrawingStroke[][]>>(new Map());
  const redoByPageRef = useRef<Map<string, DrawingStroke[][]>>(new Map());
  const lastDrawnKeyRef = useRef<string>('');

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  useEffect(() => {
    peekAnchorRef.current = peekAnchor;
  }, [peekAnchor]);

  const isAndroid = detectBookPlatform() === 'android';

  // Sincroniza brilho nativo no Android (parte do sistema, nunca clareia ao reduzir e restaura ao sair).
  useEffect(() => {
    if (!isAndroid) return;
    const useSystem = settings.readerPrefs.useSystemBrightness ?? true;
    if (useSystem) {
      restoreAndroidScreenBrightness();
    } else {
      const baseline = getAndroidSystemBrightness();
      const target = resolveAndroidTargetBrightness(
        settings.readerPrefs.brightness ?? baseline ?? 0.5,
        false,
        baseline,
      );
      if (target !== null) {
        setAndroidScreenBrightness(target);
      } else {
        restoreAndroidScreenBrightness();
      }
    }
    return () => {
      restoreAndroidScreenBrightness();
    };
  }, [isAndroid, settings.readerPrefs.brightness, settings.readerPrefs.useSystemBrightness]);

  // Suprime apenas o menu flutuante nativo de seleção do Android enquanto o leitor está aberto,
  // mantendo a seleção e as alças ativas para exibir a barra de marca-texto do app.
  useEffect(() => {
    if (!isAndroid) return;
    setAndroidSuppressSelectionMenu(true);
    return () => {
      setAndroidSuppressSelectionMenu(false);
    };
  }, [isAndroid]);

  // Sincroniza estado de tela cheia (Desktop) e modo imersivo (Android), restaurando ao sair do leitor.
  useEffect(() => {
    let active = true;
    void getAppFullscreen().then((val) => {
      if (active) setIsFullscreen(val);
    });
    const onFullscreenChange = () => {
      if (!isAndroid) {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      active = false;
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      void setAppFullscreen(false);
      setAndroidImmersiveMode(false);
    };
  }, [isAndroid]);

  // Modo imersivo no Android: segue o botão Tela cheia explícito ou paisagem touch sem HUD.
  useEffect(() => {
    if (!isAndroid) return;
    if (isFullscreen || (viewport.isTouchLandscape && !hudVisible)) {
      setAndroidImmersiveMode(true);
    } else {
      setAndroidImmersiveMode(false);
    }
  }, [isAndroid, isFullscreen, viewport.isTouchLandscape, hudVisible]);

  const activePalette = useMemo(
    () =>
      settings.themeId === 'custom'
        ? buildCustomTheme(settings.customTheme)
        : BUILTIN_THEMES[settings.themeId],
    [settings.themeId, settings.customTheme],
  );

  useEffect(() => {
    if (!isTauri || !activeBookId) return;
    let active = true;
    sessionStartRef.current = Date.now();
    drawingIdByLocatorRef.current.clear();
    undoByPageRef.current.clear();
    redoByPageRef.current.clear();
    Promise.all([
      tauriApi.getBookDetails(activeBookId),
      tauriApi.getBookReaderPrefs(activeBookId),
      tauriApi.listAnnotations({ bookId: activeBookId, limit: 500 }),
    ])
      .then(([details, rawPrefs, anns]) => {
        if (!active) return;
        setPeekAnchor(null);
        setBook(details.book);
        setBookmarks(details.bookmarks);
        setAnnotations(anns);
        setInitialPct(details.progress?.percentage ?? details.book.progressPct ?? null);
        for (const a of anns) {
          if (a.kind === 'drawing') {
            drawingIdByLocatorRef.current.set(a.locatorValue, a.id);
          }
        }

        let parsed: PerBookReaderPrefs = {};
        if (rawPrefs) {
          try {
            parsed = JSON.parse(rawPrefs) as PerBookReaderPrefs;
          } catch {
            parsed = {};
          }
        }
        if (details.book.layoutType === 'comic' && parsed.rtl === undefined) {
          parsed.rtl =
            details.book.mediaType === 'manga' ? settings.readerPrefs.defaultMangaRtl : false;
        }
        setPerBookPrefs(parsed);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [isTauri, activeBookId, settings.readerPrefs.defaultMangaRtl]);

  const currentDrawingKey = location?.locatorValue
    ? location.locatorValue
    : book?.layoutType === 'fixed'
      ? '1'
      : book?.layoutType === 'comic'
        ? '0'
        : 'page-1';

  const syncHistoryFlags = useCallback((key: string) => {
    setHistoryState({
      canUndo: (undoByPageRef.current.get(key)?.length ?? 0) > 0,
      canRedo: (redoByPageRef.current.get(key)?.length ?? 0) > 0,
    });
  }, []);

  const canUndo = historyState.canUndo;
  const canRedo = historyState.canRedo;

  const flushProgress = useCallback(
    (loc: ReaderLocation | null, addSeconds = 0, force = false) => {
      if (!book || !loc || !isTauri) return;
      // No modo Page Flip (espiada), nunca sobrescreve o progresso salvo.
      if (peekAnchorRef.current && !force) return;
      void tauriApi.saveReadingProgress({
        bookId: book.id,
        locatorType: loc.locatorType,
        locatorValue: loc.locatorValue,
        chapterTitle: loc.chapterTitle,
        currentPage: loc.currentPage,
        totalPages: loc.totalPages,
        percentage: loc.percentage,
        addReadingSeconds: addSeconds,
      });
    },
    [book, isTauri],
  );

  // Salva progresso com debounce de 800 ms (suspenso em modo Page Flip)
  useEffect(() => {
    if (!location) return;
    latestLocationRef.current = location;
    if (peekAnchor) return;
    const timer = window.setTimeout(() => flushProgress(location, 0), 800);
    return () => window.clearTimeout(timer);
  }, [location, peekAnchor, flushProgress]);

  const handleBack = useCallback(() => {
    restoreAndroidScreenBrightness();
    setAndroidSuppressSelectionMenu(false);
    void setAppFullscreen(false);
    setIsFullscreen(false);
    const elapsedSec = Math.max(0, Math.round((Date.now() - sessionStartRef.current) / 1000));
    const anchor = peekAnchorRef.current;
    // Se sair enquanto folheava, salva o tempo na posição original sem corromper o progresso.
    flushProgress(anchor ?? latestLocationRef.current, elapsedSec, true);
    bumpLibrary();
    navigate(readerOriginRoute === 'home' ? 'home' : 'library');
  }, [bumpLibrary, flushProgress, navigate, readerOriginRoute]);

  // Botão/gesto Voltar do Android: fecha painel/menu aberto primeiro; se nada aberto, salva e volta à origem.
  useEffect(() => {
    return registerAndroidBackHandler(() => {
      if (shortcutsOpen) {
        setShortcutsOpen(false);
        return true;
      }
      if (goToPageOpen) {
        setGoToPageOpen(false);
        return true;
      }
      if (lookupWord) {
        setLookupWord(null);
        return true;
      }
      if (selection) {
        commentEditingRef.current = false;
        setSelection(null);
        return true;
      }
      if (leftOpen) {
        setLeftOpen(false);
        return true;
      }
      if (appearanceOpen) {
        setAppearanceOpen(false);
        setFocusedAnnotationId(null);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (drawMode) {
        setDrawMode(false);
        return true;
      }
      handleBack();
      return true;
    });
  }, [
    shortcutsOpen,
    goToPageOpen,
    lookupWord,
    selection,
    leftOpen,
    appearanceOpen,
    searchOpen,
    drawMode,
    handleBack,
  ]);

  const isRtlComic = book?.layoutType === 'comic' && Boolean(perBookPrefs.rtl);

  const handleSideTap = useCallback(
    (side: 'left' | 'right') => {
      if (drawMode) return;
      const goPrev = isRtlComic ? side === 'right' : side === 'left';
      if (goPrev) engineRef.current?.prev();
      else engineRef.current?.next();
    },
    [drawMode, isRtlComic],
  );

  const handleChangePerBookPrefs = useCallback(
    (patch: Partial<PerBookReaderPrefs>) => {
      setPerBookPrefs((prev) => {
        const next = { ...prev, ...patch };
        if (book && isTauri) {
          void tauriApi.saveBookReaderPrefs(book.id, JSON.stringify(next));
        }
        return next;
      });
    },
    [book, isTauri],
  );

  const handleToggleFullscreen = useCallback(async () => {
    const next = await setAppFullscreen(!isFullscreen);
    setIsFullscreen(next);
  }, [isFullscreen]);

  const handleSetReflowFontSize = useCallback(
    (nextSize: number) => {
      const clamped = Math.max(12, Math.min(36, Math.round(nextSize)));
      void updateReaderPrefs({ fontSizePx: clamped });
    },
    [updateReaderPrefs],
  );

  const handleAdjustZoom = useCallback(
    (delta: number | 'reset') => {
      if (!book) return;
      const action: 'in' | 'out' | 'reset' =
        delta === 'reset' ? 'reset' : delta > 0 ? 'in' : 'out';
      if (book.layoutType === 'reflowable') {
        const nextSize = computeShortcutZoom(settings.readerPrefs.fontSizePx, action, 'reflow');
        void updateReaderPrefs({ fontSizePx: nextSize });
        return;
      }
      const currentZoom = perBookPrefs.zoom ?? 1;
      const nextZoom = computeShortcutZoom(currentZoom, action, 'spatial');
      handleChangePerBookPrefs({ zoom: nextZoom });
    },
    [book, settings.readerPrefs.fontSizePx, perBookPrefs.zoom, updateReaderPrefs, handleChangePerBookPrefs],
  );

  const handleTogglePeek = useCallback(() => {
    setPeekAnchor((prev) => {
      if (prev) {
        // Sai do modo Page Flip mantendo o progresso na posição atual.
        if (latestLocationRef.current) {
          flushProgress(latestLocationRef.current, 0, true);
        }
        showToast({ message: 'Progresso atualizado para esta página.' });
        return null;
      }
      const current = latestLocationRef.current;
      if (!current) return null;
      showToast({ message: 'Modo Page Flip ativo: seu progresso não será alterado.' });
      return current;
    });
  }, [flushProgress, showToast]);

  const handleReturnToPeekAnchor = useCallback(() => {
    const anchor = peekAnchorRef.current;
    if (!anchor) return;
    setPeekAnchor(null);
    peekAnchorRef.current = null;
    engineRef.current?.goToLocator(anchor.locatorValue);
    showToast({ message: 'Você voltou para onde estava.' });
  }, [showToast]);

  const handleToggleBookmark = useCallback(async () => {
    if (!book || !location) return;
    const existing = bookmarks.find((b) => b.locatorValue === location.locatorValue);
    if (existing) {
      await tauriApi.deleteBookmark(existing.id);
      setBookmarks((prev) => prev.filter((b) => b.id !== existing.id));
      showToast({ message: 'Marcador removido.' });
    } else {
      const label =
        location.chapterTitle ??
        (location.currentPage ? `Página ${location.currentPage}` : `${Math.round(location.percentage)}%`);
      const created = await tauriApi.addBookmark({
        bookId: book.id,
        locatorType: location.locatorType,
        locatorValue: location.locatorValue,
        label,
        excerpt: null,
        pageNumber: location.currentPage,
        percentage: location.percentage,
      });
      setBookmarks((prev) => [created, ...prev]);
      showToast({ message: 'Marcador adicionado.' });
    }
  }, [book, bookmarks, location, showToast]);

  const handleTextSelected = useCallback(
    (sel: TextSelectionInfo | null) => {
      if (drawMode) return;
      // Não fecha o popover enquanto o usuário estiver digitando/editando um comentário!
      if (sel === null && commentEditingRef.current) return;
      setSelection(sel);
    },
    [drawMode],
  );

  const handleHighlight = useCallback(
    async (
      color: HighlightColorId,
      noteText: string | null,
      targetSelection?: TextSelectionInfo,
    ) => {
      const activeSel = targetSelection ?? selection;
      if (!book || !activeSel || !isTauri) return;
      try {
        const created = await tauriApi.createAnnotation({
          bookId: book.id,
          kind: noteText ? 'note' : 'highlight',
          color,
          locatorType: activeSel.locatorType,
          locatorValue: activeSel.locatorValue,
          quoteExact: activeSel.quoteExact,
          quotePrefix: activeSel.quotePrefix || null,
          quoteSuffix: activeSel.quoteSuffix || null,
          noteText,
          rectsJson:
            activeSel.rects && activeSel.rects.length > 0 ? JSON.stringify(activeSel.rects) : null,
          chapterTitle: activeSel.chapterTitle,
          pageNumber: activeSel.pageNumber,
          percentage: activeSel.percentage,
        });
        setAnnotations((prev) => [created, ...prev]);
        commentEditingRef.current = false;
        setSelection(null);
        window.getSelection()?.removeAllRanges();
        showToast({ message: noteText ? 'Comentário salvo.' : 'Grifo adicionado.' });
      } catch (err) {
        showToast({ message: err instanceof Error ? err.message : String(err) });
      }
    },
    [book, isTauri, selection, showToast],
  );

  const handleUpdateAnnotation = useCallback(
    async (id: string, patch: { color?: HighlightColorId; noteText?: string }) => {
      try {
        const updated = await tauriApi.updateAnnotation({
          id,
          color: patch.color,
          noteText: patch.noteText,
        });
        setAnnotations((prev) => prev.map((a) => (a.id === id ? updated : a)));
        showToast({ message: 'Anotação atualizada.' });
      } catch (err) {
        showToast({ message: err instanceof Error ? err.message : String(err) });
      }
    },
    [showToast],
  );

  const persistDrawingForPage = useCallback(
    (locatorKey: string, nextStrokes: DrawingStroke[], snapshot?: LayoutSnapshot) => {
      if (!book || !isTauri) return;

      const locType =
        book.layoutType === 'fixed'
          ? 'pdf_page'
          : book.layoutType === 'comic'
            ? 'comic_page'
            : 'cfi';
      const numericPage =
        book.layoutType === 'fixed'
          ? Number.parseInt(locatorKey, 10) || null
          : book.layoutType === 'comic'
            ? (Number.parseInt(locatorKey, 10) || 0) + 1
            : (latestLocationRef.current?.currentPage ?? null);
      const chapterTitle =
        book.layoutType === 'reflowable' ? (latestLocationRef.current?.chapterTitle ?? null) : null;
      const percentage =
        numericPage && latestLocationRef.current?.totalPages
          ? (numericPage / latestLocationRef.current.totalPages) * 100
          : (latestLocationRef.current?.percentage ?? null);

      const existing = annotationsRef.current.find(
        (a) => a.kind === 'drawing' && a.locatorValue === locatorKey,
      );
      const prevPayload = parseDrawingPayload(existing?.drawingJson ?? null);
      const payloadJson = serializeDrawingPayload({
        strokes: nextStrokes,
        originLayout: snapshot ?? prevPayload.originLayout,
      });

      const existingId = drawingIdByLocatorRef.current.get(locatorKey);
      if (existingId) {
        setAnnotations((prev) =>
          prev.map((a) =>
            a.id === existingId ? { ...a, drawingJson: payloadJson, updatedAt: Date.now() } : a,
          ),
        );
      }

      drawingSaveChainRef.current = drawingSaveChainRef.current.then(async () => {
        try {
          const knownId = drawingIdByLocatorRef.current.get(locatorKey);
          if (knownId) {
            const updated = await tauriApi.updateAnnotation({
              id: knownId,
              drawingJson: payloadJson,
            });
            setAnnotations((prev) => prev.map((a) => (a.id === knownId ? updated : a)));
          } else if (nextStrokes.length > 0) {
            const created = await tauriApi.createAnnotation({
              bookId: book.id,
              kind: 'drawing',
              color: drawColor,
              locatorType: locType,
              locatorValue: locatorKey,
              drawingJson: payloadJson,
              chapterTitle,
              pageNumber: numericPage,
              percentage,
            });
            drawingIdByLocatorRef.current.set(locatorKey, created.id);
            setAnnotations((prev) => [created, ...prev]);
          }
        } catch (err) {
          showToast({ message: err instanceof Error ? err.message : String(err) });
        }
      });
    },
    [book, drawColor, isTauri, showToast],
  );

  const handleCommitPageStrokes = useCallback(
    (locatorKey: string, nextStrokes: DrawingStroke[], snapshot: LayoutSnapshot) => {
      const existing = annotationsRef.current.find(
        (a) => a.kind === 'drawing' && a.locatorValue === locatorKey,
      );
      const prevStrokes = parseDrawingPayload(existing?.drawingJson ?? null).strokes;

      const stack = undoByPageRef.current.get(locatorKey) ?? [];
      undoByPageRef.current.set(locatorKey, [...stack.slice(-29), prevStrokes]);
      redoByPageRef.current.set(locatorKey, []);
      lastDrawnKeyRef.current = locatorKey;
      syncHistoryFlags(locatorKey);

      persistDrawingForPage(locatorKey, nextStrokes, snapshot);
    },
    [persistDrawingForPage, syncHistoryFlags],
  );

  const handleUndoStroke = useCallback(() => {
    const key = lastDrawnKeyRef.current || currentDrawingKey;
    const undoStack = undoByPageRef.current.get(key);
    if (!undoStack || undoStack.length === 0) return;

    const existing = annotationsRef.current.find(
      (a) => a.kind === 'drawing' && a.locatorValue === key,
    );
    const currentStrokes = parseDrawingPayload(existing?.drawingJson ?? null).strokes;
    const previous = undoStack[undoStack.length - 1]!;

    undoByPageRef.current.set(key, undoStack.slice(0, -1));
    const redoStack = redoByPageRef.current.get(key) ?? [];
    redoByPageRef.current.set(key, [...redoStack.slice(-29), currentStrokes]);
    syncHistoryFlags(key);

    persistDrawingForPage(key, previous);
  }, [currentDrawingKey, persistDrawingForPage, syncHistoryFlags]);

  const handleRedoStroke = useCallback(() => {
    const key = lastDrawnKeyRef.current || currentDrawingKey;
    const redoStack = redoByPageRef.current.get(key);
    if (!redoStack || redoStack.length === 0) return;

    const existing = annotationsRef.current.find(
      (a) => a.kind === 'drawing' && a.locatorValue === key,
    );
    const currentStrokes = parseDrawingPayload(existing?.drawingJson ?? null).strokes;
    const restored = redoStack[redoStack.length - 1]!;

    redoByPageRef.current.set(key, redoStack.slice(0, -1));
    const undoStack = undoByPageRef.current.get(key) ?? [];
    undoByPageRef.current.set(key, [...undoStack.slice(-29), currentStrokes]);
    syncHistoryFlags(key);

    persistDrawingForPage(key, restored);
  }, [currentDrawingKey, persistDrawingForPage, syncHistoryFlags]);

  const handleDeleteAnnotation = useCallback(
    async (ann: AnnotationItem) => {
      await tauriApi.softDeleteAnnotation(ann.id);
      if (ann.kind === 'drawing') {
        drawingIdByLocatorRef.current.delete(ann.locatorValue);
      }
      setAnnotations((prev) => prev.filter((a) => a.id !== ann.id));
      showToast({
        message: 'Anotação removida.',
        undoLabel: 'Desfazer',
        onUndo: () => {
          void tauriApi.restoreAnnotation(ann.id).then(() => {
            if (ann.kind === 'drawing') {
              drawingIdByLocatorRef.current.set(ann.locatorValue, ann.id);
            }
            setAnnotations((prev) => [ann, ...prev]);
          });
        },
      });
    },
    [showToast],
  );

  const handleOpenAnnotation = useCallback((ann: AnnotationItem) => {
    setFocusedAnnotationId(ann.id);
    setAppearanceTab('annotations');
    setAppearanceOpen(true);
  }, []);

  const handleToggleDrawMode = useCallback(() => {
    commentEditingRef.current = false;
    setSelection(null);
    setDrawMode((prev) => {
      const next = !prev;
      if (next) setHudVisible(true);
      return next;
    });
  }, []);

  // Handler unificado de atalhos no PC (também acionado pelo iframe do ReflowEngine)
  const handleReaderKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      const keyLower = e.key.toLowerCase();

      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
        } else if (goToPageOpen) {
          setGoToPageOpen(false);
        } else if (selection) {
          commentEditingRef.current = false;
          setSelection(null);
        } else if (drawMode) {
          setDrawMode(false);
        } else if (leftOpen || appearanceOpen || searchOpen) {
          setLeftOpen(false);
          setAppearanceOpen(false);
          setSearchOpen(false);
        } else if (isFullscreen) {
          void setAppFullscreen(false);
          setIsFullscreen(false);
        } else {
          setHudVisible((v) => !v);
        }
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        void handleToggleFullscreen();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        handleAdjustZoom(0.15);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        handleAdjustZoom(-0.15);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        handleAdjustZoom('reset');
        return;
      }

      if (drawMode && (e.ctrlKey || e.metaKey) && keyLower === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoStroke();
        else handleUndoStroke();
        return;
      }
      if (drawMode && (e.ctrlKey || e.metaKey) && keyLower === 'y') {
        e.preventDefault();
        handleRedoStroke();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && keyLower === 'f') {
        e.preventDefault();
        setSearchOpen((v) => !v);
        setHudVisible(true);
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (keyLower === 'd') {
        handleToggleDrawMode();
        return;
      }
      if (keyLower === 't') {
        setLeftOpen((v) => !v);
        return;
      }
      if (keyLower === 'g') {
        setGoToPageOpen(true);
        return;
      }
      if (keyLower === 'b') {
        void handleToggleBookmark();
        return;
      }

      if (drawMode) return;

      if (e.key === 'ArrowLeft') {
        handleSideTap('left');
      } else if (e.key === 'ArrowRight') {
        handleSideTap('right');
      } else if (e.key === ' ' || e.key === 'PageDown') {
        e.preventDefault();
        if (e.shiftKey) engineRef.current?.prev();
        else engineRef.current?.next();
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        engineRef.current?.prev();
      } else if (e.key === 'Home') {
        e.preventDefault();
        engineRef.current?.goToFraction(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        engineRef.current?.goToFraction(1);
      }
    },
    [
      shortcutsOpen,
      goToPageOpen,
      selection,
      drawMode,
      leftOpen,
      appearanceOpen,
      searchOpen,
      isFullscreen,
      handleToggleFullscreen,
      handleAdjustZoom,
      handleRedoStroke,
      handleUndoStroke,
      handleToggleDrawMode,
      handleToggleBookmark,
      handleSideTap,
    ],
  );

  useEffect(() => {
    window.addEventListener('keydown', handleReaderKeyDown);
    return () => window.removeEventListener('keydown', handleReaderKeyDown);
  }, [handleReaderKeyDown]);

  // PC: evita que Ctrl+rolagem aplique zoom nativo na interface inteira (Item 9).
  useEffect(() => {
    const onGlobalWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };
    window.addEventListener('wheel', onGlobalWheel, { passive: false });
    return () => window.removeEventListener('wheel', onGlobalWheel);
  }, []);

  const drawConfig = useMemo(
    () => ({
      active: drawMode,
      tool: drawTool,
      color: drawColor,
      widthScale: drawWidthScale,
      stabilizer: drawStabilizer,
    }),
    [drawMode, drawTool, drawColor, drawWidthScale, drawStabilizer],
  );

  if (error) {
    return (
      <div className="flex h-full items-center justify-center bg-bg p-6">
        <ErrorState message={error} onRetry={handleBack} />
      </div>
    );
  }

  if (!book) {
    return (
      <div className="flex h-full items-center justify-center bg-bg text-sm text-text-muted">
        Preparando leitor...
      </div>
    );
  }

  const effectiveFlow = perBookPrefs.flowMode ?? settings.readerPrefs.flowMode;
  const activeDictionaryPair =
    perBookPrefs.dictionaryPair ?? detectBookDictionaryPair(book.language);
  const comfort = computeComfortOverlays({
    brightness: settings.readerPrefs.brightness ?? 1,
    useSystemBrightness: settings.readerPrefs.useSystemBrightness ?? true,
    lightTemperature: settings.readerPrefs.lightTemperature ?? 0,
    isAndroid,
    isOled: settings.themeId === 'oled',
  });
  const isBookmarked = Boolean(
    location && bookmarks.some((b) => b.locatorValue === location.locatorValue),
  );
  const hasChapters = toc.length > 0;
  const getPageThumbnail =
    book.layoutType === 'reflowable'
      ? undefined
      : (p: number) => engineRef.current?.getPageThumbnail?.(p) ?? Promise.resolve(null);

  const navigateToPageNumber = (page: number, peek = false) => {
    if (peek && !peekAnchorRef.current && latestLocationRef.current) {
      setPeekAnchor(latestLocationRef.current);
      peekAnchorRef.current = latestLocationRef.current;
    }
    if (engineRef.current?.goToPage) {
      engineRef.current.goToPage(page);
    } else {
      const locator = book.layoutType === 'comic' ? String(page - 1) : String(page);
      engineRef.current?.goToLocator(locator);
    }
  };

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-bg text-text"
      onMouseMove={(e) => {
        if (e.clientY <= 36) {
          setHudVisible(true);
        }
      }}
    >
      <ReaderTopBar
        visible={hudVisible}
        title={book.title}
        isBookmarked={isBookmarked}
        drawMode={drawMode}
        peekActive={Boolean(peekAnchor)}
        isFullscreen={isFullscreen}
        showShortcutsButton={viewport.isDesktop}
        onBack={handleBack}
        onToggleLeftPanel={() => setLeftOpen(true)}
        onToggleSearch={() => setSearchOpen((v) => !v)}
        onToggleBookmark={() => void handleToggleBookmark()}
        onToggleDrawMode={handleToggleDrawMode}
        onTogglePeek={handleTogglePeek}
        onToggleFullscreen={() => void handleToggleFullscreen()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleAppearance={() => setAppearanceOpen(true)}
      />

      <ReaderAnnotationsProvider
        annotations={annotations}
        drawConfig={drawConfig}
        onCommitPageStrokes={handleCommitPageStrokes}
        onAnnotationClick={handleOpenAnnotation}
      >
        <main className="relative min-h-0 flex-1 overflow-hidden">
          <Suspense
            fallback={
              <div className="flex h-full items-center justify-center bg-bg text-sm text-text-muted">
                Preparando motor de leitura...
              </div>
            }
          >
            {book.layoutType === 'reflowable' && (
              <ReflowEngine
                ref={engineRef}
                book={book}
                palette={activePalette}
                prefs={settings.readerPrefs}
                flowMode={effectiveFlow}
                doublePage={Boolean(perBookPrefs.doublePage) && (viewport.isLandscape || viewport.isDesktop)}
                initialLocator={readerInitialLocator}
                initialPercentage={initialPct}
                tempOverlayColor={comfort.tempOverlayColor}
                isOledTheme={settings.themeId === 'oled'}
                annotations={annotations}
                onLocationChange={setLocation}
                onTocLoaded={setToc}
                onCenterTap={() => setHudVisible((v) => !v)}
                onSideTap={handleSideTap}
                onTextSelected={handleTextSelected}
                onAnnotationClick={handleOpenAnnotation}
                onExternalLink={(url) =>
                  showToast({ message: `Link externo bloqueado por segurança: ${url}` })
                }
                onKeyDown={handleReaderKeyDown}
                onDoubleTapZoom={() => handleAdjustZoom(settings.readerPrefs.fontSizePx >= 24 ? 'reset' : 1)}
                onWheelZoom={(dir) => handleAdjustZoom(dir)}
                onFontSizeChange={handleSetReflowFontSize}
              />
            )}

            {book.layoutType === 'fixed' && (
              <PdfEngine
                ref={engineRef}
                book={book}
                flowMode={effectiveFlow}
                pageTurnAnimation={settings.readerPrefs.pageTurnAnimation}
                fitMode={perBookPrefs.fitMode ?? 'height'}
                zoom={perBookPrefs.zoom ?? 1}
                doublePage={Boolean(perBookPrefs.doublePage)}
                isTouchLandscape={viewport.isTouchLandscape}
                pagesLoadedAtOnce={settings.readerPrefs.pagesLoadedAtOnce ?? 3}
                initialLocator={readerInitialLocator}
                disableTapZones={drawMode}
                tempOverlayColor={comfort.tempOverlayColor}
                isOledTheme={settings.themeId === 'oled'}
                onZoomChange={(nextZoom) => handleChangePerBookPrefs({ zoom: nextZoom })}
                onLocationChange={setLocation}
                onTocLoaded={setToc}
                onThumbnailsLoaded={setThumbnails}
                onTextSelected={handleTextSelected}
                onCenterTap={() => setHudVisible((v) => !v)}
                onSideTap={handleSideTap}
              />
            )}

            {book.layoutType === 'comic' && (
              <ComicEngine
                ref={engineRef}
                book={book}
                flowMode={effectiveFlow}
                pageTurnAnimation={settings.readerPrefs.pageTurnAnimation}
                rtl={Boolean(perBookPrefs.rtl)}
                doublePage={Boolean(perBookPrefs.doublePage)}
                fitMode={perBookPrefs.fitMode ?? 'height'}
                zoom={perBookPrefs.zoom ?? 1}
                pagesLoadedAtOnce={settings.readerPrefs.pagesLoadedAtOnce ?? 3}
                initialLocator={readerInitialLocator}
                disableTapZones={drawMode}
                tempOverlayColor={comfort.tempOverlayColor}
                isOledTheme={settings.themeId === 'oled'}
                onZoomChange={(nextZoom) => handleChangePerBookPrefs({ zoom: nextZoom })}
                onLocationChange={setLocation}
                onTocLoaded={setToc}
                onThumbnailsLoaded={setThumbnails}
                onCenterTap={() => setHudVisible((v) => !v)}
                onSideTap={handleSideTap}
              />
            )}
          </Suspense>

          {/* Fita de marcador visível no canto superior direito mesmo com HUD oculto */}
          {isBookmarked && (
            <button
              type="button"
              onClick={() => void handleToggleBookmark()}
              aria-label="Página marcada. Toque para remover o marcador."
              className={`absolute right-[calc(10px+var(--safe-right))] z-30 flex h-11 w-11 items-start justify-center rounded-[var(--radius-sm)] transition-[top,opacity] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                hudVisible ? 'top-1.5' : 'top-[calc(4px+var(--safe-top))]'
              }`}
            >
              <span className="flex h-8 w-6 items-center justify-center rounded-b-[6px] rounded-t-[2px] bg-accent-solid text-on-accent shadow-md ring-1 ring-bg/40">
                <Bookmark className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </span>
            </button>
          )}

          {/* Pílula flutuante do modo Page Flip (espiar sem alterar o progresso salvo) */}
          {peekAnchor && (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-[var(--radius-pill)] border border-accent/60 bg-bg/95 px-3.5 py-2 text-xs shadow-xl backdrop-blur"
            >
              <span className="text-text-muted">
                Folheando (salvo em{' '}
                {peekAnchor.currentPage
                  ? `Pág. ${peekAnchor.currentPage}`
                  : `${Math.round(peekAnchor.percentage)}%`}
                )
              </span>
              <button
                type="button"
                onClick={handleReturnToPeekAnchor}
                className="touch-target rounded-[var(--radius-pill)] bg-accent-solid px-3 text-xs font-medium text-on-accent hover:opacity-90"
              >
                Voltar para onde eu estava
              </button>
              <button
                type="button"
                onClick={handleTogglePeek}
                className="touch-target rounded-[var(--radius-pill)] border border-border px-3 text-xs font-medium text-text hover:bg-bg-subtle"
              >
                Continuar daqui
              </button>
            </div>
          )}

          {/* Overlay não-destrutivo de brilho (somente desktop; temperatura agora é aplicada sobre a página) */}
          {comfort.dimOpacity > 0.005 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 bg-black"
              style={{ opacity: comfort.dimOpacity }}
            />
          )}
        </main>
      </ReaderAnnotationsProvider>

      <ReaderBottomBar
        visible={hudVisible}
        title={book.title}
        location={location}
        rtl={isRtlComic}
        hasChapters={hasChapters}
        onPrevChapter={() => engineRef.current?.prevChapter?.()}
        onNextChapter={() => engineRef.current?.nextChapter?.()}
        onOpenGoToPage={() => setGoToPageOpen(true)}
        getPageThumbnail={getPageThumbnail}
        onSeekPage={(page) => navigateToPageNumber(page)}
        onSeekFraction={(frac) => engineRef.current?.goToFraction(frac)}
      />

      {drawMode && (
        <DrawingToolbar
          tool={drawTool}
          color={drawColor}
          widthScale={drawWidthScale}
          stabilizer={drawStabilizer}
          canUndo={canUndo}
          canRedo={canRedo}
          onToolChange={setDrawTool}
          onColorChange={setDrawColor}
          onWidthScaleChange={setDrawWidthScale}
          onStabilizerChange={setDrawStabilizer}
          onUndo={handleUndoStroke}
          onRedo={handleRedoStroke}
          onDone={() => setDrawMode(false)}
        />
      )}

      <HighlightPopover
        selection={drawMode ? null : selection}
        onNoteModeChange={(open) => {
          commentEditingRef.current = open;
        }}
        onHighlight={(color, noteText, target) => void handleHighlight(color, noteText, target)}
        onCopy={(text) => {
          void navigator.clipboard?.writeText(text).then(
            () => showToast({ message: 'Texto copiado.' }),
            () => showToast({ message: 'Não foi possível copiar o texto.' }),
          );
          commentEditingRef.current = false;
          setSelection(null);
        }}
        onLookupDictionary={(raw) => {
          const cleaned = extractLookupWord(raw);
          if (!cleaned) {
            showToast({ message: 'Selecione uma palavra ou expressão curta (até 3 palavras).' });
            return;
          }
          commentEditingRef.current = false;
          setSelection(null);
          setLookupWord(cleaned);
        }}
        onClose={() => {
          commentEditingRef.current = false;
          setSelection(null);
        }}
      />

      <ReaderLeftPanel
        open={leftOpen}
        onClose={() => setLeftOpen(false)}
        toc={toc}
        bookmarks={bookmarks}
        thumbnails={thumbnails}
        currentLocation={location}
        totalPages={location?.totalPages ?? null}
        getPageThumbnail={getPageThumbnail}
        onSelectToc={(href, opts) => {
          if (opts?.peek && !peekAnchorRef.current && latestLocationRef.current) {
            setPeekAnchor(latestLocationRef.current);
            peekAnchorRef.current = latestLocationRef.current;
          }
          engineRef.current?.goToLocator(href);
        }}
        onSelectBookmark={(bm) => engineRef.current?.goToLocator(bm.locatorValue)}
        onDeleteBookmark={(id) => {
          void tauriApi.deleteBookmark(id).then(() => {
            setBookmarks((prev) => prev.filter((b) => b.id !== id));
          });
        }}
        onSelectPage={(idx, opts) => navigateToPageNumber(idx + 1, Boolean(opts?.peek))}
      />

      <ReaderAppearancePanel
        open={appearanceOpen}
        onClose={() => {
          setAppearanceOpen(false);
          setFocusedAnnotationId(null);
        }}
        activeTab={appearanceTab}
        onTabChange={setAppearanceTab}
        layoutType={book.layoutType}
        perBookPrefs={perBookPrefs}
        onChangePerBookPrefs={handleChangePerBookPrefs}
        annotations={annotations}
        focusedAnnotationId={focusedAnnotationId}
        onSelectAnnotation={(ann) => engineRef.current?.goToLocator(ann.locatorValue)}
        onUpdateAnnotation={handleUpdateAnnotation}
        onDeleteAnnotation={(ann) => void handleDeleteAnnotation(ann)}
      />

      <ReaderSearchPanel
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        supported={book.layoutType !== 'comic'}
        onSearch={(q) => engineRef.current?.search?.(q) ?? Promise.resolve([])}
        onSelectHit={(locator) => engineRef.current?.goToLocator(locator)}
        onClear={() => engineRef.current?.clearSearch?.()}
      />

      <GoToPageModal
        open={goToPageOpen}
        currentPage={location?.currentPage ?? 1}
        totalPages={location?.totalPages ?? null}
        onClose={() => setGoToPageOpen(false)}
        onGoToPage={(page) => navigateToPageNumber(page)}
        onPeekPage={(page) => navigateToPageNumber(page, true)}
      />

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      <DictionaryLookupCard
        word={lookupWord}
        pair={activeDictionaryPair}
        bookId={book.id}
        bookTitle={book.title}
        onChangePair={(nextPair) => handleChangePerBookPrefs({ dictionaryPair: nextPair })}
        onClose={() => setLookupWord(null)}
      />

      <ToastUndo />
    </div>
  );
}
