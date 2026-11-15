/**
 * Customer Home Page — Amicure Pharma
 *
 * Implements:
 * - Immersive gradient-bar hero (deep-forest panel, palette greens) with
 *   real-time location & serviceability pill (Prayagraj 211001)
 * - Quick-search entry point leading to /search
 * - Fast doctor's prescription upload entry + modal
 * - Essential & common medicines showcase fetched from catalog API
 * - Category shortcuts (Antibiotics, Cardiac, Diabetes, Pain Relief, etc.)
 * - Trust & clinical safety badges (licensed pharmacies, DDI check, 2-hr delivery)
 */

import { useState, type ReactElement } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Search,
  Clock,
  ShieldCheck,
  FileCheck,
  ChevronRight,
  ArrowRight,
  Sparkles,
  HeartPulse,
  Activity,
  Syringe,
  Thermometer,
  ShieldAlert,
  X,
} from "lucide-react";
import { AmicureHero } from "@/components/ui/gradient-bar-hero-section";
import { MedicineCard } from "@/components/MedicineCard";
import { PrescriptionUploader } from "@/components/PrescriptionUploader";
import { searchMedicines } from "@/api/medicines";
import { useAuthStore } from "@/store/auth.store";

const CATEGORIES = [
  {
    name: "Antibiotics",
    query: "Amoxicillin",
    icon: Syringe,
    color: "text-blue-500 bg-blue-500/10",
  },
  {
    name: "Cardiac & BP",
    query: "Amlodipine",
    icon: HeartPulse,
    color: "text-rose-500 bg-rose-500/10",
  },
  {
    name: "Pain Relief",
    query: "Paracetamol",
    icon: Activity,
    color: "text-amber-500 bg-amber-500/10",
  },
  {
    name: "Fever & Cold",
    query: "Cetirizine",
    icon: Thermometer,
    color: "text-emerald-500 bg-emerald-500/10",
  },
  {
    name: "Diabetes",
    query: "Metformin",
    icon: Sparkles,
    color: "text-purple-500 bg-purple-500/10",
  },
  {
    name: "Gastro & Acid",
    query: "Pantoprazole",
    icon: ShieldCheck,
    color: "text-teal-500 bg-teal-500/10",
  },
];

const ASSURANCES = [
  {
    icon: ShieldCheck,
    tint: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    title: "Licensed Pharmacies",
    body: "Dispensed by verified, licensed pharmacies in Prayagraj.",
  },
  {
    icon: ShieldAlert,
    tint: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    title: "DDI Safety Shield",
    body: "Every combination checked for pairwise drug-drug interactions.",
  },
  {
    icon: Clock,
    tint: "bg-primary/10 text-primary",
    title: "2-Hour Express Delivery",
    body: "Hyperlocal rapid delivery or scheduled time slots.",
  },
];

