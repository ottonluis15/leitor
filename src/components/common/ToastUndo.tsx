import { Undo2, X } from 'lucide-react';
import { useAppStore } from '@/state/useAppStore';

export function ToastUndo() {
  const { toast, dismissToast } = useAppStore();
  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-1/2 z-50 flex w-[calc(100%-32px)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-[var(--radius-md)] border border-border bg-text px-4 py-3 text-sm text-bg shadow-lg md:bottom-6"
    >
      <span className="truncate">{toast.message}</span>
      <div className="flex shrink-0 items-center gap-1">
        {toast.onUndo && (
          <button
            type="button"
            onClick={() => {
              toast.onUndo?.();
              dismissToast();
            }}
            className="touch-target inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-semibold text-accent underline-offset-2 hover:underline"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            {toast.undoLabel ?? 'Desfazer'}
          </button>
        )}
        <button
          type="button"
          onClick={dismissToast}
          aria-label="Fechar aviso"
          className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] opacity-80 hover:opacity-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
