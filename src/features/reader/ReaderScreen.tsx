import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tauriApi } from '@/services/tauriApi';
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
import { ReflowEngine } from './engines/ReflowEngine';
import { PdfEngine } from './engines/PdfEngine';
import { ComicEngine } from './engines/ComicEngine';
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
    openBookDetails,
    navigate,
    bumpLibrary,
    showToast,
  } = useAppStore();

  const [book, setBook] = useState<BookItem | null>(null);
  const [perBookPrefs, setPerBookPrefs] = useState<PerBookReaderPrefs>({});
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [thumbnails, setThumbnails] = useState<Array<{ index: number; label: string; src: string }>>([]);
  const [location, setLocation] = useState<ReaderLocation | null>(null);
  const [hudVisible, setHudVisible] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearanceTab, setAppearanceTab] = useState<AppearancePanelTab>('appearance');
  const [focusedAnnotationId, setFocusedAnnotationId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [selection, setSelection] = useState<TextSelectionInfo | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawingTool>('pen');
  const [drawColor, setDrawColor] = useState<string>(HIGHLIGHT_COLORS[0]!.solid);
  const [drawWidthScale, setDrawWidthScale] = useState(1);
  const [drawStabilizer, setDrawStabilizer] = useState<StabilizerLevel>('smooth');
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
  const [error, setError] = useState<string | null>(null);

  const engineRef = useRef<ReaderHandle | null>(null);
  const latestLocationRef = useRef<ReaderLocation | null>(null);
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
        setBook(details.book);
        setBookmarks(details.bookmarks);
        setAnnotations(anns);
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
    (loc: ReaderLocation | null, addSeconds = 0) => {
      if (!book || !loc || !isTauri) return;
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

  // Salva progresso com debounce de 800 ms
  useEffect(() => {
    if (!location) return;
    latestLocationRef.current = location;
    const timer = window.setTimeout(() => flushProgress(location, 0), 800);
    return () => window.clearTimeout(timer);
  }, [location, flushProgress]);

  const handleBack = useCallback(() => {
    const elapsedSec = Math.max(0, Math.round((Date.now() - sessionStartRef.current) / 1000));
    flushProgress(latestLocationRef.current, elapsedSec);
    bumpLibrary();
    if (activeBookId) openBookDetails(activeBookId);
    else navigate('library');
  }, [activeBookId, bumpLibrary, flushProgress, navigate, openBookDetails]);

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

  const handleHighlight = useCallback(
    async (color: HighlightColorId, noteText: string | null) => {
      if (!book || !selection || !isTauri) return;
      try {
        const created = await tauriApi.createAnnotation({
          bookId: book.id,
          kind: noteText ? 'note' : 'highlight',
          color,
          locatorType: selection.locatorType,
          locatorValue: selection.locatorValue,
          quoteExact: selection.quoteExact,
          quotePrefix: selection.quotePrefix || null,
          quoteSuffix: selection.quoteSuffix || null,
          noteText,
          rectsJson: selection.rects && selection.rects.length > 0 ? JSON.stringify(selection.rects) : null,
          chapterTitle: selection.chapterTitle,
          pageNumber: selection.pageNumber,
          percentage: selection.percentage,
        });
        setAnnotations((prev) => [created, ...prev]);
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

      // Atualização otimista local (apenas o overlay inscrito nesta locatorKey re-renderiza via store!).
      const existingId = drawingIdByLocatorRef.current.get(locatorKey);
      if (existingId) {
        setAnnotations((prev) =>
          prev.map((a) =>
            a.id === existingId ? { ...a, drawingJson: payloadJson, updatedAt: Date.now() } : a,
          ),
        );
      }

      // Fila serializada para evitar duplicação em traços rápidos na mesma página.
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
    setSelection(null);
    setDrawMode((prev) => {
      const next = !prev;
      if (next) setHudVisible(true);
      return next;
    });
  }, []);

  const handleChangePerBookPrefs = (patch: Partial<PerBookReaderPrefs>) => {
    setPerBookPrefs((prev) => {
      const next = { ...prev, ...patch };
      if (book && isTauri) {
        void tauriApi.saveBookReaderPrefs(book.id, JSON.stringify(next));
      }
      return next;
    });
  };

  // Atalhos de teclado no desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'Escape') {
        if (selection) {
          setSelection(null);
        } else if (drawMode) {
          setDrawMode(false);
        } else if (leftOpen || appearanceOpen || searchOpen) {
          setLeftOpen(false);
          setAppearanceOpen(false);
          setSearchOpen(false);
        } else {
          setHudVisible((v) => !v);
        }
        return;
      }

      if (drawMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoStroke();
        else handleUndoStroke();
        return;
      }
      if (drawMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoStroke();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen((v) => !v);
        setHudVisible(true);
        return;
      }

      if (e.key.toLowerCase() === 'd' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        handleToggleDrawMode();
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
      } else if (e.key.toLowerCase() === 'b') {
        void handleToggleBookmark();
      } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) {
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
          void document.exitFullscreen?.().catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    selection,
    drawMode,
    leftOpen,
    appearanceOpen,
    searchOpen,
    handleSideTap,
    handleToggleBookmark,
    handleToggleDrawMode,
    handleUndoStroke,
    handleRedoStroke,
  ]);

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
  const isBookmarked = Boolean(
    location && bookmarks.some((b) => b.locatorValue === location.locatorValue),
  );

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden bg-[#18191B] text-text"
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
        onBack={handleBack}
        onToggleLeftPanel={() => setLeftOpen(true)}
        onToggleSearch={() => setSearchOpen((v) => !v)}
        onToggleBookmark={() => void handleToggleBookmark()}
        onToggleDrawMode={handleToggleDrawMode}
        onToggleAppearance={() => setAppearanceOpen(true)}
      />

      <ReaderAnnotationsProvider
        annotations={annotations}
        drawConfig={drawConfig}
        onCommitPageStrokes={handleCommitPageStrokes}
        onAnnotationClick={handleOpenAnnotation}
      >
        <main className="relative min-h-0 flex-1 overflow-hidden">
          {book.layoutType === 'reflowable' && (
            <ReflowEngine
              ref={engineRef}
              book={book}
              palette={activePalette}
              prefs={settings.readerPrefs}
              flowMode={effectiveFlow}
              initialLocator={readerInitialLocator}
              annotations={annotations}
              onLocationChange={setLocation}
              onTocLoaded={setToc}
              onCenterTap={() => setHudVisible((v) => !v)}
              onSideTap={handleSideTap}
              onTextSelected={(sel) => {
                if (!drawMode) setSelection(sel);
              }}
              onAnnotationClick={handleOpenAnnotation}
            />
          )}

          {book.layoutType === 'fixed' && (
            <PdfEngine
              ref={engineRef}
              book={book}
              flowMode={effectiveFlow}
              pageTurnAnimation={settings.readerPrefs.pageTurnAnimation}
              fitMode={perBookPrefs.fitMode ?? 'width'}
              zoom={perBookPrefs.zoom ?? 1}
              initialLocator={readerInitialLocator}
              disableTapZones={drawMode}
              onLocationChange={setLocation}
              onTocLoaded={setToc}
              onThumbnailsLoaded={setThumbnails}
              onTextSelected={(sel) => {
                if (!drawMode) setSelection(sel);
              }}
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
              initialLocator={readerInitialLocator}
              disableTapZones={drawMode}
              onLocationChange={setLocation}
              onThumbnailsLoaded={setThumbnails}
              onCenterTap={() => setHudVisible((v) => !v)}
              onSideTap={handleSideTap}
            />
          )}
        </main>
      </ReaderAnnotationsProvider>

      <ReaderBottomBar
        visible={hudVisible}
        title={book.title}
        location={location}
        rtl={isRtlComic}
        onSeekPage={(page) => {
          const locator = book.layoutType === 'comic' ? String(page - 1) : String(page);
          engineRef.current?.goToLocator(locator);
        }}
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
        onHighlight={(color, noteText) => void handleHighlight(color, noteText)}
        onCopy={(text) => {
          void navigator.clipboard?.writeText(text).then(
            () => showToast({ message: 'Texto copiado.' }),
            () => showToast({ message: 'Não foi possível copiar o texto.' }),
          );
          setSelection(null);
        }}
        onClose={() => setSelection(null)}
      />

      <ReaderLeftPanel
        open={leftOpen}
        onClose={() => setLeftOpen(false)}
        toc={toc}
        bookmarks={bookmarks}
        thumbnails={thumbnails}
        onSelectToc={(href) => engineRef.current?.goToLocator(href)}
        onSelectBookmark={(bm) => engineRef.current?.goToLocator(bm.locatorValue)}
        onDeleteBookmark={(id) => {
          void tauriApi.deleteBookmark(id).then(() => {
            setBookmarks((prev) => prev.filter((b) => b.id !== id));
          });
        }}
        onSelectPage={(idx) =>
          engineRef.current?.goToLocator(book.layoutType === 'fixed' ? String(idx + 1) : String(idx))
        }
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

      <ToastUndo />
    </div>
  );
}