export function HomePage(): ReactElement {
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const [showUploadModal, setShowUploadModal] = useState(false);

  // Fetch essential/featured medicines
  const { data: medicinesData, isLoading } = useQuery({
    queryKey: ["featuredMedicines"],
    queryFn: () => searchMedicines({ limit: 6 }),
  });

  const featuredMedicines = medicinesData?.data || [];
  const isDemoCatalog = featuredMedicines.some((medicine) => medicine.isTestData);

  return (
    <div className="w-full pb-8">
      <AmicureHero
        className="mx-auto mb-8 min-h-[max(560px,calc(100dvh-8.75rem))] w-full max-w-7xl rounded-none border-x-0 border-t-0 sm:w-[calc(100%-2rem)] sm:rounded-[28px] sm:border-x sm:border-t lg:w-[calc(100%-4rem)]"
        locationLabel="Delivering to Prayagraj 211001"
        headline={["Your trusted pharmacy,", "delivered in 2 hours."]}
        eyebrow="Pharmacist-verified · 2-hour express"
        subtitle={
          <>
            <span className="block font-medium text-foreground/85 dark:text-white/85">
              {user?.name ? `Hello, ${user.name} 👋` : "Good day 👋"} What medicines do you need
              today?
            </span>
            <span className="mt-1 block text-muted-foreground dark:text-white/60">
              Genuine medicines from licensed local pharmacies — every order screened for drug
              interactions.
            </span>
          </>
        }
      >
        <div className="mx-auto flex w-full max-w-xl flex-col items-center gap-4">
          {/* Instant search entry */}
          <button
            type="button"
            onClick={() => navigate("/search")}
            id="home-search-bar"
            className="group flex w-full items-center justify-between gap-3 rounded-full border border-border/60 bg-surface/75 py-2 pl-5 pr-2.5 text-left shadow-lg shadow-black/[0.06] backdrop-blur-md transition-all duration-300 hover:border-primary/40 hover:bg-surface dark:border-white/15 dark:bg-white/[0.08] dark:shadow-[0_8px_32px_rgba(0,0,0,0.35)] dark:hover:border-white/30 dark:hover:bg-white/[0.12]"
          >
            <span className="flex min-w-0 items-center gap-3 text-muted-foreground dark:text-white/60">
              <Search
                className="h-5 w-5 text-primary transition-transform duration-300 group-hover:scale-110 dark:text-[#A8C6A2]"
                aria-hidden="true"
              />
              <span className="truncate text-sm">
                Search medicines, salt composition, brands…
              </span>
            </span>
            <span className="rounded-full bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground transition-transform duration-300 group-hover:scale-105">
              Find
            </span>
          </button>

          {/* Prescription upload + order tracking */}
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <button
              type="button"
              onClick={() => setShowUploadModal(true)}
              className="inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] px-4 py-2 text-xs font-semibold text-primary backdrop-blur-sm transition-all duration-300 hover:bg-primary/[0.14] dark:border-[#7FB98A]/35 dark:bg-[#7FB98A]/15 dark:text-[#A8C6A2] dark:hover:bg-[#7FB98A]/25 dark:hover:text-white"
            >
              <FileCheck className="h-4 w-4" aria-hidden="true" />
              Upload Prescription
            </button>
            <Link
              to="/orders"
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors duration-300 hover:text-foreground dark:text-white/55 dark:hover:text-white"
            >
              Track existing order <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>

          <p className="text-[11px] text-muted-foreground dark:text-white/40">
            Registered pharmacists verify every prescription before dispatch.
          </p>
        </div>
      </AmicureHero>

      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
      {/* 2. Quick Category Navigation */}
      <section className="mb-8">
        <div className="flex items-center justify-between mb-3 px-1">
          <h2 className="text-sm font-bold text-foreground">Common Health Needs</h2>
          <Link
            to="/search"
            className="text-xs text-primary hover:underline inline-flex items-center gap-0.5"
          >
            Explore all <ChevronRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>
        <div className="grid grid-cols-2 min-[420px]:grid-cols-3 gap-3 sm:grid-cols-6">
          {CATEGORIES.map((cat, index) => {
            const Icon = cat.icon;
            return (
              <button
                key={cat.name}
                type="button"
                onClick={() => navigate(`/search?q=${encodeURIComponent(cat.query)}`)}
                className="flex min-w-0 flex-col items-center rounded-2xl border border-border bg-card p-3 text-center shadow-sm transition-all duration-200 group animate-slide-up hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg hover:shadow-primary/5 active:translate-y-0 sm:p-4"
                style={{ animationDelay: `${index * 60}ms` }}
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center mb-2 ${cat.color} group-hover:scale-110 transition-transform duration-200`}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <span className="text-xs font-medium text-foreground line-clamp-1">{cat.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Essential / Featured Medicines Catalog */}
      <section className="mb-8">
        <div className="flex items-center justify-between mb-3 px-1">
          <div>
            <h2 className="text-sm font-bold text-foreground">Popular & Essential Medicines</h2>
            <p className="text-xs text-muted-foreground">
              {isDemoCatalog
                ? "Illustrative sample catalog for local development"
                : "Available from licensed local pharmacies"}
            </p>
            {isDemoCatalog && (
              <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                Demo catalog: sample medicine details and prices are not verified.
              </p>
            )}
          </div>
          <Link
            to="/search"
            className="text-xs text-primary hover:underline inline-flex items-center gap-1"
          >
            View catalog <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </Link>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="h-24 rounded-card bg-muted/40 border border-border animate-pulse"
              />
            ))}
          </div>
        ) : featuredMedicines.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {featuredMedicines.map((med, index) => (
              <div
                key={med._id}
                className="animate-slide-up"
                style={{ animationDelay: `${index * 70}ms` }}
              >
                <MedicineCard medicine={med} className="h-full" />
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 rounded-xl bg-card border border-border">
            <p className="text-xs text-muted-foreground">No medicines catalog items available.</p>
          </div>
        )}
      </section>

      {/* 4. Regulatory Trust & Clinical Safety Badges */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-6 border-t border-border/60">
        {ASSURANCES.map((item, index) => {
          const Icon = item.icon;
          return (
            <div
              key={item.title}
              className="flex items-start gap-3 p-4 rounded-2xl bg-card/80 backdrop-blur-sm border border-border/70 shadow-sm hover:shadow-md hover:border-primary/30 transition-all duration-200 animate-slide-up"
              style={{ animationDelay: `${index * 80}ms` }}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.tint}`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h4 className="text-xs font-semibold text-foreground">{item.title}</h4>
                <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                  {item.body}
                </p>
              </div>
            </div>
          );
        })}
      </section>
      </div>

      {/* 5. Prescription Uploader Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-lg bg-card rounded-2xl border border-border shadow-2xl p-4 sm:p-6 overflow-y-auto max-h-[90vh] animate-slide-up">
            <button
              type="button"
              onClick={() => setShowUploadModal(false)}
              className="absolute top-4 right-4 p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              aria-label="Close prescription upload"
            >
              <X className="h-5 w-5" />
            </button>
            <PrescriptionUploader
              onUploadSuccess={() => {
                setTimeout(() => setShowUploadModal(false), 2000);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
