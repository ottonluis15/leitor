import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Highlighter,
  PenLine,
  Redo2,
  Undo2,
} from 'lucide-react';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import {
  hasLayoutDiverged,
  normalizePoint,
  projectPoint,
  resolveQuoteAnchor,
  type DrawingStroke,
  type LayoutSnapshot,
  type TextQuoteAnchor,
} from './anchorEngine';
import { PageTurnAnimator } from './PageTurnAnimator';

interface DemoPage {
  id: string;
  chapter: string;
  blockId: string;
  text: string;
}

const DEMO_PAGES: DemoPage[] = [
  {
    id: 'page-1',
    chapter: 'Capítulo 1 · O Silêncio da Manhã',
    blockId: 'blk-1',
    text: 'Era uma manhã tranquila em Lisboa. O vento atravessava as páginas abertas com o cheiro leve de papel e café fresco, enquanto o silêncio do quarto acolhia cada frase com calma. Mais tarde, o silêncio do quarto voltou a ser interrompido apenas pelo virar suave de uma folha.',
  },
  {
    id: 'page-2',
    chapter: 'Capítulo 2 · A Biblioteca Offline',
    blockId: 'blk-2',
    text: 'As anotações permanecem presas à ideia, não apenas aos pixels da tela. Mesmo quando a fonte cresce ou a janela encolhe, o trecho grifado é relocalizado pelo seu contexto textual e o desenho livre acompanha o parágrafo com aviso discreto quando o layout muda muito.',
  },
];

const INITIAL_ANCHOR: TextQuoteAnchor = {
  primaryCfi: 'epubcfi(/6/2!/4/2/1:130,/4/2/1:151)',
  quoteExact: 'o silêncio do quarto',
  quotePrefix: 'Mais tarde, ',
  quoteSuffix: ' voltou a ser',
};

