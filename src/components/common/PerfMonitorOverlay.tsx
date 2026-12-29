import { useEffect, useState } from 'react';

const PERF_STORAGE_KEY = 'leitor:perf-monitor-enabled';

export interface LeitorPerfSnapshot {
  openMs?: number;
  renderMs?: number;
  cachedPages?: number;
}

export function isPerfMonitorEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PERF_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPerfMonitorEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PERF_STORAGE_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent('leitor-perf-toggle', { detail: enabled }));
  } catch {
    // Ignora caso localStorage esteja indisponível
  }
}

interface PerfMemoryInfo {
  usedJSHeapSize: number;
  jsHeapSizeLimit: number;
}

/**
 * Monitor discreto e opcional (Ajustes → Diagnóstico) para medir em release
 * no Samsung Galaxy Tab A11+: FPS médio, abertura (ms), renderização (ms),
 * cache de páginas, memória JS heap e nós DOM ativos.
 */
export function PerfMonitorOverlay() {
  const [enabled, setEnabled] = useState<boolean>(() => isPerfMonitorEnabled());
  const [fps, setFps] = useState<number>(60);
  const [metrics, setMetrics] = useState<LeitorPerfSnapshot>({});
  const [heapMb, setHeapMb] = useState<number | null>(null);
  const [domNodes, setDomNodes] = useState<number>(0);

  useEffect(() => {
    const onToggle = (ev: Event) => {
      const next = Boolean((ev as CustomEvent<boolean>).detail);
      setEnabled(next);
    };
    window.addEventListener('leitor-perf-toggle', onToggle);
    return () => window.removeEventListener('leitor-perf-toggle', onToggle);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let rafId = 0;
    let frames = 0;
    let lastTime = performance.now();

    const loop = (now: number) => {
      frames += 1;
      const elapsed = now - lastTime;
      if (elapsed >= 1000) {
        setFps(Math.round((frames * 1000) / elapsed));
        frames = 0;
        lastTime = now;

        const w = window as unknown as { __LEITOR_PERF__?: LeitorPerfSnapshot };
        setMetrics({ ...(w.__LEITOR_PERF__ ?? {}) });
        setDomNodes(document.getElementsByTagName('*').length);
        const mem = (performance as Performance & { memory?: PerfMemoryInfo }).memory;
        if (mem && Number.isFinite(mem.usedJSHeapSize)) {
          setHeapMb(Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10);
        } else {
          setHeapMb(null);
        }
      }
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [enabled]);

  if (!enabled) return null;

  return (
    <aside
      aria-label="Monitor de desempenho"
      className="pointer-events-none fixed left-[calc(8px+var(--safe-left))] top-[calc(8px+var(--safe-top))] z-[90] rounded-[var(--radius-sm)] border border-border bg-bg-elevated/90 px-2.5 py-1.5 text-[11px] leading-snug tabular-nums text-text shadow-md backdrop-blur"
    >
      <p>
        <strong>{fps} FPS</strong> · DOM {domNodes}
        {heapMb !== null ? ` · RAM ${heapMb} MB` : ''}
      </p>
      <p className="text-text-muted">
        Abertura: {metrics.openMs !== undefined ? `${metrics.openMs} ms` : '—'} · Página:{' '}
        {metrics.renderMs !== undefined ? `${metrics.renderMs} ms` : '—'} · Cache:{' '}
        {metrics.cachedPages ?? 0}
      </p>
    </aside>
  );
}
