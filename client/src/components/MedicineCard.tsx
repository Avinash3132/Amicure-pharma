/**
 * MedicineCard — V1-203
 *
 * Displays a medicine in the search list with:
 * - Name, generic name, manufacturer
 * - MRP/price
 * - Rx badge (Prescription Required)
 * - DDI flag (interactions may apply)
 * - Subtle hover animation (palette colors only)
 *
 * Accessibility: keyboard-focusable, role=article
 */

import { Pill, ShieldAlert, AlertTriangle, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { Medicine } from "@/api/medicines";
import { cn } from "@/lib/utils";

interface MedicineCardProps {
  medicine: Medicine;
  className?: string;
}

export function MedicineCard({ medicine, className }: MedicineCardProps) {
  const displayPrice = medicine.sellingPrice ?? medicine.mrp;

  return (
    <Link
      to={`/medicine/${medicine._id}`}
      id={`medicine-card-${medicine._id}`}
      className={cn(
        "group flex items-center gap-3 px-4 py-4 rounded-card bg-surface border border-border",
        "hover:border-primary/40 hover:bg-primary/5 hover:shadow-sm",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2",
        "transition-all duration-200 cursor-pointer",
        className
      )}
      aria-label={`${medicine.name}${medicine.rxRequired ? ", prescription required" : ""}`}
    >
      {/* Product image */}
      <div
        className="w-14 h-14 rounded-xl flex items-center justify-center shrink-0 overflow-hidden bg-primary/10 group-hover:bg-primary/20 transition-colors duration-200"
        aria-hidden="true"
      >
        {medicine.imageUrl ? (
          <img
            src={medicine.imageUrl}
            alt={medicine.imageAlt ?? ""}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <Pill size={20} className="text-primary" />
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-foreground truncate leading-snug">
          {medicine.name}
        </p>

        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
          {medicine.genericName && (
            <span className="text-xs text-muted-foreground truncate max-w-[140px]">
              {medicine.genericName}
            </span>
          )}
          {medicine.manufacturer && (
            <>
              {medicine.genericName && <span className="text-muted-foreground/40 text-xs">·</span>}
              <span className="text-xs text-muted-foreground/70 truncate max-w-[100px]">
                {medicine.manufacturer}
              </span>
            </>
          )}
        </div>

        {/* Badges */}
        <div className="flex items-center gap-1.5 mt-1.5">
          {medicine.isTestData && (
            <span className="rounded border border-amber-300/70 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-700/50 dark:bg-amber-900/20 dark:text-amber-300">
              DEMO
            </span>
          )}
          {medicine.rxRequired && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border border-orange-200/60 dark:border-orange-800/40"
              aria-label="Prescription required"
            >
              <ShieldAlert size={10} aria-hidden="true" />
              Rx
            </span>
          )}
          {!medicine.ddiCovered && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 border border-amber-200/60 dark:border-amber-800/40"
              aria-label="Drug interactions may apply"
            >
              <AlertTriangle size={10} aria-hidden="true" />
              DDI
            </span>
          )}
          {medicine.packSize && (
            <span className="text-[10px] text-muted-foreground/60 font-mono">
              {medicine.packSize}
            </span>
          )}
        </div>
      </div>

      {/* Price + arrow */}
      <div className="flex flex-col items-end gap-1 shrink-0">
        {displayPrice && (
          <span className="text-sm font-semibold text-foreground tabular-nums">
            ₹{displayPrice.toFixed(2)}
          </span>
        )}
        {medicine.mrp && medicine.sellingPrice && medicine.mrp > medicine.sellingPrice && (
          <span className="text-[10px] text-muted-foreground line-through tabular-nums">
            ₹{medicine.mrp.toFixed(2)}
          </span>
        )}
        <ChevronRight
          size={14}
          className="text-muted-foreground/40 group-hover:text-primary/60 transition-colors duration-200 mt-0.5"
          aria-hidden="true"
        />
      </div>
    </Link>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

export function MedicineCardSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 px-4 py-4 rounded-card bg-surface border border-border animate-pulse",
        className
      )}
      aria-hidden="true"
    >
      <div className="w-14 h-14 rounded-xl bg-muted/50 shrink-0" />
      <div className="flex-1 space-y-2">
        <div className="h-3.5 bg-muted/50 rounded w-3/4" />
        <div className="h-3 bg-muted/40 rounded w-1/2" />
        <div className="h-2.5 bg-muted/30 rounded w-1/4 mt-1" />
      </div>
      <div className="space-y-1.5 items-end flex flex-col">
        <div className="h-3.5 bg-muted/50 rounded w-10" />
        <div className="h-3 bg-muted/30 rounded w-6" />
      </div>
    </div>
  );
}
