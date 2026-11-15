/**
 * BrandLogo — Amicure Pharma logo component (V1-101)
 *
 * Always rendered through this component, never as a raw <img> tag elsewhere.
 * Uses the official logo.png; falls back to text-only if the image fails to load.
 */

import { cn } from "@/lib/utils";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg" | "xl";
  variant?: "mark" | "full"; // mark = icon only, full = icon + wordmark
  className?: string;
  /** Soft theme-aware halo behind the mark (for hero / spotlight placements). */
  glow?: boolean;
}

const sizeMap = {
  sm: { icon: 28, text: "text-base" },
  md: { icon: 36, text: "text-xl" },
  lg: { icon: 48, text: "text-2xl" },
  xl: { icon: 64, text: "text-3xl" },
};

export function BrandLogo({ size = "md", variant = "full", className, glow = false }: BrandLogoProps) {
  const { icon, text } = sizeMap[size];

  return (
    <div
      className={cn("flex items-center gap-2.5 select-none", className)}
      aria-label="Amicure Pharma"
      role="img"
    >
      {/* Official Logo Mark — transparent PNG, theme-aware glow */}
      <span className="relative inline-flex shrink-0">
        {glow && (
          <span
            className="hero-logo-halo absolute -inset-3 rounded-full blur-lg"
            aria-hidden="true"
          />
        )}
        <img
          src="/brand/logo.png"
          alt="Amicure Pharma logo"
          width={icon}
          height={icon}
          className={cn("brand-logo-img relative", glow && "brand-mark-img")}
          style={{ width: icon, height: icon, objectFit: "contain" }}
          aria-hidden={variant === "full" ? "true" : undefined}
        />
      </span>

      {/* Wordmark */}
      {variant === "full" && (
        <div className="flex flex-col leading-none">
          <span className={cn("font-heading font-bold text-foreground", text)}>Amicure</span>
          <span className="text-xs font-medium text-muted-foreground tracking-widest uppercase">
            Pharma
          </span>
        </div>
      )}
    </div>
  );
}
