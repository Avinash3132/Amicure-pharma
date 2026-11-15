/**
 * SearchPage — V1-203
 *
 * Debounced medicine search with:
 * - Input with debounce (400ms)
 * - MedicineCard list with infinite scroll (load more cursor)
 * - Skeleton loaders during fetch
 * - Empty state with spelling/generic alt suggestion
 * - Rx filter chip
 * - Accessible (live regions, focus management)
 *
 * Motion: only list-entry fade-in; disabled under prefers-reduced-motion.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { Search, X, Pill, SlidersHorizontal, ChevronDown } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { MedicineCard, MedicineCardSkeleton } from "@/components/MedicineCard";
import { searchMedicines } from "@/api/medicines";
import type { Medicine } from "@/api/medicines";
import { cn } from "@/lib/utils";

// ─── Debounce hook ────────────────────────────────────────────────────────────

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

// ─── Empty state ──────────────────────────────────────────────────────────────

function EmptyState({ query }: { query: string }) {
  return (
    <div
      className="flex flex-col items-center justify-center py-16 px-4 text-center animate-fade-in"
      role="status"
      aria-live="polite"
    >
      <div className="w-16 h-16 rounded-2xl bg-muted/30 flex items-center justify-center mb-4">
        <Pill size={28} className="text-muted-foreground/40" aria-hidden="true" />
      </div>
      <h2 className="font-heading text-base font-semibold text-foreground mb-1">
        No results for &ldquo;{query}&rdquo;
      </h2>
      <p className="text-sm text-muted-foreground max-w-xs">
        Try the generic name (e.g. <span className="text-foreground font-medium">Paracetamol</span>{" "}
        instead of <span className="text-foreground font-medium">Crocin</span>), check spelling, or
        search a shorter term.
      </p>
    </div>
  );
}

function InitialState() {
  return (
    <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
      <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
        <Search size={24} className="text-primary/60" aria-hidden="true" />
      </div>
      <h2 className="font-heading text-base font-semibold text-foreground mb-1">
        Search for medicines
      </h2>
      <p className="text-sm text-muted-foreground max-w-xs">
        Type a medicine name or generic name to find it at nearby pharmacies.
      </p>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export function SearchPage() {
  const [query, setQuery] = useState("");
  const [rxFilter, setRxFilter] = useState<boolean | undefined>(undefined);
  const [allMedicines, setAllMedicines] = useState<Medicine[]>([]);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const debouncedQuery = useDebounce(query, 400);

  // Primary search query (resets on query/filter change)
  const { data, isFetching, isError } = useQuery({
    queryKey: ["medicines-search", debouncedQuery, rxFilter],
    queryFn: () =>
      searchMedicines({
        q: debouncedQuery || undefined,
        rxRequired: rxFilter,
        limit: 20,
      }),
    enabled: true, // Always run to show initial list
    staleTime: 1000 * 60, // 1 min
  });

  // Reset accumulated list when query/filter changes
  useEffect(() => {
    if (data) {
      setAllMedicines(data.data);
      setCursor(data.meta.nextCursor ?? undefined);
      setHasMore(data.meta.hasMore);
    }
  }, [data]);

  // Load more (cursor-based)
  const handleLoadMore = useCallback(async () => {
    if (!cursor || isLoadingMore) return;
    setIsLoadingMore(true);
    try {
      const more = await searchMedicines({
        q: debouncedQuery || undefined,
        rxRequired: rxFilter,
        cursor,
        limit: 20,
      });
      setAllMedicines((prev) => [...prev, ...more.data]);
      setCursor(more.meta.nextCursor ?? undefined);
      setHasMore(more.meta.hasMore);
    } finally {
      setIsLoadingMore(false);
    }
  }, [cursor, isLoadingMore, debouncedQuery, rxFilter]);

  const handleClear = () => {
    setQuery("");
    inputRef.current?.focus();
  };

  const showSkeletons = isFetching && allMedicines.length === 0;
  const showEmpty = !isFetching && !isError && allMedicines.length === 0 && debouncedQuery;
  const showInitial = !isFetching && !isError && allMedicines.length === 0 && !debouncedQuery;

  return (
    <div className="flex flex-col h-full">
      {/* ── Search bar ── */}
      <div className="px-4 pt-5 pb-3 bg-background/95 backdrop-blur-sm sticky top-0 z-10 border-b border-border/60">
        <h1 className="font-heading text-xl font-bold text-foreground mb-3">Find Medicine</h1>

        {/* Input */}
        <div className="relative">
          <Search
            size={18}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            id="medicine-search-input"
            type="search"
            inputMode="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Medicine name or generic…"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck="false"
            aria-label="Search medicines"
            aria-busy={isFetching}
            aria-live="polite"
            className={cn(
              "w-full pl-10 pr-9 py-3 rounded-card text-sm",
              "bg-surface border border-border text-foreground placeholder:text-muted-foreground/60",
              "focus:outline-none focus:border-primary/50 focus:ring-2 focus:ring-primary/20",
              "transition-all duration-150"
            )}
          />
          {query && (
            <button
              onClick={handleClear}
              className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full bg-muted/50 hover:bg-muted text-muted-foreground transition-colors"
              aria-label="Clear search"
              id="search-clear-btn"
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Filters */}
        <div className="flex items-center gap-2 mt-2.5">
          <SlidersHorizontal
            size={13}
            className="text-muted-foreground/60 shrink-0"
            aria-hidden="true"
          />
          <div
            className="flex items-center gap-1.5 flex-wrap"
            role="group"
            aria-label="Filter by type"
          >
            {[
              { label: "All", value: undefined },
              { label: "OTC", value: false },
              { label: "Rx Only", value: true },
            ].map((opt) => (
              <button
                key={String(opt.label)}
                id={`filter-${opt.label.toLowerCase().replace(" ", "-")}`}
                onClick={() => setRxFilter(opt.value)}
                className={cn(
                  "px-2.5 py-1 rounded-full text-xs font-medium transition-all duration-150",
                  rxFilter === opt.value
                    ? "bg-primary text-primary-foreground"
                    : "bg-surface border border-border text-muted-foreground hover:border-primary/40 hover:text-foreground"
                )}
                aria-pressed={rxFilter === opt.value}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── Results ── */}
      <div className="flex-1 overflow-y-auto px-4 py-3">
        {/* Status indicator */}
        {isFetching && allMedicines.length > 0 && (
          <div className="flex items-center gap-1.5 mb-3" aria-live="polite">
            <div
              className="w-3 h-3 rounded-full border border-primary border-t-transparent animate-spin"
              aria-hidden="true"
            />
            <span className="text-xs text-muted-foreground">Updating…</span>
          </div>
        )}

        {/* Skeleton loaders */}
        {showSkeletons && (
          <div className="space-y-2" aria-busy="true" aria-label="Loading medicines">
            {Array.from({ length: 6 }).map((_, i) => (
              <MedicineCardSkeleton key={i} />
            ))}
          </div>
        )}

        {/* Error */}
        {isError && (
          <div className="flex flex-col items-center py-12 text-center" role="alert">
            <p className="text-sm text-danger font-medium">Failed to load medicines</p>
            <p className="text-xs text-muted-foreground mt-1">
              Please check your connection and try again.
            </p>
          </div>
        )}

        {/* Empty / Initial states */}
        {showEmpty && <EmptyState query={debouncedQuery} />}
        {showInitial && <InitialState />}

        {/* Medicine list */}
        {!showSkeletons && allMedicines.length > 0 && (
          <>
            {allMedicines.some((medicine) => medicine.isTestData) && (
              <p
                role="note"
                className="mb-3 rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/50 dark:bg-amber-900/20 dark:text-amber-200"
              >
                Demo catalog only — medicine details and prices are unverified. Images are
                illustrative, not actual packaging.
              </p>
            )}
            <p className="text-xs text-muted-foreground mb-2.5" aria-live="polite">
              {debouncedQuery ? `Results for "${debouncedQuery}"` : "Showing all medicines"}
            </p>
            <ul className="space-y-2" role="list" aria-label="Medicine search results">
              {allMedicines.map((med, idx) => (
                <li
                  key={med._id}
                  className="animate-fade-in"
                  style={{ animationDelay: `${Math.min(idx * 30, 200)}ms` }}
                >
                  <MedicineCard medicine={med} />
                </li>
              ))}
            </ul>

            {/* Load More */}
            {hasMore && (
              <div className="flex justify-center mt-4 pb-4">
                <button
                  id="load-more-medicines"
                  onClick={handleLoadMore}
                  disabled={isLoadingMore}
                  className={cn(
                    "flex items-center gap-2 px-4 py-2.5 rounded-button text-sm font-medium",
                    "bg-surface border border-border text-foreground",
                    "hover:border-primary/40 hover:bg-primary/5 transition-all duration-150",
                    "disabled:opacity-50 disabled:cursor-not-allowed"
                  )}
                >
                  {isLoadingMore ? (
                    <>
                      <div
                        className="w-3.5 h-3.5 rounded-full border border-primary border-t-transparent animate-spin"
                        aria-hidden="true"
                      />
                      Loading…
                    </>
                  ) : (
                    <>
                      <ChevronDown size={14} aria-hidden="true" />
                      Load more
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
