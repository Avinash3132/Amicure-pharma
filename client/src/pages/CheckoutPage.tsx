/**
 * Checkout Screen — V1-405
 *
 * Implements:
 * - Address form with pin-code zone validation (211001 pilot)
 * - Integrated SlotPicker (2-hour express vs scheduled)
 * - Payment method selection (Razorpay vs Cash on Delivery)
 * - Double-submit prevention with client idempotency key
 * - Stock conflict & slot full re-route sheet / modal
 * - Seamless order placement with redirection to /orders
 */

import { useState, useId } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  MapPin,
  CreditCard,
  Banknote,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  Loader2,
  Building2,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { useCartStore } from "@/store/cart.store";
import type { SelectedSlot } from "@/components/SlotPicker";
import { SlotPicker } from "@/components/SlotPicker";
import { apiRequest } from "@/api/client";

interface RazorpayResponsePayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutConfig {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  handler: (response: RazorpayResponsePayload) => Promise<void> | void;
  modal?: {
    ondismiss?: () => void;
  };
}

interface RazorpayCheckoutInstance {
  open: () => void;
}

interface WindowWithRazorpay extends Window {
  Razorpay?: new (config: RazorpayCheckoutConfig) => RazorpayCheckoutInstance;
}

export function CheckoutPage(): JSX.Element {
  const navigate = useNavigate();
  const rawId = useId();
  const { items, pharmacy, clearCart, totalPrice, hasRxItems } = useCartStore();

  // Address state
  const [address, setAddress] = useState({
    line1: "Flat 402, Green Park Apartments",
    line2: "Near Civil Lines",
    city: "Prayagraj",
    state: "Uttar Pradesh",
    pinCode: "211001",
  });

  const [pinError, setPinError] = useState<string | null>(null);

  // Delivery slot state
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot | null>(null);

  // Payment method state
  const [paymentMethod, setPaymentMethod] = useState<"razorpay" | "cod">("cod");

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Stock Conflict / Re-route modal
  const [conflictModal, setConflictModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    conflictItem?: Record<string, unknown>;
  }>({
    isOpen: false,
    title: "",
    message: "",
  });

  // Unique idempotency key per checkout session
  const [idempotencyKey] = useState(
    () => `order-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`
  );

  const subtotal = totalPrice();
  const deliveryFee = selectedSlot?.type === "2-hour" ? 50 : subtotal >= 500 ? 0 : 30;
  const total = Number((subtotal + deliveryFee).toFixed(2));
  const requiresRx = hasRxItems();

  const handlePinCodeChange = (pin: string): void => {
    const cleaned = pin.replace(/\D/g, "").slice(0, 6);
    setAddress((prev) => ({ ...prev, pinCode: cleaned }));
    if (cleaned.length === 6 && cleaned !== "211001") {
      setPinError("Pilot launch is currently active in pin code 211001 (Prayagraj).");
    } else {
      setPinError(null);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();

    if (!pharmacy?.id) {
      setSubmitError("No fulfilling pharmacy selected. Please return to cart.");
      return;
    }

    if (items.length === 0) {
      setSubmitError("Your cart is empty.");
      return;
    }

    if (!address.line1.trim() || !address.pinCode.trim()) {
      setSubmitError("Please provide a valid street address and 6-digit pin code.");
      return;
    }

    if (address.pinCode.length !== 6) {
      setSubmitError("Pin code must be exactly 6 digits.");
      return;
    }

    if (pinError) {
      setSubmitError(pinError);
      return;
    }

    if (address.pinCode !== "211001") {
      setSubmitError("Pilot launch is currently active in pin code 211001 (Prayagraj).");
      return;
    }

    if (!selectedSlot) {
      setSubmitError("Please select a delivery slot to proceed.");
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      const payload = {
        pharmacyId: pharmacy.id,
        items: items.map((i) => ({
          medicineId: i.medicineId,
          quantity: i.quantity,
        })),
        address: {
          line1: address.line1,
          line2: address.line2,
          city: address.city,
          state: address.state,
          pinCode: address.pinCode,
        },
        slot: {
          type: selectedSlot.type,
          windowStart: selectedSlot.windowStart,
          windowEnd: selectedSlot.windowEnd,
        },
        paymentMethod,
        hasRx: requiresRx,
      };

      const res = await apiRequest<{ data: { order: { _id: string } } }>("/api/v1/orders", {
        method: "POST",
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });

      const orderId = res.data.order._id;

      // Clear cart on successful order placement
      clearCart();

      // If Razorpay online payment: initiate payment and route to confirmation screen (V1-701/V1-703)
      if (paymentMethod === "razorpay") {
        try {
          const payRes = await apiRequest<{
            data: {
              razorpayOrderId: string;
              amountInPaise: number;
              keyId: string;
            };
          }>("/api/v1/payments/create-order", {
            method: "POST",
            body: JSON.stringify({ orderId }),
          });

          // Check if Razorpay SDK script is available in browser window
          const win = window as WindowWithRazorpay;
          if (typeof win.Razorpay !== "undefined") {
            const rzp = new win.Razorpay({
              key: payRes.data.keyId,
              amount: payRes.data.amountInPaise,
              currency: "INR",
              name: "Amicure Pharma",
              description: `Order #${orderId.slice(-8).toUpperCase()}`,
              order_id: payRes.data.razorpayOrderId,
              handler: async (response: RazorpayResponsePayload) => {
                try {
                  await apiRequest("/api/v1/payments/verify", {
                    method: "POST",
                    body: JSON.stringify({
                      orderId,
                      razorpayOrderId: response.razorpay_order_id,
                      razorpayPaymentId: response.razorpay_payment_id,
                      razorpaySignature: response.razorpay_signature,
                    }),
                  });
                  navigate("/orders", { state: { justPlaced: true, orderId } });
                } catch {
                  navigate(`/payment/confirm/${orderId}`);
                }
              },
              modal: {
                ondismiss: () => {
                  navigate(`/payment/confirm/${orderId}`);
                },
              },
            });
            rzp.open();
            return;
          }
        } catch (payErr) {
          console.warn("[Checkout] Failed to invoke Razorpay checkout modal immediately:", payErr);
        }

        navigate(`/payment/confirm/${orderId}`);
        return;
      }

      // COD: navigate directly to orders tracking screen
      navigate("/orders", {
        state: { newOrderId: orderId, justPlaced: true },
      });
    } catch (err: unknown) {
      setIsSubmitting(false);
      const appErr = err as {
        code?: string;
        statusCode?: number;
        message?: string;
        details?: Record<string, unknown>;
      };

      if (appErr.code === "SLOT_CAPACITY_REACHED") {
        setConflictModal({
          isOpen: true,
          title: "Delivery Slot Full",
          message:
            "The delivery slot you selected reached its maximum capacity. Please pick another delivery window.",
        });
      } else if (appErr.code === "INSUFFICIENT_STOCK" || appErr.statusCode === 409) {
        setConflictModal({
          isOpen: true,
          title: "Stock Availability Changed",
          message:
            appErr.message ||
            "One or more medicines in your order were reserved by another customer or are no longer available in the requested quantity.",
          conflictItem: appErr.details,
        });
      } else {
        setSubmitError(appErr.message || "Could not place order. Please try again.");
      }
    }
  };

  if (items.length === 0) {
    return (
      <div className="max-w-xl mx-auto px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-foreground mb-2">No items to checkout</h1>
        <p className="text-sm text-muted-foreground mb-4">Your cart is currently empty.</p>
        <Link
          to="/search"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold text-sm"
        >
          Browse Medicines
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6 animate-fade-in">
      {/* Checkout Title */}
      <div>
        <h1 className="font-heading text-2xl font-bold text-foreground">Checkout</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          Review delivery details, select slot & confirm payment
        </p>
      </div>

      <form onSubmit={handlePlaceOrder} className="space-y-6">
        {/* 1. Delivery Address Card */}
        <section
          aria-label="Delivery Address"
          className="p-5 rounded-2xl bg-surface border border-border space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
              <MapPin size={17} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-foreground">Delivery Address</h2>
              <p className="text-[11px] text-muted-foreground">Delivered directly to your door</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label htmlFor={`${rawId}-line1`} className="block font-medium text-foreground mb-1">
                Flat / House No. / Building / Street *
              </label>
              <input
                id={`${rawId}-line1`}
                type="text"
                required
                value={address.line1}
                onChange={(e) => setAddress({ ...address, line1: e.target.value })}
                placeholder="Flat / Building name, street"
                className="w-full px-3 py-2.5 rounded-xl border border-border bg-surface-raised focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor={`${rawId}-line2`} className="block font-medium text-foreground mb-1">
                Landmark / Area (Optional)
              </label>
              <input
                id={`${rawId}-line2`}
                type="text"
                value={address.line2}
                onChange={(e) => setAddress({ ...address, line2: e.target.value })}
                placeholder="Near landmark or landmark station"
                className="w-full px-3 py-2.5 rounded-xl border border-border bg-surface-raised focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div>
              <label htmlFor={`${rawId}-city`} className="block font-medium text-foreground mb-1">
                City
              </label>
              <input
                id={`${rawId}-city`}
                type="text"
                required
                value={address.city}
                onChange={(e) => setAddress({ ...address, city: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl border border-border bg-surface-raised focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div>
              <label
                htmlFor={`${rawId}-pincode`}
                className="block font-medium text-foreground mb-1"
              >
                Pin Code (6 digits) *
              </label>
              <input
                id={`${rawId}-pincode`}
                type="text"
                required
                maxLength={6}
                value={address.pinCode}
                onChange={(e) => handlePinCodeChange(e.target.value)}
                placeholder="211001"
                className={`w-full px-3 py-2.5 rounded-xl border bg-surface-raised focus:outline-none focus:ring-1 ${
                  pinError
                    ? "border-destructive focus:ring-destructive"
                    : "border-border focus:ring-primary"
                }`}
              />
              {pinError && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium">
                  {pinError}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* 2. Delivery Slot Card */}
        {pharmacy && (
          <section
            aria-label="Delivery Slot"
            className="p-5 rounded-2xl bg-surface border border-border space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
                  <Clock size={17} />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-foreground">Delivery Window</h2>
                  <p className="text-[11px] text-muted-foreground">
                    Select preferred arrival window
                  </p>
                </div>
              </div>

              {selectedSlot && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-primary/10 text-primary">
                  {selectedSlot.type === "2-hour" ? "⚡ Express" : "📅 Scheduled"}
                </span>
              )}
            </div>

            <SlotPicker
              pharmacyId={pharmacy.id}
              selectedSlot={selectedSlot}
              onSelectSlot={setSelectedSlot}
              disabled={isSubmitting}
            />
          </section>
        )}

        {/* 3. Payment Method Card */}
        <section
          aria-label="Payment Method"
          className="p-5 rounded-2xl bg-surface border border-border space-y-4"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
              <CreditCard size={17} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-foreground">Payment Method</h2>
              <p className="text-[11px] text-muted-foreground">Safe & encrypted payments</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={total > 5000}
              onClick={() => setPaymentMethod("cod")}
              className={`p-3.5 rounded-xl border text-left transition-all flex items-center justify-between ${
                total > 5000
                  ? "opacity-50 cursor-not-allowed bg-muted/40 border-border"
                  : paymentMethod === "cod"
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border hover:border-primary/50 bg-surface"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <Banknote size={18} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-foreground">Cash on Delivery</h3>
                  <p className="text-[11px] text-muted-foreground">
                    {total > 5000
                      ? "Unavailable over ₹5,000 (Pay online)"
                      : "Pay cash or UPI at delivery"}
                  </p>
                </div>
              </div>
              {paymentMethod === "cod" && total <= 5000 && (
                <CheckCircle2 size={16} className="text-primary" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setPaymentMethod("razorpay")}
              className={`p-3.5 rounded-xl border text-left transition-all flex items-center justify-between ${
                paymentMethod === "razorpay"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border hover:border-primary/50 bg-surface"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <CreditCard size={18} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-foreground">Pay Online (Razorpay)</h3>
                  <p className="text-[11px] text-muted-foreground">UPI, Cards, NetBanking</p>
                </div>
              </div>
              {paymentMethod === "razorpay" && <CheckCircle2 size={16} className="text-primary" />}
            </button>
          </div>
        </section>

        {/* 4. Order Summary */}
        <section
          aria-label="Order Summary"
          className="p-5 rounded-2xl bg-surface border border-border space-y-3 text-xs"
        >
          <div className="flex items-center justify-between pb-2 border-b border-border">
            <h2 className="font-heading text-sm font-bold text-foreground">Order Summary</h2>
            {pharmacy && (
              <span className="text-muted-foreground flex items-center gap-1 text-[11px]">
                <Building2 size={12} /> {pharmacy.name}
              </span>
            )}
          </div>

          <div className="space-y-1.5 text-muted-foreground">
            {items.map((i) => (
              <div key={i.medicineId} className="flex justify-between">
                <span>
                  {i.quantity}x {i.name}
                </span>
                <span className="text-foreground font-medium tabular-nums">
                  ₹{(i.price * i.quantity).toFixed(2)}
                </span>
              </div>
            ))}
          </div>

          <div className="border-t border-border pt-2 space-y-1.5">
            <div className="flex justify-between text-muted-foreground">
              <span>Item Subtotal</span>
              <span className="text-foreground tabular-nums">₹{subtotal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Delivery Fee ({selectedSlot?.type === "2-hour" ? "Express" : "Standard"})</span>
              <span className="text-foreground tabular-nums">
                {deliveryFee === 0 ? "FREE" : `₹${deliveryFee.toFixed(2)}`}
              </span>
            </div>
            <div className="border-t border-border pt-2 flex justify-between font-bold text-sm text-foreground">
              <span>Total Amount</span>
              <span className="text-primary text-base tabular-nums">₹{total.toFixed(2)}</span>
            </div>
          </div>
        </section>

        {/* Prescription notice */}
        {requiresRx && (
          <div className="p-3.5 rounded-xl bg-orange-500/10 border border-orange-500/20 text-xs text-orange-700 dark:text-orange-400 flex items-start gap-2">
            <ShieldCheck size={16} className="shrink-0 mt-0.5" />
            <p>
              This order contains prescription medications. Your order will be placed in{" "}
              <strong>Pending Prescription</strong> status until prescription verification is
              completed.
            </p>
          </div>
        )}

        {/* Submit Error */}
        {submitError && (
          <div className="p-3.5 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive flex items-center gap-2">
            <AlertTriangle size={16} className="shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Place Order CTA with Double-Submit Prevention */}
        <div>
          <button
            type="submit"
            disabled={isSubmitting || !selectedSlot}
            className="w-full py-4 px-4 rounded-xl bg-primary text-primary-foreground font-bold shadow-lg hover:bg-primary/90 transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed text-sm"
          >
            {isSubmitting ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                <span>Reserving Stock & Placing Order…</span>
              </>
            ) : (
              <>
                <span>Confirm & Place Order (₹{total.toFixed(2)})</span>
                <ArrowRight size={17} />
              </>
            )}
          </button>
        </div>
      </form>

      {/* Stock Conflict / Re-route Sheet Modal */}
      {conflictModal.isOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-surface border border-border p-6 rounded-2xl max-w-md w-full space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center">
              <AlertTriangle size={24} />
            </div>

            <div>
              <h2 className="font-heading text-lg font-bold text-foreground">
                {conflictModal.title}
              </h2>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                {conflictModal.message}
              </p>
            </div>

            <div className="flex flex-col gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setConflictModal({ isOpen: false, title: "", message: "" });
                  navigate("/cart");
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-all"
              >
                Return to Cart & Adjust Stock
              </button>

              <button
                type="button"
                onClick={() => {
                  setConflictModal({ isOpen: false, title: "", message: "" });
                  navigate("/search");
                }}
                className="w-full py-2.5 px-4 rounded-xl border border-border bg-surface-raised text-foreground text-xs font-semibold hover:bg-surface transition-all"
              >
                Find Alternate Pharmacy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
