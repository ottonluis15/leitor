import { useMemo, useState } from 'react';
import { CurvedPageTurn } from '@/features/reader/CurvedPageTurn';

function buildDemoPageDataUrl(title: string, body: string, bg: string, fg: string, accent: string, pageNum: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="580" viewBox="0 0 420 580">
    <rect width="420" height="580" fill="${bg}" />
    <rect x="28" y="28" width="364" height="524" fill="none" stroke="${accent}" stroke-opacity="0.35" stroke-width="1.5" rx="6" />
    <text x="48" y="88" font-family="Georgia, serif" font-size="24" font-weight="700" fill="${fg}">${title}</text>
    <line x1="48" y1="106" x2="180" y2="106" stroke="${accent}" stroke-width="3" />
    <text x="48" y="156" font-family="Georgia, serif" font-size="15" fill="${fg}" opacity="0.88">${body}</text>
    <text x="48" y="190" font-family="Georgia, serif" font-size="15" fill="${fg}" opacity="0.8">Arraste a folha da borda ou mova o controle</text>
    <text x="48" y="220" font-family="Georgia, serif" font-size="15" fill="${fg}" opacity="0.8">de progresso para ver a curvatura em arco,</text>
    <text x="48" y="250" font-family="Georgia, serif" font-size="15" fill="${fg}" opacity="0.8">o verso após 90° e a sombra projetada.</text>
    <text x="210" y="528" text-anchor="middle" font-family="sans-serif" font-size="13" fill="${accent}">Página ${pageNum}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function CurvedPageTurnPrototype() {
  const [pageIdx, setPageIdx] = useState(0);
  const [direction, setDirection] = useState<'next' | 'prev'>('next');
  const [enabled, setEnabled] = useState(true);
  const [rtl, setRtl] = useState(false);
  const [manualMode, setManualMode] = useState(false);
  const [manualProgress, setManualProgress] = useState(0.45);

  const pages = useMemo(
    () => [
      buildDemoPageDataUrl(
        'Capítulo 1 · A Dobra',
        'A folha se curva em 14 faixas verticais.',
        '#F6EFDF',
        '#3B3226',
        '#C2683C',
        1,
      ),
      buildDemoPageDataUrl(
        'Capítulo 2 · A Sombra',
        'A sombra acompanha a crista da curvatura.',
        '#FFFDF9',
        '#1A1A1A',
        '#2B6CB0',
        2,
      ),
      buildDemoPageDataUrl(
        'Capítulo 3 · O Verso',
        'Soltar antes de 30% cancela e devolve a folha.',
        '#F2EDE4',
        '#2D261F',
        '#2F855A',
        3,
      ),
    ],
    [],
  );

  const currentSrc = pages[pageIdx]!;
  const nextSrc = pages[Math.min(pages.length - 1, pageIdx + 1)]!;
  const prevSrc = pages[Math.max(0, pageIdx - 1)]!;

  return (
    <section className="space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg-elevated p-5">
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-text">
          Protótipo: Virada de Folha Curva (Item 17)
        </h2>
        <p className="text-xs text-text-muted">
          Reprodução em 14 faixas verticais da referência em After Effects: rotação pela lombada,
          curvatura senoidal dinâmica, verso visível após 90° e sombra projetada difusa.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs">
        <label className="touch-target flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-solid)]"
          />
          <span>Animação ativa</span>
        </label>
        <label className="touch-target flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={rtl}
            onChange={(e) => setRtl(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-solid)]"
          />
          <span>Direção Mangá (RTL)</span>
        </label>
        <label className="touch-target flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={manualMode}
            onChange={(e) => setManualMode(e.target.checked)}
            className="h-4 w-4 accent-[var(--accent-solid)]"
          />
          <span>Inspecionar quadro manual</span>
        </label>
      </div>

      {manualMode && (
        <label className="block space-y-1 text-xs">
          <span className="text-text-muted">
            Progresso da dobra: {Math.round(manualProgress * 100)}% (ângulo base:{' '}
            {Math.round(manualProgress * 180)}°)
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={manualProgress}
            onChange={(e) => setManualProgress(Number(e.target.value))}
            className="w-full accent-[var(--accent-solid)]"
          />
        </label>
      )}

      <div className="mx-auto w-full max-w-[420px] rounded-[var(--radius-md)] border border-border bg-[#18191B] p-3">
        <div className="aspect-[420/580] w-full overflow-hidden rounded-[6px]">
          <CurvedPageTurn
            pageKey={pageIdx}
            direction={direction}
            enabled={enabled}
            interactive
            rtl={rtl}
            canPrev={pageIdx > 0}
            canNext={pageIdx < pages.length - 1}
            leafImageSrc={currentSrc}
            prevLeafImageSrc={prevSrc}
            controlledProgress={manualMode ? manualProgress : null}
            prevPreview={<img src={prevSrc} alt="" className="h-full w-full object-cover" />}
            nextPreview={<img src={nextSrc} alt="" className="h-full w-full object-cover" />}
            previousContent={<img src={prevSrc} alt="" className="h-full w-full object-cover" />}
            onTurnPrev={() => {
              setDirection('prev');
              setPageIdx((i) => Math.max(0, i - 1));
            }}
            onTurnNext={() => {
              setDirection('next');
              setPageIdx((i) => Math.min(pages.length - 1, i + 1));
            }}
            className="h-full w-full"
          >
            <img
              src={currentSrc}
              alt={`Página de demonstração ${pageIdx + 1}`}
              draggable={false}
              className="h-full w-full object-cover"
            />
          </CurvedPageTurn>
        </div>
      </div>

      <div className="flex items-center justify-center gap-3">
        <button
          type="button"
          disabled={pageIdx <= 0}
          onClick={() => {
            setDirection('prev');
            setPageIdx((i) => Math.max(0, i - 1));
          }}
          className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg px-4 text-xs font-medium hover:bg-bg-subtle disabled:opacity-40"
        >
          Anterior
        </button>
        <span className="text-xs text-text-muted">
          Página {pageIdx + 1} de {pages.length}
        </span>
        <button
          type="button"
          disabled={pageIdx >= pages.length - 1}
          onClick={() => {
            setDirection('next');
            setPageIdx((i) => Math.min(pages.length - 1, i + 1));
          }}
          className="touch-target rounded-[var(--radius-sm)] border border-border bg-bg px-4 text-xs font-medium hover:bg-bg-subtle disabled:opacity-40"
        >
          Próxima
        </button>
      </div>
    </section>
  );
}
