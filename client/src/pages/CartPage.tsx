/**
 * Cart Screen — V1-402
 *
 * Implements:
 * - Quantity steppers capped by live inventory
 * - Un-obscured Drug-Drug Interaction (DDI) alerts visible without a tap (FR-DDI-01/03)
 * - Transparent delivery fee & pricing calculation
 * - Stock conflict resolution (swap or removal)
 * - Selected pharmacy header with ETA
 * - Empty cart state
 */

import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ShoppingBag,
  Trash2,
  Plus,
  Minus,
  Building2,
  AlertTriangle,
  ShieldAlert,
  ArrowRight,
  Info,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import { useCartStore } from "@/store/cart.store";

export function CartPage(): JSX.Element {
  const navigate = useNavigate();
  const {
    items,
    pharmacy,
    removeItem,
    updateQuantity,
    clearCart,
    totalItems,
    totalPrice,
    validateWithServer,
    serverValidation,
    isValidating,
    validationError,
  } = useCartStore();

  const [hasValidatedOnLoad, setHasValidatedOnLoad] = useState(false);

  // Validate cart against server on mount if items and pharmacy are set
  useEffect(() => {
    if (items.length > 0 && pharmacy?.id && !hasValidatedOnLoad) {
      void validateWithServer();
      setHasValidatedOnLoad(true);
    }
  }, [items.length, pharmacy?.id, hasValidatedOnLoad, validateWithServer]);

  const isEmpty = items.length === 0;
  const subtotal = serverValidation?.pricing?.subtotal ?? totalPrice();
  const deliveryFee = serverValidation?.pricing?.deliveryFee ?? (subtotal >= 500 ? 0 : 30);
  const total = serverValidation?.pricing?.total ?? subtotal + deliveryFee;

  const stockConflicts = serverValidation?.stockConflicts ?? [];
  const hasConflicts = stockConflicts.length > 0;
  const ddiAlerts = serverValidation?.ddi;

  if (isEmpty) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12 text-center animate-fade-in">
        <div className="w-20 h-20 mx-auto mb-6 rounded-3xl bg-primary/10 flex items-center justify-center text-primary shadow-inner">
          <ShoppingBag size={36} />
        </div>
        <h1 className="font-heading text-2xl font-bold text-foreground mb-2">Your cart is empty</h1>
        <p className="text-sm text-muted-foreground max-w-sm mx-auto mb-8">
          Search for prescribed medicines, OTC essentials, or browse nearby pharmacy catalogs.
        </p>
        <Link
          to="/search"
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold shadow-md hover:bg-primary/90 transition-all"
        >
          <span>Find Medicines</span>
          <ArrowRight size={16} />
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6 animate-fade-in">
      {/* Title & Clear Cart Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">Shopping Cart</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            {totalItems()} {totalItems() === 1 ? "item" : "items"} in cart
          </p>
        </div>
        <button
          type="button"
          onClick={clearCart}
          className="text-xs text-muted-foreground hover:text-destructive transition-colors flex items-center gap-1"
        >
          <Trash2 size={13} />
          <span>Clear all</span>
        </button>
      </div>

      {/* Selected Pharmacy Header */}
      {pharmacy && (
        <div className="p-4 rounded-2xl bg-surface border border-border flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-secondary/10 flex items-center justify-center text-secondary shrink-0">
              <Building2 size={20} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  Fulfilling Pharmacy
                </span>
                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-secondary bg-secondary/10 px-1.5 py-0.2 rounded-full">
                  <CheckCircle2 size={10} /> Verified
                </span>
              </div>
              <h2 className="text-sm font-bold text-foreground">{pharmacy.name}</h2>
              {pharmacy.distanceKm !== undefined && (
                <p className="text-xs text-muted-foreground">
                  ~{pharmacy.distanceKm.toFixed(1)} km away • Delivery in ~
                  {pharmacy.etaMinutes ?? 45} mins
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void validateWithServer();
            }}
            disabled={isValidating}
            className="p-2 text-muted-foreground hover:text-primary transition-colors rounded-lg hover:bg-surface-raised"
            title="Refresh live prices & inventory"
            aria-label="Refresh live prices and inventory"
          >
            <RefreshCw size={16} className={isValidating ? "animate-spin text-primary" : ""} />
          </button>
        </div>
      )}

      {/* Stock Conflicts Alert */}
      {hasConflicts && (
        <div
          className="p-4 rounded-2xl bg-destructive/10 border border-destructive/30 space-y-3"
          role="alert"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="text-destructive shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-destructive">Stock Conflict Detected</h3>
              <p className="text-xs text-foreground/80 mt-0.5">
                Some items in your cart exceed the pharmacy&apos;s currently available stock. Please
                adjust quantities before checkout.
              </p>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            {stockConflicts.map((c) => (
              <div
                key={c.medicineId}
                className="flex items-center justify-between bg-surface/80 p-2.5 rounded-xl border border-destructive/20 text-xs"
              >
                <div>
                  <span className="font-semibold text-foreground">{c.name}</span>
                  <p className="text-muted-foreground">
                    Requested: <strong className="text-destructive">{c.requestedQty}</strong> |
                    Available: <strong>{c.availableQty}</strong>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {c.availableQty > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        updateQuantity(c.medicineId, c.availableQty);
                        void validateWithServer();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-primary/10 text-primary font-semibold hover:bg-primary/20"
                    >
                      Set to {c.availableQty}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        removeItem(c.medicineId);
                        void validateWithServer();
                      }}
                      className="px-2.5 py-1 rounded-lg bg-destructive/10 text-destructive font-semibold hover:bg-destructive/20"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Prominent DDI Interaction Alerts (FR-DDI-01/03 - visible without tap) */}
      {ddiAlerts && ddiAlerts.hasInteractions && (
        <div
          className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-2.5"
          role="region"
          aria-label="Drug interaction alerts"
        >
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={18} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-amber-700 dark:text-amber-400">
                  Drug Interaction Notice
                </h3>
                {ddiAlerts.hasSevere && (
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-destructive/10 text-destructive border border-destructive/20">
                    Severe Flag
                  </span>
                )}
              </div>
              <p className="text-xs text-foreground/80 mt-0.5">
                We detected potential drug-drug interactions between medicines in your cart. A
                registered pharmacist will review this order before dispensing.
              </p>
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            {ddiAlerts.interactions.map((inter, idx) => (
              <div
                key={idx}
                className="p-2.5 rounded-xl bg-surface/80 border border-amber-500/20 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">
                    {inter.medicineAName || inter.medicineA} ↔{" "}
                    {inter.medicineBName || inter.medicineB}
                  </span>
                  <span
                    className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded ${
                      inter.severity === "severe"
                        ? "bg-destructive/10 text-destructive"
                        : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                    }`}
                  >
                    {inter.severity}
                  </span>
                </div>
                {inter.note && (
                  <p className="text-muted-foreground text-[11px] mt-1 leading-relaxed">
                    {inter.note}
                  </p>
                )}
              </div>
            ))}
          </div>

          <p className="text-[10px] text-muted-foreground/70 italic flex items-center gap-1 pt-1 border-t border-amber-500/20">
            <Info size={11} /> {ddiAlerts.disclaimer}
          </p>
        </div>
      )}

      {/* Validation Error Message */}
      {validationError && (
        <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive flex items-center gap-2">
          <AlertTriangle size={15} className="shrink-0" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Cart Items List */}
      <div className="space-y-3" role="list" aria-label="Cart items">
        {items.map((item) => {
          const conflict = stockConflicts.find((c) => c.medicineId === item.medicineId);
          const max = item.maxAvailable ?? Infinity;
          const isAtMax = item.quantity >= max;

          return (
            <div
              key={item.medicineId}
              role="listitem"
              className={`p-4 rounded-2xl bg-surface border transition-all ${
                conflict
                  ? "border-destructive/40 shadow-sm shadow-destructive/5"
                  : "border-border hover:border-border/80"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-foreground">{item.name}</h3>
                    {item.rxRequired && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20">
                        Rx Required
                      </span>
                    )}
                  </div>
                  {item.genericName && (
                    <p className="text-xs text-muted-foreground mt-0.5">{item.genericName}</p>
                  )}
                  {item.packSize && (
                    <p className="text-[11px] text-muted-foreground/80">{item.packSize}</p>
                  )}

                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-sm font-bold text-foreground">
                      ₹{(item.price * item.quantity).toFixed(2)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      (₹{item.price.toFixed(2)} each)
                    </span>
                  </div>
                </div>

                {/* Quantity Stepper */}
                <div className="flex flex-col items-end gap-2">
                  <div className="flex items-center border border-border rounded-xl bg-surface-raised overflow-hidden">
                    <button
                      type="button"
                      onClick={() => updateQuantity(item.medicineId, item.quantity - 1)}
                      className="p-1.5 hover:bg-surface text-muted-foreground hover:text-foreground transition-colors"
                      aria-label="Decrease quantity"
                    >
                      <Minus size={14} />
                    </button>
                    <span className="w-8 text-center text-xs font-bold text-foreground tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={isAtMax}
                      onClick={() => updateQuantity(item.medicineId, item.quantity + 1)}
                      className="p-1.5 hover:bg-surface text-muted-foreground hover:text-foreground transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                      aria-label="Increase quantity"
                      title={isAtMax ? "Reached maximum available store stock" : undefined}
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeItem(item.medicineId)}
                    className="text-[11px] text-muted-foreground hover:text-destructive transition-colors flex items-center gap-1"
                  >
                    <Trash2 size={12} /> Remove
                  </button>
                </div>
              </div>

              {item.maxAvailable !== undefined && item.maxAvailable < 10 && (
                <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-2 font-medium">
                  Only {item.maxAvailable} units remaining in pharmacy stock
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Bill Details Summary Card */}
      <section
        aria-label="Bill details"
        className="p-5 rounded-2xl bg-surface border border-border space-y-3"
      >
        <h3 className="font-heading text-sm font-bold text-foreground">Bill Summary</h3>

        <div className="space-y-2 text-xs">
          <div className="flex justify-between text-muted-foreground">
            <span>Item Subtotal</span>
            <span className="text-foreground font-medium tabular-nums">₹{subtotal.toFixed(2)}</span>
          </div>

          <div className="flex justify-between text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <span>Delivery Fee</span>
              {deliveryFee === 0 && (
                <span className="text-[10px] font-bold text-secondary bg-secondary/10 px-1.5 py-0.2 rounded">
                  Free Over ₹500
                </span>
              )}
            </div>
            <span className="text-foreground font-medium tabular-nums">
              {deliveryFee === 0 ? "FREE" : `₹${deliveryFee.toFixed(2)}`}
            </span>
          </div>

          <div className="border-t border-border pt-2 flex justify-between text-sm font-bold text-foreground">
            <span>Total Payable</span>
            <span className="text-primary text-base tabular-nums">₹{total.toFixed(2)}</span>
          </div>
        </div>
      </section>

      {/* Rx Reminder if prescription needed */}
      {items.some((i) => i.rxRequired) && (
        <div className="p-3.5 rounded-xl bg-orange-500/10 border border-orange-500/20 text-xs text-orange-700 dark:text-orange-400 flex items-start gap-2.5">
          <ShieldAlert size={16} className="shrink-0 mt-0.5" />
          <p>
            Your order contains prescription medicine. You will be able to upload your prescription
            or have a pharmacist verify your script after placing the order.
          </p>
        </div>
      )}

      {/* Checkout CTA */}
      <div className="pt-2">
        <button
          type="button"
          disabled={hasConflicts || isValidating}
          onClick={() => navigate("/checkout")}
          className="w-full py-3.5 px-4 rounded-xl bg-primary text-primary-foreground font-semibold shadow-lg hover:bg-primary/90 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
        >
          {isValidating ? (
            <>
              <RefreshCw size={16} className="animate-spin" />
              <span>Checking Availability…</span>
            </>
          ) : hasConflicts ? (
            <>
              <AlertTriangle size={16} />
              <span>Resolve Stock Conflicts to Continue</span>
            </>
          ) : (
            <>
              <span>Proceed to Checkout</span>
              <ArrowRight size={16} />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
