"use client";

/**
 * A failed load, said plainly (never shown as "nothing here" or an endless spinner), with a way to try again. Used by the player
 * pages; the admin dashboard has its own ErrorNote.
 */
export function LoadError({ what, onRetry, className = "" }: { what: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={`card p-4 text-center ${className}`}>
      <p className="font-bold text-cream">Couldn&apos;t load {what}.</p>
      <p className="mt-1 text-sm text-muted">Check your connection and try again.</p>
      {onRetry && (
        <button type="button" className="btn3d sm mx-auto mt-3" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