function renderHighlightedText(text: string, start: number, end: number): ReactNode {
  return (
    <>
      {text.slice(0, start)}
      <mark className="rounded-[4px] bg-accent/25 px-0.5 text-text">{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  );
}

export function AnchorAndTurnPoc() {
  const systemReduced = useReducedMotion();
  const [pageIdx, setPageIdx] = useState(0);
  const [prevPageIdx, setPrevPageIdx] = useState<number | null>(null);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [turnEnabled, setTurnEnabled] = useState(true);
  const [fontSize, setFontSize] = useState(18);
  const [columnWidth, setColumnWidth] = useState(560);
  const [simulateBrokenCfi, setSimulateBrokenCfi] = useState(false);

  // Estado de desenho livre (Opção B: ancorado ao bloco/parágrafo)
  const [drawMode, setDrawMode] = useState(false);
  const [tool, setTool] = useState<'pen' | 'highlighter'>('pen');
  const [strokes, setStrokes] = useState<DrawingStroke[]>([]);
  const [redoStack, setRedoStack] = useState<DrawingStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<DrawingStroke | null>(null);
  const [boxSize, setBoxSize] = useState({ width: 560, height: 220 });
  const stageRef = useRef<HTMLDivElement | null>(null);

  const page = DEMO_PAGES[pageIdx] ?? DEMO_PAGES[0]!;
  const prevPage = prevPageIdx !== null ? DEMO_PAGES[prevPageIdx] : undefined;

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setBoxSize({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const currentLayout: LayoutSnapshot = {
    containerWidth: boxSize.width,
    containerHeight: boxSize.height,
    fontSizePx: fontSize,
  };

  const pageStrokes = useMemo(
    () => strokes.filter((s) => s.blockId === page.blockId),
    [strokes, page.blockId],
  );

  const anyDiverged = pageStrokes.some(
    (s) => s.originLayout && hasLayoutDiverged(currentLayout, s.originLayout),
  );

  const resolved = useMemo(() => {
    if (pageIdx !== 0) return null;
    // Passamos offset propositalmente inválido quando simulateBrokenCfi = true
    return resolveQuoteAnchor(page.text, INITIAL_ANCHOR, simulateBrokenCfi ? 999 : 130);
  }, [page.text, pageIdx, simulateBrokenCfi]);

  const goTo = (next: number) => {
    if (next < 0 || next >= DEMO_PAGES.length || next === pageIdx) return;
    setPrevPageIdx(pageIdx);
    setDirection(next > pageIdx ? 'next' : 'prev');
    setPageIdx(next);
  };

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!drawMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const point = normalizePoint(e.clientX, e.clientY, rect);
    const stroke: DrawingStroke = {
      id: `${Date.now()}-${Math.random()}`,
      tool,
      color: tool === 'pen' ? '#C2683C' : '#E5B24C',
      widthRatio: tool === 'pen' ? 0.005 : 0.028,
      points: [point],
      blockId: page.blockId,
      originLayout: currentLayout,
    };
    setActiveStroke(stroke);
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!activeStroke || !drawMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const point = normalizePoint(e.clientX, e.clientY, rect);
    setActiveStroke({ ...activeStroke, points: [...activeStroke.points, point] });
  };

  const handlePointerUp = () => {
    if (!activeStroke) return;
    setStrokes((prev) => [...prev, activeStroke]);
    setRedoStack([]);
    setActiveStroke(null);
  };

  const handleUndo = () => {
    setStrokes((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      setRedoStack((r) => [...r, last]);
      return prev.slice(0, -1);
    });
  };

  const handleRedo = () => {
    setRedoStack((prev) => {
      const last = prev[prev.length - 1];
      if (!last) return prev;
      setStrokes((s) => [...s, last]);
      return prev.slice(0, -1);
    });
  };

  const renderPageCard = (target: DemoPage, highlight: ReturnType<typeof resolveQuoteAnchor>) => (
    <article
      className="min-h-[220px] rounded-[var(--radius-lg)] border border-border bg-bg p-6"
      style={{ fontFamily: 'var(--font-reading)', fontSize: `${fontSize}px`, lineHeight: 1.65 }}
    >
      <p className="mb-3 font-sans text-xs font-semibold uppercase tracking-wide text-text-muted">
        {target.chapter}
      </p>
      <p>
        {highlight
          ? renderHighlightedText(target.text, highlight.start, highlight.end)
          : target.text}
      </p>
    </article>
  );

  return (
    <div className="space-y-6">
      <section className="rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-6">
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">PoC 3 — Virada de página 2.5D e ancoragem resiliente</h2>
          <p className="max-w-2xl text-sm text-text-muted">
            Demonstra a virada de página respeitando <code className="rounded bg-bg-subtle px-1 py-0.5">prefers-reduced-motion</code>{' '}
            (sistema atual: <strong>{systemReduced ? 'reduzir movimento ATIVO' : 'normal'}</strong>), o
            fallback de grifo via <code className="rounded bg-bg-subtle px-1 py-0.5">TextQuoteSelector</code>{' '}
            e a Opção B aprovada para desenho em EPUB refluível (ancorado ao bloco com aviso se o layout
            divergir &gt; 25%).
          </p>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="touch-target flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={turnEnabled}
              onChange={(e) => setTurnEnabled(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
            Animação de virada
          </label>
          <label className="touch-target flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={simulateBrokenCfi}
              onChange={(e) => setSimulateBrokenCfi(e.target.checked)}
              className="h-4 w-4 accent-[var(--accent-solid)]"
            />
            Simular CFI quebrado (usar TextQuoteSelector)
          </label>
          <label className="flex items-center gap-2 text-sm">
            Fonte: <strong>{fontSize}px</strong>
            <input
              type="range"
              min={14}
              max={28}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="accent-[var(--accent-solid)]"
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            Largura: <strong>{columnWidth}px</strong>
            <input
              type="range"
              min={280}
              max={760}
              step={20}
              value={columnWidth}
              onChange={(e) => setColumnWidth(Number(e.target.value))}
              className="accent-[var(--accent-solid)]"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <button
            type="button"
            onClick={() => setDrawMode((v) => !v)}
            className={`touch-target inline-flex items-center gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-sm font-medium ${
              drawMode
                ? 'bg-accent-solid text-on-accent'
                : 'border border-border bg-bg hover:bg-bg-subtle'
            }`}
          >
            <PenLine className="h-4 w-4" aria-hidden="true" />
            {drawMode ? 'Modo desenho ativo' : 'Desenhar sobre o parágrafo'}
          </button>
          {drawMode && (
            <>
              <button
                type="button"
                onClick={() => setTool('pen')}
                className={`touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-3 py-2 text-sm ${
                  tool === 'pen' ? 'bg-bg-subtle font-medium text-accent-text' : 'border border-border bg-bg'
                }`}
              >
                <PenLine className="h-4 w-4" aria-hidden="true" /> Caneta
              </button>
              <button
                type="button"
                onClick={() => setTool('highlighter')}
                className={`touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-3 py-2 text-sm ${
                  tool === 'highlighter'
                    ? 'bg-bg-subtle font-medium text-accent-text'
                    : 'border border-border bg-bg'
                }`}
              >
                <Highlighter className="h-4 w-4" aria-hidden="true" /> Marca-texto
              </button>
              <button
                type="button"
                onClick={handleUndo}
                disabled={strokes.length === 0}
                aria-label="Desfazer traço"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg disabled:opacity-40"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                aria-label="Refazer traço"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg disabled:opacity-40"
              >
                <Redo2 className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setStrokes([]);
                  setRedoStack([]);
                }}
                disabled={strokes.length === 0}
                aria-label="Limpar desenhos"
                className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg disabled:opacity-40"
              >
                <Eraser className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => goTo(pageIdx - 1)}
              disabled={pageIdx === 0}
              aria-label="Página anterior"
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg hover:bg-bg-subtle disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="text-xs text-text-muted">
              Página {pageIdx + 1} / {DEMO_PAGES.length}
            </span>
            <button
              type="button"
              onClick={() => goTo(pageIdx + 1)}
              disabled={pageIdx >= DEMO_PAGES.length - 1}
              aria-label="Próxima página"
              className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg hover:bg-bg-subtle disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      <section className="flex flex-col items-center gap-3">
        <div
          ref={stageRef}
          className="relative w-full transition-[max-width] duration-200"
          style={{ maxWidth: `${columnWidth}px` }}
        >
          <PageTurnAnimator
            pageKey={page.id}
            direction={direction}
            enabled={turnEnabled}
            previousContent={prevPage ? renderPageCard(prevPage, null) : undefined}
          >
            {renderPageCard(page, resolved)}
          </PageTurnAnimator>

          <svg
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            viewBox={`0 0 ${boxSize.width} ${boxSize.height}`}
            className={`absolute inset-0 h-full w-full touch-none ${
              drawMode ? 'cursor-crosshair' : 'pointer-events-none'
            }`}
          >
            {[...pageStrokes, ...(activeStroke ? [activeStroke] : [])].map((stroke) => {
              const d = stroke.points
                .map((p, idx) => {
                  const pt = projectPoint(p, boxSize.width, boxSize.height);
                  return `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
                })
                .join(' ');
              return (
                <path
                  key={stroke.id}
                  d={d}
                  fill="none"
                  stroke={stroke.color}
                  strokeOpacity={stroke.tool === 'highlighter' ? 0.42 : 0.95}
                  strokeWidth={Math.max(2, stroke.widthRatio * boxSize.width)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}
          </svg>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-text-muted">
          {resolved && (
            <span>
              Âncora do grifo resolvida via: <strong>{resolved.method}</strong> (offsets {resolved.start}–{resolved.end})
            </span>
          )}
          {anyDiverged && (
            <span className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] border border-warning bg-bg-elevated px-3 py-1 font-medium text-warning">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Desenhado em outro layout (divergência &gt; 25%)
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
