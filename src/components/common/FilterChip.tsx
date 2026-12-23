import type { ReactNode } from 'react';

interface FilterChipProps {
  label: string;
  active: boolean;
  onClick: () => void;
  icon?: ReactNode;
}

export function FilterChip({ label, active, onClick, icon }: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`touch-target inline-flex shrink-0 items-center gap-1.5 rounded-[var(--radius-pill)] px-3.5 py-2 text-xs font-medium transition-colors duration-150 ${
        active
          ? 'bg-accent-solid text-on-accent'
          : 'border border-border bg-bg-elevated text-text hover:bg-bg-subtle'
      }`}
    >
      {icon}
      {label}
    </button>
  );
}
