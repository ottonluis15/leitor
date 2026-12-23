import { Star } from 'lucide-react';

interface StarRatingProps {
  value: number | null;
  onChange: (next: number | null) => void;
  disabled?: boolean;
}

export function StarRating({ value, onChange, disabled = false }: StarRatingProps) {
  const current = value ?? 0;

  return (
    <div
      role="radiogroup"
      aria-label="Avaliação de 1 a 5 estrelas"
      className="inline-flex items-center gap-1"
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = star <= current;
        return (
          <button
            key={star}
            type="button"
            role="radio"
            disabled={disabled}
            aria-checked={current === star}
            aria-label={`${star} ${star === 1 ? 'estrela' : 'estrelas'}`}
            onClick={() => onChange(current === star ? null : star)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                onChange(Math.min(5, star + 1));
              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                onChange(star > 1 ? star - 1 : null);
              }
            }}
            className="touch-target inline-flex items-center justify-center rounded-[var(--radius-sm)] transition-colors hover:bg-bg-subtle disabled:opacity-50"
          >
            <Star
              className={`h-6 w-6 ${
                filled ? 'fill-[var(--accent)] text-accent' : 'text-text-muted'
              }`}
              aria-hidden="true"
            />
          </button>
        );
      })}
      {current > 0 && (
        <span className="ml-1 text-xs font-medium text-text-muted">{current}/5</span>
      )}
    </div>
  );
}
