import { AlertCircle, RefreshCw } from 'lucide-react';

interface ErrorStateProps {
  message: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-[var(--radius-lg)] border border-danger bg-bg-elevated px-6 py-10 text-center"
    >
      <AlertCircle className="mb-3 h-6 w-6 text-danger" aria-hidden="true" />
      <p className="max-w-md text-sm font-medium text-danger">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="touch-target mt-4 inline-flex items-center gap-2 rounded-[var(--radius-md)] border border-border bg-bg px-4 py-2 text-sm font-medium text-text hover:bg-bg-subtle"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Tentar novamente
        </button>
      )}
    </div>
  );
}
