/**
 * AmicureHero — merged hero for the Amicure Pharma customer workspace.
 *
 * A single, theme-aware design that fuses the two reference heroes:
 *  - "gradient-bar" hero → pulsing vertical bars rising from the baseline,
 *    glass trust pill, animated headline with an italic gradient second line,
 *    social row.
 *  - "aura" hero → blurred gradient blobs, film-grain noise, floating pill
 *    badge, rounded button language.
 *
 * New here: it renders beautifully in **both** light and dark themes, and the
 * logo is a glowing, gently floating centrepiece (transparent PNG, no plate).
 *
 * Presentational chrome only — drop page-specific actions in as `children`.
 */

import { type CSSProperties, type ReactElement, type ReactNode } from "react";
import {
  ArrowRight,
  Bike,
  Pill,
  ShieldCheck,
  Stethoscope,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/BrandLogo";

// ─── GradientBars ────────────────────────────────────────────────────────────

interface GradientBarsProps {
  barCount?: number;
  className?: string;
}

/**
 * Full-bleed animated bars. Each bar pulses around its own height via the
 * `--bar-scale` custom property consumed by the global `pulse-bar` keyframes.
 * The height curve leaves a valley in the centre so the copy stays framed.
 */
export function GradientBars({ barCount = 18, className }: GradientBarsProps): ReactElement {
  const calculateHeight = (index: number, total: number): number => {
    const position = total > 1 ? index / (total - 1) : 0;
    const maxHeight = 100;
    const minHeight = 26;
    const center = 0.5;
    const distanceFromCenter = Math.abs(position - center);
    const heightPercentage = Math.pow(distanceFromCenter * 2, 1.2);
    return minHeight + (maxHeight - minHeight) * heightPercentage;
  };

  return (
    <div className={cn("absolute inset-0 overflow-hidden", className)} aria-hidden="true">
      <div
        className="flex h-full w-full"
        style={{ transform: "translateZ(0)", backfaceVisibility: "hidden" }}
      >
        {Array.from({ length: barCount }).map((_, index) => {
          const height = calculateHeight(index, barCount);
          const style = {
            flex: `1 0 calc(100% / ${barCount})`,
            maxWidth: `calc(100% / ${barCount})`,
            height: "100%",
            transformOrigin: "bottom",
            animation: `pulse-bar 2.8s ease-in-out ${index * 0.12}s infinite alternate`,
            "--bar-scale": String(height / 100),
          } as CSSProperties;
          return (
            <div
              key={index}
              className={cn("hero-bar", index % 2 === 0 ? "hero-bar--a" : "hero-bar--b")}
              style={style}
            />
          );
        })}
      </div>

      {/* Light source glow at the baseline */}
      <div className="hero-bars-glow absolute inset-x-0 bottom-0 h-44" />
    </div>
  );
}

// ─── HeroAura ────────────────────────────────────────────────────────────────

/** Blurred drifting colour blobs + film grain (from the "aura" reference). */
export function HeroAura(): ReactElement {
  return (
    <div className="absolute inset-0 overflow-hidden" aria-hidden="true">
      <div className="hero-aura hero-aura--1" />
      <div className="hero-aura hero-aura--2" />
      <div className="hero-aura hero-aura--3" />
      <div className="hero-noise absolute inset-0" />
    </div>
  );
}

// ─── HeroTrustPill ───────────────────────────────────────────────────────────

interface TrustMark {
  icon: typeof ShieldCheck;
  label: string;
  tileClass: string;
}

const TRUST_MARKS: TrustMark[] = [
  { icon: ShieldCheck, label: "Licensed pharmacies", tileClass: "bg-[#7FB98A] text-[#0E2418]" },
  { icon: Stethoscope, label: "Registered pharmacists", tileClass: "bg-[#A8C6A2] text-[#0E2418]" },
  { icon: Pill, label: "100% genuine medicines", tileClass: "bg-[#4E9A51] text-white" },
  { icon: Bike, label: "2-hour express delivery", tileClass: "bg-[#E8BE6A] text-[#0E2418]" },
];

/**
 * Glass pill with overlapping trust monograms — the pharmacy counterpart of
 * the "2.4K on the waitlist" social-proof avatars.
 */
export function HeroTrustPill({ className }: { className?: string }): ReactElement {
  return (
    <div
      className={cn(
        "inline-flex items-center gap-3 rounded-full border py-2 pl-2.5 pr-4 backdrop-blur-md",
        "border-border/60 bg-surface/70 shadow-lg shadow-black/[0.06]",
        "dark:border-white/15 dark:bg-white/[0.07] dark:shadow-black/30",
        className
      )}
    >
      <div className="flex -space-x-2.5">
        {TRUST_MARKS.map((mark) => {
          const Icon = mark.icon;
          return (
            <div
              key={mark.label}
              title={mark.label}
              aria-label={mark.label}
              role="img"
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full border-2 border-surface",
                "shadow-md transition-transform duration-200 hover:-translate-y-0.5 dark:border-[#10281A]",
                mark.tileClass
              )}
            >
              <Icon className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground sm:text-sm">
        Local care, delivered with pharmacist review
      </p>
    </div>
  );
}

// ─── HeroTopBar ──────────────────────────────────────────────────────────────

interface HeroTopBarProps {
  locationLabel: string;
}

function HeroTopBar({ locationLabel }: HeroTopBarProps): ReactElement {
  return (
    <div className="flex items-center gap-3">
      <div
        className={cn(
          "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 backdrop-blur-md",
          "border-border/60 bg-surface/70 dark:border-white/10 dark:bg-white/[0.06]"
        )}
      >
        <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
        </span>
        <span className="text-xs font-medium text-foreground/85 dark:text-white/85">
          {locationLabel}
        </span>
        <span className="hidden text-[11px] text-muted-foreground sm:inline dark:text-white/55">
          2-Hr Express
        </span>
      </div>
    </div>
  );
}

// ─── HeroEyebrow ─────────────────────────────────────────────────────────────

export function HeroEyebrow({ label, className }: { label: string; className?: string }): ReactElement {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium backdrop-blur-md",
        "border-primary/25 bg-primary/[0.08] text-primary",
        "dark:border-white/15 dark:bg-white/10 dark:text-white",
        className
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-primary dark:bg-[#7FB98A]" aria-hidden="true" />
      {label}
      <ArrowRight className="h-3 w-3" aria-hidden="true" />
    </span>
  );
}

// ─── AmicureHero ─────────────────────────────────────────────────────────────

interface AmicureHeroProps {
  children: ReactNode;
  className?: string;
  barCount?: number;
  locationLabel?: string;
  /** Looping headline lines — the second line renders in the gradient italic. */
  headline: [string, string];
  eyebrow?: string;
  subtitle?: ReactNode;
}

/**
 * Merged, theme-aware hero panel. Renders the chrome (top bar, glowing logo,
 * trust pill, headline, eyebrow) and slots page-specific actions as children.
 */
export function AmicureHero({
  children,
  className,
  barCount = 18,
  locationLabel = "Delivering to Prayagraj 211001",
  headline,
  eyebrow,
  subtitle,
}: AmicureHeroProps): ReactElement {
  return (
    <section
      className={cn(
        "hero-panel relative overflow-hidden rounded-[28px] border border-border/70 dark:border-white/10",
        className
      )}
    >
      <HeroAura />
      <GradientBars barCount={barCount} />
      <div className="hero-scrim pointer-events-none absolute inset-0" aria-hidden="true" />

      <div className="relative z-10 flex min-h-[max(560px,calc(100dvh-8.75rem))] flex-col px-5 pb-10 pt-5 sm:px-10 sm:pt-6">
        <HeroTopBar locationLabel={locationLabel} />

        <div className="flex flex-1 flex-col items-center justify-center text-center">
          {/* Glowing, floating logo centrepiece */}
          <div className="relative mb-4 flex items-center justify-center animate-fade-in">
            <span className="hero-logo-halo absolute h-28 w-28 rounded-full blur-xl" aria-hidden="true" />
            <span
              className={cn(
                "hero-logo-float relative flex h-20 w-20 items-center justify-center rounded-[26px] border backdrop-blur-md",
                "border-white/70 bg-white/55 shadow-xl shadow-primary/10",
                "dark:border-white/10 dark:bg-white/[0.06] dark:shadow-black/40"
              )}
            >
              <BrandLogo size="lg" variant="mark" glow />
            </span>
          </div>

          <p className="mb-5 text-[11px] font-semibold uppercase tracking-[0.32em] text-muted-foreground dark:text-white/55">
            Amicure Pharma
          </p>

          <div className="animate-slide-up" style={{ animationDelay: "60ms" }}>
            <HeroTrustPill className="mb-6" />
          </div>

          <h1
            className="font-heading font-bold leading-[1.05] tracking-tight text-foreground dark:text-white text-[clamp(1.9rem,5.5vw,3.25rem)] animate-slide-up"
            style={{ animationDelay: "140ms" }}
          >
            <span className="block">{headline[0]}</span>
            <span className="hero-headline-gradient block italic">{headline[1]}</span>
          </h1>

          {subtitle && (
            <div
              className="mt-4 max-w-md text-sm leading-relaxed animate-slide-up sm:text-base"
              style={{ animationDelay: "240ms" }}
            >
              {subtitle}
            </div>
          )}

          {eyebrow && (
            <div className="mt-5 animate-slide-up" style={{ animationDelay: "300ms" }}>
              <HeroEyebrow label={eyebrow} />
            </div>
          )}

          <div className="mt-7 w-full animate-slide-up" style={{ animationDelay: "360ms" }}>
            {children}
          </div>

        </div>
      </div>
    </section>
  );
}
