import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface GoToPageModalProps {
  open: boolean;
  currentPage: number;
  totalPages: number | null;
  onClose: () => void;
  onGoToPage: (page: number) => void;
  onPeekPage?: (page: number) => void;
}

function GoToPageModalInner({
  currentPage,
  totalPages,
  onClose,
  onGoToPage,
  onPeekPage,
}: Omit<GoToPageModalProps, 'open'>) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [value, setValue] = useState(() => String(Math.max(1, currentPage)));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  const parseValidPage = (): number | null => {
    const parsed = Number.parseInt(value.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      setError('Digite um número de página válido (mínimo 1).');
      return null;
    }
    if (totalPages && totalPages > 0 && parsed > totalPages) {
      setError(`Esta obra possui ${totalPages} páginas.`);
      return null;
    }
    return parsed;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ir para página"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          const page = parseValidPage();
          if (page === null) return;
          onGoToPage(page);
          onClose();
        }}
        className="w-full max-w-xs space-y-4 rounded-[var(--radius-lg)] border border-border bg-bg p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-text">Ir para página</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] text-text-muted hover:bg-bg-subtle"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs text-text-muted">
            {totalPages && totalPages > 0 ? `Número entre 1 e ${totalPages}` : 'Número da página'}
          </span>
          <input
            ref={inputRef}
            type="number"
            inputMode="numeric"
            min={1}
            max={totalPages ?? undefined}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
              }
            }}
            className="h-11 w-full rounded-[var(--radius-md)] border border-border bg-bg-elevated px-3 text-base text-text focus:border-accent"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
        </label>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {onPeekPage && (
            <button
              type="button"
              onClick={() => {
                const page = parseValidPage();
                if (page === null) return;
                onPeekPage(page);
                onClose();
              }}
              className="touch-target rounded-[var(--radius-sm)] border border-border px-3 text-xs font-medium text-text hover:bg-bg-subtle"
            >
              Espiar (Page Flip)
            </button>
          )}
          <button
            type="submit"
            className="touch-target rounded-[var(--radius-sm)] bg-accent-solid px-4 text-xs font-medium text-on-accent hover:opacity-90"
          >
            Ir
          </button>
        </div>
      </form>
    </div>
  );
}

export function GoToPageModal(props: GoToPageModalProps) {
  if (!props.open) return null;
  return (
    <GoToPageModalInner
      key={`${props.currentPage}-${props.totalPages ?? 'u'}`}
      currentPage={props.currentPage}
      totalPages={props.totalPages}
      onClose={props.onClose}
      onGoToPage={props.onGoToPage}
      onPeekPage={props.onPeekPage}
    />
  );
}
