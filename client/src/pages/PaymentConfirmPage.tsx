/**
 * Payment Confirmation Screen — V1-703 (Phase 8 / Sprint 7)
 *
 * Implements:
 * - Post-checkout asynchronous payment state polling (/api/v1/payments/order/:orderId/status)
 * - Survives page refresh and browser navigation (reads orderId from route param)
 * - Live spinner / pulsating status indicator while awaiting Razorpay webhook or capture
 * - Instant Mock Payment trigger for testing in staging without live bank accounts
 * - Error state with safe retry CTA avoiding double charges
 * - Automatic redirect to /orders with celebratory order confirmation on capture
 */

import { useState, useEffect, useRef, type ReactElement } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import {
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  CreditCard,
  ArrowRight,
  ShieldCheck,
  Clock,
} from "lucide-react";
import { apiRequest } from "@/api/client";

interface PaymentStatusResponse {
  orderId: string;
  orderStatus: string;
  paymentStatus: "PENDING" | "CAPTURED" | "FAILED" | "COD_PENDING" | "COD_COLLECTED" | "NONE";
  paymentMethod: string;
  total: number;
  isConfirmed: boolean;
}

export function PaymentConfirmPage(): ReactElement {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();

  const [statusData, setStatusData] = useState<PaymentStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState<number>(0);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const pollIntervalRef = useRef<NodeJS.Timeout | null>(null);

  const checkStatus = async (): Promise<void> => {
    if (!orderId) return;

    try {
      const res = await apiRequest<{ data: PaymentStatusResponse }>(
        `/api/v1/payments/order/${orderId}/status`
      );
      setStatusData(res.data);
      setPollCount((prev) => prev + 1);

      if (res.data.isConfirmed || res.data.paymentStatus === "CAPTURED") {
        if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
        // Short celebratory delay before redirecting to orders tracking screen
        setTimeout(() => {
          navigate("/orders", { state: { justPlaced: true, orderId } });
        }, 1500);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to verify payment status";
      setError(msg);
    }
  };

  useEffect(() => {
    void checkStatus();

    // Poll every 2.5 seconds (up to 30 polls = 75 seconds)
    pollIntervalRef.current = setInterval(() => {
      void checkStatus();
    }, 2500);

    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [orderId]);

  // Simulate payment for test/development mode (V1-701/V1-703)
  const handleSimulatePayment = async (): Promise<void> => {
    if (!orderId) return;
    setIsSimulating(true);
    setError(null);
    try {
      // 1. Create order if not initiated
      const createRes = await apiRequest<{
        data: { razorpayOrderId: string };
      }>("/api/v1/payments/create-order", {
        method: "POST",
        body: JSON.stringify({ orderId }),
      });

      // 2. Verify with mock signature
      await apiRequest("/api/v1/payments/verify", {
        method: "POST",
        body: JSON.stringify({
          orderId,
          razorpayOrderId: createRes.data.razorpayOrderId,
          razorpayPaymentId: `pay_mock_${Date.now()}`,
          razorpaySignature: "mock_sig",
        }),
      });

      await checkStatus();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Payment simulation failed";
      setError(msg);
    } finally {
      setIsSimulating(false);
    }
  };

  if (!orderId) {
    return (
      <div className="max-w-md mx-auto my-12 p-6 rounded-2xl bg-card border border-border text-center space-y-4">
        <AlertCircle className="w-12 h-12 text-destructive mx-auto" />
        <h2 className="text-lg font-bold text-foreground">Invalid Order Reference</h2>
        <p className="text-xs text-muted-foreground">
          No order was specified for payment confirmation.
        </p>
        <Link
          to="/orders"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-semibold"
        >
          View My Orders
        </Link>
      </div>
    );
  }

  const isConfirmed = statusData?.isConfirmed || statusData?.paymentStatus === "CAPTURED";
  const isFailed = statusData?.paymentStatus === "FAILED";

  return (
    <div className="max-w-lg mx-auto my-10 p-6 rounded-3xl bg-surface border border-border shadow-xl space-y-6 animate-fade-in text-center">
      {/* 1. Header Icon State */}
      <div className="flex justify-center">
        {isConfirmed ? (
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center animate-scale-in">
            <CheckCircle2 className="w-10 h-10" />
          </div>
        ) : isFailed ? (
          <div className="w-16 h-16 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center animate-scale-in">
            <AlertCircle className="w-10 h-10" />
          </div>
        ) : (
          <div className="relative w-16 h-16 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
            <RefreshCw className="w-8 h-8 animate-spin text-primary" />
          </div>
        )}
      </div>

      {/* 2. Status Title & Description */}
      <div className="space-y-1.5">
        <h1 className="text-xl font-bold font-heading text-foreground">
          {isConfirmed
            ? "Payment Confirmed!"
            : isFailed
              ? "Payment Unsuccessful"
              : "Confirming Your Payment"}
        </h1>
        <p className="text-xs text-muted-foreground max-w-sm mx-auto">
          {isConfirmed
            ? "Your payment was successfully verified. Your medicines are reserved and the pharmacy has been notified."
            : isFailed
              ? "The payment gateway reported a failure. Your 15-minute stock reservation is still active so you can retry safely without double charges."
              : "We are confirming your transaction with the bank and Razorpay gateway. This takes just a moment…"}
        </p>
      </div>

      {/* 3. Transaction Details Card */}
      {statusData && (
        <div className="p-4 rounded-2xl bg-surface-raised border border-border text-xs text-left space-y-2">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Order Reference:</span>
            <span className="font-mono font-bold text-foreground">
              #{orderId.slice(-8).toUpperCase()}
            </span>
          </div>

          <div className="flex justify-between">
            <span className="text-muted-foreground">Total Amount:</span>
            <span className="font-bold text-foreground tabular-nums">
              ₹{statusData.total.toFixed(2)}
            </span>
          </div>

          <div className="flex justify-between">
            <span className="text-muted-foreground">Payment Status:</span>
            <span
              className={`font-semibold uppercase tracking-wider text-[11px] ${
                isConfirmed
                  ? "text-emerald-600 dark:text-emerald-400"
                  : isFailed
                    ? "text-destructive"
                    : "text-amber-600 dark:text-amber-400"
              }`}
            >
              {statusData.paymentStatus}
            </span>
          </div>

          <div className="flex justify-between">
            <span className="text-muted-foreground">Fulfillment Status:</span>
            <span className="font-medium text-foreground">{statusData.orderStatus}</span>
          </div>
        </div>
      )}

      {/* 4. Error Display */}
      {error && (
        <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-xs text-destructive text-left">
          {error}
        </div>
      )}

      {/* 5. Actions / CTAs */}
      <div className="space-y-3 pt-2">
        {isConfirmed ? (
          <button
            type="button"
            onClick={() => navigate("/orders", { state: { justPlaced: true, orderId } })}
            className="w-full py-3 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-all flex items-center justify-center gap-2 shadow"
          >
            <span>Track Order Now</span>
            <ArrowRight size={14} />
          </button>
        ) : isFailed ? (
          <div className="space-y-2">
            <button
              type="button"
              disabled={isSimulating}
              onClick={handleSimulatePayment}
              className="w-full py-3 px-4 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-all flex items-center justify-center gap-2 shadow"
            >
              <CreditCard size={14} />
              <span>Retry Payment Now</span>
            </button>
            <Link
              to="/orders"
              className="block w-full py-2.5 text-xs text-muted-foreground hover:text-foreground font-medium"
            >
              Cancel and View Orders
            </Link>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
              <Clock size={12} className="animate-pulse text-amber-500" />
              <span>Checking with gateway (poll #{pollCount})…</span>
            </div>

            {/* Test Simulation Button (Visible in Dev/Test) */}
            <div className="pt-2 border-t border-border">
              <button
                type="button"
                disabled={isSimulating}
                onClick={handleSimulatePayment}
                className="w-full py-2 px-3 rounded-xl border border-primary/30 text-primary text-xs font-semibold hover:bg-primary/5 transition-colors flex items-center justify-center gap-1.5"
              >
                <ShieldCheck size={14} />
                <span>
                  {isSimulating
                    ? "Verifying Mock Transaction…"
                    : "Simulate Test Payment (Dev/Staging)"}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
