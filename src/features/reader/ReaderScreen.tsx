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
import { DrawingOverlay } from '@/components/annotations/DrawingOverlay';
import { DrawingToolbar, type DrawingTool } from '@/components/annotations/DrawingToolbar';
import {
  parseDrawingPayload,
  serializeDrawingPayload,
} from '@/components/annotations/drawingGeometry';
import type { DrawingStroke, LayoutSnapshot } from '@/features/poc/anchorEngine';
import { ReaderHud } from './ReaderHud';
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
  const [hudVisible, setHudVisible] = useState(true);
  const [leftOpen, setLeftOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearanceTab, setAppearanceTab] = useState<AppearancePanelTab>('appearance');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selection, setSelection] = useState<TextSelectionInfo | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drawTool, setDrawTool] = useState<DrawingTool>('pen');
  const [drawColor, setDrawColor] = useState<string>(HIGHLIGHT_COLORS[0]!.solid);
  const [undoStack, setUndoStack] = useState<DrawingStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<DrawingStroke[][]>([]);
  const [error, setError] = useState<string | null>(null);

  const engineRef = useRef<ReaderHandle | null>(null);
  const latestLocationRef = useRef<ReaderLocation | null>(null);
  const sessionStartRef = useRef<number>(0);
  const drawingSaveChainRef = useRef<Promise<void>>(Promise.resolve());
  const drawingIdByLocatorRef = useRef<Map<string, string>>(new Map());
  const prevDrawingKeyRef = useRef<string>('');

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

  useEffect(() => {
    if (prevDrawingKeyRef.current !== currentDrawingKey) {
      prevDrawingKeyRef.current = currentDrawingKey;
      setUndoStack([]);
      setRedoStack([]);
    }
  }, [currentDrawingKey]);

  const currentDrawingAnn = useMemo(
    () => annotations.find((a) => a.kind === 'drawing' && a.locatorValue === currentDrawingKey) ?? null,
    [annotations, currentDrawingKey],
  );

  const currentDrawingPayload = useMemo(
    () => parseDrawingPayload(currentDrawingAnn?.drawingJson ?? null),
    [currentDrawingAnn],
  );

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
          chapterTitle: selection.chapterTitle,
          pageNumber: selection.pageNumber,
          percentage: selection.percentage,
        });
        setAnnotations((prev) => [created, ...prev]);
        setSelection(null);
        window.getSelection()?.removeAllRanges();
        showToast({ message: noteText ? 'Nota salva.' : 'Grifo adicionado.' });
      } catch (err) {
        showToast({ message: err instanceof Error ? err.message : String(err) });
      }
    },
    [book, isTauri, selection, showToast],
  );

  const persistDrawing = useCallback(
    (nextStrokes: DrawingStroke[], snapshot?: LayoutSnapshot) => {
      if (!book || !isTauri) return;
      const locKey = currentDrawingKey;
      const locType =
        location?.locatorType ??
        (book.layoutType === 'fixed'
          ? 'pdf_page'
          : book.layoutType === 'comic'
            ? 'comic_page'
            : 'cfi');
      const chapterTitle = location?.chapterTitle ?? null;
      const pageNumber = location?.currentPage ?? null;
      const percentage = location?.percentage ?? null;
      const payloadJson = serializeDrawingPayload({
        strokes: nextStrokes,
        originLayout: snapshot ?? currentDrawingPayload.originLayout,
      });

      // Atualização otimista local
      const existingId = drawingIdByLocatorRef.current.get(locKey);
      if (existingId) {
        setAnnotations((prev) =>
          prev.map((a) =>
            a.id === existingId ? { ...a, drawingJson: payloadJson, updatedAt: Date.now() } : a,
          ),
        );
      }

      // Fila serializada para evitar duplicação em traços rápidos na mesma página
      drawingSaveChainRef.current = drawingSaveChainRef.current.then(async () => {
        try {
          const knownId = drawingIdByLocatorRef.current.get(locKey);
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
              locatorValue: locKey,
              drawingJson: payloadJson,
              chapterTitle,
              pageNumber,
              percentage,
            });
            drawingIdByLocatorRef.current.set(locKey, created.id);
            setAnnotations((prev) => [created, ...prev]);
          }
        } catch (err) {
          showToast({ message: err instanceof Error ? err.message : String(err) });
        }
      });
    },
    [
      book,
      currentDrawingKey,
      currentDrawingPayload.originLayout,
      drawColor,
      isTauri,
      location,
      showToast,
    ],
  );

  const handleChangeStrokes = useCallback(
    (next: DrawingStroke[], snapshot: LayoutSnapshot) => {
      setUndoStack((prev) => [...prev.slice(-29), currentDrawingPayload.strokes]);
      setRedoStack([]);
      persistDrawing(next, snapshot);
    },
    [currentDrawingPayload.strokes, persistDrawing],
  );

  const handleUndoStroke = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1]!;
      setRedoStack((r) => [...r.slice(-29), currentDrawingPayload.strokes]);
      persistDrawing(previous);
      return prev.slice(0, -1);
    });
  }, [currentDrawingPayload.strokes, persistDrawing]);

  const handleRedoStroke = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const restored = prev[prev.length - 1]!;
      setUndoStack((u) => [...u.slice(-29), currentDrawingPayload.strokes]);
      persistDrawing(restored);
      return prev.slice(0, -1);
    });
  }, [currentDrawingPayload.strokes, persistDrawing]);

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
      className="relative h-full w-full overflow-hidden bg-bg text-text"
      onMouseMove={(e) => {
        if (e.clientY <= 72 || e.clientY >= window.innerHeight - 92) {
          setHudVisible(true);
        }
      }}
    >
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
          onAnnotationClick={() => {
            setAppearanceTab('annotations');
            setAppearanceOpen(true);
          }}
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
          onLocationChange={setLocation}
          onThumbnailsLoaded={setThumbnails}
        />
      )}

      {/* Zonas de toque transparentes para HQ/mangá (desativadas no modo desenho para não virar página) */}
      {book.layoutType === 'comic' && !drawMode && (
        <div
          className="pointer-events-auto fixed inset-0 z-10 grid grid-cols-4"
          aria-hidden="true"
        >
          <div onClick={() => handleSideTap('left')} />
          <div className="col-span-2" onClick={() => setHudVisible((v) => !v)} />
          <div onClick={() => handleSideTap('right')} />
        </div>
      )}

      {/* Camada de desenho livre (ativa ou exibindo traços salvos da página atual) */}
      <DrawingOverlay
        active={drawMode}
        tool={drawTool}
        color={drawColor}
        strokes={currentDrawingPayload.strokes}
        originLayout={currentDrawingPayload.originLayout}
        isReflowable={book.layoutType === 'reflowable'}
        fontSizePx={settings.readerPrefs.fontSizePx}
        onChangeStrokes={handleChangeStrokes}
      />

      {drawMode && (
        <DrawingToolbar
          tool={drawTool}
          color={drawColor}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          onToolChange={setDrawTool}
          onColorChange={setDrawColor}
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

      <ReaderHud
        visible={hudVisible}
        title={book.title}
        location={location}
        isBookmarked={isBookmarked}
        drawMode={drawMode}
        onBack={handleBack}
        onToggleLeftPanel={() => setLeftOpen(true)}
        onToggleSearch={() => setSearchOpen((v) => !v)}
        onToggleBookmark={() => void handleToggleBookmark()}
        onToggleDrawMode={handleToggleDrawMode}
        onToggleAppearance={() => setAppearanceOpen(true)}
        onSeekFraction={(frac) => engineRef.current?.goToFraction(frac)}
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
        onClose={() => setAppearanceOpen(false)}
        activeTab={appearanceTab}
        onTabChange={setAppearanceTab}
        layoutType={book.layoutType}
        perBookPrefs={perBookPrefs}
        onChangePerBookPrefs={handleChangePerBookPrefs}
        annotations={annotations}
        onSelectAnnotation={(ann) => engineRef.current?.goToLocator(ann.locatorValue)}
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
