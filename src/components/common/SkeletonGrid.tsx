export function SkeletonGrid({ count = 10 }: { count?: number }) {
  return (
    <div
      aria-busy="true"
      aria-label="Carregando biblioteca"
      className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
    >
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="space-y-2">
          <div className="aspect-[2/3] w-full animate-pulse rounded-[var(--radius-md)] bg-bg-subtle" />
          <div className="h-3.5 w-3/4 animate-pulse rounded bg-bg-subtle" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-bg-subtle" />
        </div>
      ))}
    </div>
  );
}
