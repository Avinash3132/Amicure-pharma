/**
 * MedicineDetailPage — V1-204
 *
 * Displays:
 * - Name, composition, pack size, MRP, Rx badge, DDI flag
 * - Manufacturer / generic name
 * - Nearby pharmacies teaser component
 *   (NOTE: wired to real pharmacy data in Phase 4; shows placeholder teaser now)
 *
 * No animation on detail content per prompt rules (safety surface).
 * Only the hero section can have a subtle AuraBackground.
 */

import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Pill,
  ShieldAlert,
  AlertTriangle,
  Package,
  Building2,
  Tag,
  MapPin,
  Info,
  Check,
  ShoppingBag,
} from "lucide-react";
import { getMedicineById, type Medicine } from "@/api/medicines";
import { getNearbyPharmacies, type NearbyPharmacyItem } from "@/api/pharmacies";
import { useCartStore } from "@/store/cart.store";

// ─── Nearby pharmacies teaser (V1-303, V1-305) ────────────────────────────────

function NearbyPharmaciesTeaser({
  medicine,
  selectedPharmacyId,
  onSelectPharmacy,
}: {
  medicine?: Medicine | null;
  selectedPharmacyId?: string | null;
  onSelectPharmacy?: (pharmacyId: string) => void;
}): JSX.Element {
  const medicineId = medicine?._id;
  const addItem = useCartStore((s) => s.addItem);
  const [addedPharmId, setAddedPharmId] = useState<string | null>(null);

  // Default coordinates for the Prayagraj pilot zone.
  const defaultLat = 25.4358;
  const defaultLng = 81.8463;

  const { data, isLoading, isError } = useQuery({
    queryKey: ["nearby-pharmacies", medicineId],
    queryFn: () =>
      getNearbyPharmacies({
        lat: defaultLat,
        lng: defaultLng,
        radius: 20,
        medicineIds: medicineId ? [medicineId] : [],
      }),
    enabled: Boolean(medicineId),
  });

  const pharmacies: NearbyPharmacyItem[] = data?.data || [];

  return (
    <section
      aria-label="Nearby pharmacies"
      className="mt-4 rounded-card border border-border bg-surface p-4"
    >
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-heading text-sm font-semibold text-foreground flex items-center gap-2">
          <MapPin size={15} className="text-primary" aria-hidden="true" />
          Nearby Verified Pharmacies
        </h2>
        <span className="text-xs text-muted-foreground">Within 5 km</span>
      </div>

      {isLoading && (
        <div className="space-y-2 py-2">
          <div className="h-10 bg-muted/30 rounded animate-pulse" />
          <div className="h-10 bg-muted/20 rounded animate-pulse" />
        </div>
      )}

      {isError && (
        <p className="text-xs text-muted-foreground py-2 italic">
          Unable to check local pharmacy availability at this time.
        </p>
      )}

      {!isLoading && !isError && pharmacies.length === 0 && (
        <div className="py-3 text-center text-xs text-muted-foreground">
          <Building2 size={24} className="mx-auto mb-1 opacity-40 text-muted-foreground" />
          <p>No verified pharmacies delivering in this area currently carry this item.</p>
        </div>
      )}

      {!isLoading && !isError && pharmacies.length > 0 && (
        <div className="space-y-2.5">
          {pharmacies.map((ph) => {
            const medStock = ph.medicinesStock?.[0];
            const isInStock = medStock ? medStock.inStock : false;
            const price = medStock?.price;
            const isSelected = selectedPharmacyId === ph._id;

            return (
              <div
                key={ph._id}
                className={`flex items-center justify-between py-2 border-b border-border/60 last:border-0 ${
                  isSelected ? "bg-primary/5 rounded-lg px-2 -mx-2" : ""
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-8 h-8 rounded-lg bg-secondary/10 flex items-center justify-center text-secondary shrink-0"
                    aria-hidden="true"
                  >
                    <Building2 size={15} />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground leading-tight">{ph.name}</p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground mt-0.5">
                      <span>{ph.distanceKm.toFixed(1)} km</span>
                      <span>•</span>
                      <span>~{ph.etaMinutes} min delivery</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-right">
                  <div>
                    {price ? (
                      <p className="text-sm font-semibold text-foreground tabular-nums">
                        ₹{price.toFixed(2)}
                      </p>
                    ) : null}
                    {isInStock ? (
                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-secondary">
                        <Check size={11} /> In stock
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-muted-foreground">
                        Check store
                      </span>
                    )}
                  </div>
                  {medicine && isInStock && (
                    <button
                      type="button"
                      onClick={() => {
                        addItem(
                          {
                            medicineId: medicine._id,
                            name: medicine.name,
                            genericName: medicine.genericName,
                            packSize: medicine.packSize,
                            price: price ?? medicine.sellingPrice ?? medicine.mrp ?? 0,
                            mrp: medicine.mrp,
                            quantity: 1,
                            rxRequired: Boolean(medicine.rxRequired),
                            ddiCovered: Boolean(medicine.ddiCovered),
                          },
                          {
                            id: ph._id,
                            name: ph.name,
                            distanceKm: ph.distanceKm,
                            etaMinutes: ph.etaMinutes,
                            pinCode: ph.pinCode,
                          }
                        );
                        setAddedPharmId(ph._id);
                        onSelectPharmacy?.(ph._id);
                        setTimeout(() => setAddedPharmId(null), 2500);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-all flex items-center gap-1 shadow-sm"
                    >
                      {addedPharmId === ph._id ? (
                        <>
                          <Check size={12} /> Added
                        </>
                      ) : (
                        <>
                          <ShoppingBag size={12} /> Add
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-3 text-[10px] text-muted-foreground/60 flex items-center gap-1 border-t border-border/40 pt-2">
        <Info size={11} aria-hidden="true" />
        Live availability verified across approved partner pharmacies.
      </p>
    </section>
  );
}

// ─── Detail skeleton ──────────────────────────────────────────────────────────

function DetailSkeleton() {
  return (
    <div className="animate-pulse px-4 py-5">
      <div className="h-5 bg-muted/50 rounded w-2/3 mb-2" />
      <div className="h-4 bg-muted/40 rounded w-1/2 mb-6" />
      <div className="space-y-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-12 bg-muted/30 rounded-card" />
        ))}
      </div>
    </div>
  );
}

// ─── Info row ────────────────────────────────────────────────────────────────

function InfoRow({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-3 py-3 border-b border-border/60 last:border-0">
      <div
        className="w-8 h-8 rounded-lg bg-muted/30 flex items-center justify-center shrink-0 mt-0.5"
        aria-hidden="true"
      >
        <Icon size={15} className="text-muted-foreground" />
      </div>
      <div>
        <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">{label}</p>
        <p className="text-sm text-foreground font-medium mt-0.5">{value}</p>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export function MedicineDetailPage(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const {
    data: response,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ["medicine", id],
    queryFn: () => getMedicineById(id!),
    enabled: !!id,
    staleTime: 1000 * 60 * 5,
  });

  const med = response?.data;

  // Query nearby pharmacies to guarantee fulfilling pharmacy selection
  const defaultLat = 25.4358;
  const defaultLng = 81.8463;

  const { data: nearbyResponse, isLoading: isNearbyLoading } = useQuery({
    queryKey: ["nearby-pharmacies", id],
    queryFn: () =>
      getNearbyPharmacies({
        lat: defaultLat,
        lng: defaultLng,
        radius: 20,
        medicineIds: id ? [id] : [],
      }),
    enabled: Boolean(id),
  });

  const nearbyPharmacies = nearbyResponse?.data || [];
  const inStockPharmacies = nearbyPharmacies.filter((ph) => ph.medicinesStock?.[0]?.inStock);
  const [selectedPharmacyId, setSelectedPharmacyId] = useState<string | null>(null);

  const activePharmacy =
    inStockPharmacies.find((p) => p._id === selectedPharmacyId) || inStockPharmacies[0] || null;

  return (
    <div className="flex flex-col min-h-screen bg-background">
      {/* ── Header ── */}
      <header className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-border/60 px-4 py-3 flex items-center gap-3">
        <button
          id="medicine-detail-back"
          onClick={() => navigate(-1)}
          className="w-9 h-9 flex items-center justify-center rounded-button border border-border hover:bg-surface hover:border-primary/40 transition-all duration-150"
          aria-label="Go back"
        >
          <ArrowLeft size={18} className="text-foreground" aria-hidden="true" />
        </button>
        <h1 className="font-heading text-base font-bold text-foreground truncate flex-1">
          {med?.name ?? "Medicine Detail"}
        </h1>
      </header>

      {/* ── Content ── */}
      <main className="flex-1 px-4 pb-8">
        {isLoading && <DetailSkeleton />}

        {isError && (
          <div className="flex flex-col items-center justify-center py-20 text-center" role="alert">
            <p className="text-sm font-medium text-danger">Medicine not found</p>
            <p className="text-xs text-muted-foreground mt-1">
              It may have been removed or the link is incorrect.
            </p>
            <button
              onClick={() => navigate("/search")}
              className="mt-4 text-sm text-primary font-medium hover:underline"
            >
              Back to search
            </button>
          </div>
        )}

        {med && (
          <>
            {/* Hero */}
            <div className="py-5">
              {med.imageUrl && (
                <figure className="mb-4 overflow-hidden rounded-2xl border border-border bg-surface">
                  <img
                    src={med.imageUrl}
                    alt={med.imageAlt ?? "Illustrative medicine image"}
                    className="h-48 w-full object-cover sm:h-60"
                  />
                  <figcaption className="px-3 py-2 text-xs text-muted-foreground">
                    Illustrative image only — not the actual medicine or packaging.
                    {med.imageAttribution && ` Photo: ${med.imageAttribution}.`}
                  </figcaption>
                </figure>
              )}
              {/* Name + badges */}
              <div className="flex items-start gap-3">
                <div
                  className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Pill size={24} className="text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <h2 className="font-heading text-lg font-bold text-foreground leading-tight">
                    {med.name}
                  </h2>
                  {med.genericName && (
                    <p className="text-sm text-muted-foreground mt-0.5">{med.genericName}</p>
                  )}

                  {/* Badges */}
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    {med.rxRequired && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400 border border-orange-200/60 dark:border-orange-800/40"
                        role="status"
                        aria-label="Prescription required"
                      >
                        <ShieldAlert size={12} aria-hidden="true" />
                        Prescription Required
                      </span>
                    )}
                    {!med.ddiCovered && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium bg-amber-50 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400 border border-amber-200/60"
                        role="status"
                        aria-label="Drug interactions may apply — review with pharmacist"
                      >
                        <AlertTriangle size={12} aria-hidden="true" />
                        Interactions: Unverified
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Price box */}
              {(med.mrp || med.sellingPrice) && (
                <div className="mt-4 flex items-center gap-3 p-3 rounded-card bg-surface border border-border">
                  <Tag size={15} className="text-primary shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-xs text-muted-foreground">Price</p>
                    <div className="flex items-baseline gap-2 mt-0.5">
                      <span className="text-lg font-bold text-foreground tabular-nums">
                        ₹{(med.sellingPrice ?? med.mrp)!.toFixed(2)}
                      </span>
                      {med.mrp && med.sellingPrice && med.mrp > med.sellingPrice && (
                        <span className="text-sm text-muted-foreground line-through tabular-nums">
                          ₹{med.mrp.toFixed(2)}
                        </span>
                      )}
                      {med.packSize && (
                        <span className="text-xs text-muted-foreground">/ {med.packSize}</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Add to Cart CTA */}
              <div className="mt-4 flex flex-col gap-1.5">
                <button
                  type="button"
                  disabled={!activePharmacy || isNearbyLoading}
                  onClick={() => {
                    if (!med || !activePharmacy) return;
                    const medStock = activePharmacy.medicinesStock?.[0];
                    const price = medStock?.price ?? med.sellingPrice ?? med.mrp ?? 0;
                    const addItem = useCartStore.getState().addItem;
                    addItem(
                      {
                        medicineId: med._id,
                        name: med.name,
                        genericName: med.genericName,
                        packSize: med.packSize,
                        price,
                        mrp: med.mrp,
                        quantity: 1,
                        rxRequired: Boolean(med.rxRequired),
                        ddiCovered: Boolean(med.ddiCovered),
                      },
                      {
                        id: activePharmacy._id,
                        name: activePharmacy.name,
                        distanceKm: activePharmacy.distanceKm,
                        etaMinutes: activePharmacy.etaMinutes,
                        pinCode: activePharmacy.pinCode,
                      }
                    );
                    navigate("/cart");
                  }}
                  className={`flex-1 py-3 px-4 rounded-xl font-bold text-sm shadow-md flex items-center justify-center gap-2 transition-all ${
                    !activePharmacy || isNearbyLoading
                      ? "bg-muted text-muted-foreground cursor-not-allowed opacity-60"
                      : "bg-primary text-primary-foreground hover:bg-primary/90"
                  }`}
                >
                  <ShoppingBag size={17} />
                  <span>
                    {isNearbyLoading
                      ? "Checking Pharmacy Stock..."
                      : !activePharmacy
                        ? "Out of Stock Nearby"
                        : "Add to Cart"}
                  </span>
                </button>
                {activePharmacy && (
                  <p className="text-[11px] text-muted-foreground text-center">
                    Fulfilling from{" "}
                    <span className="font-medium text-foreground">{activePharmacy.name}</span> (~
                    {activePharmacy.etaMinutes} min)
                  </p>
                )}
              </div>
            </div>

            {/* Info grid */}
            <section
              aria-label="Medicine details"
              className="rounded-card border border-border bg-surface p-4"
            >
              <h2 className="font-heading text-sm font-semibold text-foreground mb-1">Details</h2>

              <div>
                {med.composition && med.composition.length > 0 && (
                  <InfoRow icon={Pill} label="Composition" value={med.composition.join(", ")} />
                )}
                {med.packSize && <InfoRow icon={Package} label="Pack Size" value={med.packSize} />}
                {med.manufacturer && (
                  <InfoRow icon={Building2} label="Manufacturer" value={med.manufacturer} />
                )}
                {med.genericName && (
                  <InfoRow icon={Info} label="Generic Name" value={med.genericName} />
                )}
              </div>
            </section>

            {/* Rx notice */}
            {med.rxRequired && (
              <div
                className="mt-3 flex items-start gap-2.5 p-3 rounded-card bg-orange-50 dark:bg-orange-900/10 border border-orange-200/60 dark:border-orange-800/30"
                role="note"
                aria-label="Prescription required notice"
              >
                <ShieldAlert
                  size={15}
                  className="text-orange-600 dark:text-orange-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-xs text-orange-700 dark:text-orange-400 leading-relaxed">
                  This medicine requires a valid prescription from a registered medical
                  practitioner. Our pharmacist will review your prescription before dispensing.
                </p>
              </div>
            )}

            {/* DDI notice */}
            {!med.ddiCovered && (
              <div
                className="mt-2 flex items-start gap-2.5 p-3 rounded-card bg-amber-50 dark:bg-amber-900/10 border border-amber-200/60 dark:border-amber-800/30"
                role="note"
                aria-label="Drug interaction notice"
              >
                <AlertTriangle
                  size={15}
                  className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                  Drug interaction data for this medicine is not yet in our database. Consult our
                  pharmacist about potential interactions with other medicines you are taking.
                </p>
              </div>
            )}

            {/* Nearby pharmacies teaser — wired to live nearby search */}
            <NearbyPharmaciesTeaser
              medicine={med}
              selectedPharmacyId={activePharmacy?._id}
              onSelectPharmacy={setSelectedPharmacyId}
            />

            {/* Test data badge */}
            {med.isTestData && (
              <p className="mt-3 rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-700/50 dark:bg-amber-900/20 dark:text-amber-200">
                Demo catalog only. Medicine details, manufacturer, prices, and availability are
                unverified and not for clinical or purchasing decisions.
              </p>
            )}
          </>
        )}
      </main>
    </div>
  );
}
