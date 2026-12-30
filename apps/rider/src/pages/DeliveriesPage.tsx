import React, { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Lock, MapPin, PackageCheck, Store } from "lucide-react";
import { apiRequest, ApiError } from "../lib/api";
import { useAuthStore } from "../store/auth.store";

interface DeliveryStop {
  stopIndex: number;
  storeName: string;
  pickupZone: string;
  pickupVerified: boolean;
}

interface ActiveDelivery {
  deliveryId: string;
  orderId: string;
  state: string;
  readinessState: "PREPARING" | "READY_FOR_PICKUP" | "ON_HOLD" | "DELAYED" | "CANCELLED";
  readinessRevision: number;
  packageCount: number;
  handlingInstructions: string | null;
  holdReasonCategory: string | null;
  version: number;
  dropZone: string;
  dropInstructions: string | null;
  codAmountPaise: number;
  customerOtpLocked: boolean;
  stops: DeliveryStop[];
}

export const DeliveriesPage: React.FC = () => {
  const rider = useAuthStore((s) => s.rider);
  const [loading, setLoading] = useState(true);
  const [delivery, setDelivery] = useState<ActiveDelivery | null>(null);
  const [v4Tasks, setV4Tasks] = useState<
    Array<{
      taskId: string;
      taskType: "NGO_PICKUP" | "LAB_COURIER";
      opaqueRef: string;
      state: string;
      revision: number;
      zone: string;
      windowLabel: string;
      packageCount: number;
      handlingCode: string;
    }>
  >([]);
  const [pickupCode, setPickupCode] = useState("");
  const [customerOtp, setCustomerOtp] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadDelivery = () => {
    Promise.all([
      apiRequest<{ active: ActiveDelivery | null }>("/deliveries"),
      apiRequest<{ tasks: typeof v4Tasks }>("/v4/tasks").catch(() => ({ tasks: [] })),
    ])
      .then(([delRes, v4Res]) => {
        setDelivery(delRes.active);
        setV4Tasks(v4Res.tasks ?? []);
        setError(null);
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : "Unable to load deliveries.");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (rider?.status === "approved") {
      loadDelivery();
    } else {
      setLoading(false);
    }
  }, [rider?.status]);

  const handleTransition = async (nextState: string) => {
    if (!delivery) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await apiRequest<ActiveDelivery>(
        `/deliveries/${delivery.deliveryId}/transition`,
        {
          method: "POST",
          body: JSON.stringify({ state: nextState, version: delivery.version }),
        }
      );
      setDelivery(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Transition failed.");
    } finally {
      setBusy(false);
    }
  };

  const handlePickupVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delivery || delivery.readinessState !== "READY_FOR_PICKUP") return;
    const nextStop = delivery.stops.filter(s => !s.pickupVerified)
      .sort((a, b) => a.stopIndex - b.stopIndex)[0];
    if (!nextStop) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await apiRequest<ActiveDelivery>(
        `/deliveries/${delivery.deliveryId}/pickup-verify`,
        {
          method: "POST",
          body: JSON.stringify({ stopIndex: nextStop.stopIndex, code: pickupCode }),
        }
      );
      setDelivery(updated);
      setPickupCode("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Invalid pickup code.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeliverOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!delivery) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/deliveries/${delivery.deliveryId}/deliver`, {
        method: "POST",
        body: JSON.stringify({ otp: customerOtp }),
      });
      setDelivery(null);
      setCustomerOtp("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Invalid customer OTP.");
    } finally {
      setBusy(false);
    }
  };

  if (rider?.status !== "approved") {
    return (
      <div className="card p-6 text-center space-y-3 animate-fade-in">
        <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-bold">Deliveries Locked</h1>
        <p className="text-sm text-muted-foreground">
          Only approved Delivery Partners can access active delivery assignments.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      <h1 className="text-xl font-bold">Assigned Deliveries</h1>

      {busy && (
        <div role="status" className="card p-3 border-info/30 bg-info/10 text-xs text-info font-medium">
          Awaiting server confirmation...
        </div>
      )}

      {error && (
        <div role="alert" className="card p-3 border-danger/30 bg-danger/10 text-xs text-danger">
          {error}
        </div>
      )}

      {v4Tasks.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
            Delegated Logistics Tasks
          </h2>
          {v4Tasks.map((task) => (
            <div key={task.taskId} className="card p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-muted-foreground">{task.opaqueRef}</span>
                <span className="badge-info">{task.state.replace(/_/g, " ")}</span>
              </div>
              <div className="text-sm font-semibold">
                {task.taskType === "NGO_PICKUP" ? "NGO Sealed Pickup" : "Lab Sealed Courier"} ·{" "}
                {task.packageCount} pkg
              </div>
              <div className="text-xs text-muted-foreground">
                Zone {task.zone} · {task.windowLabel} · Handling: {task.handlingCode}
              </div>
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <div className="card p-6 text-center text-sm text-muted-foreground">Loading...</div>
      ) : !delivery ? (
        <div className="card p-6 text-center space-y-3">
          <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
            <PackageCheck className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold">No active deliveries</h2>
          <p className="text-xs text-muted-foreground">
            Go online on your Dashboard to receive delivery offers.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-muted-foreground">
                Order #{delivery.orderId.slice(0, 10)} · {delivery.packageCount} pkg
              </span>
              <span
                className={
                  delivery.readinessState === "READY_FOR_PICKUP"
                    ? "badge-success"
                    : delivery.readinessState === "ON_HOLD" || delivery.readinessState === "CANCELLED"
                      ? "badge-danger"
                      : "badge-rx"
                }
              >
                {delivery.readinessState.replace(/_/g, " ")}
              </span>
            </div>
            {delivery.handlingInstructions && (
              <div className="text-xs text-muted-foreground">
                Handling: {delivery.handlingInstructions}
              </div>
            )}
            {(delivery.readinessState === "PREPARING" || delivery.readinessState === "ON_HOLD") && (
              <div role="alert" className="rounded-button bg-warning/15 border border-warning/30 px-3 py-2 text-xs text-warning font-medium">
                {delivery.state === "PICKED_UP" || delivery.state === "OUT_FOR_DELIVERY" || delivery.state === "AT_CUSTOMER"
                  ? "Delivery is on hold. Contact dispatch support or return package to pharmacy."
                  : "Pharmacy preparation is pending; contact dispatch."}
              </div>
            )}
            <div className="text-sm font-mono tabular-nums">
              {delivery.codAmountPaise > 0
                ? `COD Due: ₹${(delivery.codAmountPaise / 100).toFixed(2)}`
                : "Prepaid Order"}
            </div>
          </div>

          <div className="card p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Store className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Stage A — Pharmacy Pickup</span>
            </div>
            {delivery.stops.map((s) => (
              <div key={s.stopIndex} className="text-xs text-muted-foreground flex justify-between">
                <span>
                  {s.storeName} ({s.pickupZone})
                </span>
                {s.pickupVerified && (
                  <span className="text-primary font-semibold inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Verified
                  </span>
                )}
              </div>
            ))}

            {delivery.state === "ASSIGNED" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleTransition("TRAVELLING_TO_PHARMACY")}
                className="btn-primary w-full min-h-[48px]"
              >
                Start Trip to Pharmacy
              </button>
            )}

            {delivery.state === "TRAVELLING_TO_PHARMACY" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleTransition("AT_PHARMACY")}
                className="btn-primary w-full min-h-[48px]"
              >
                Arrived at Pharmacy
              </button>
            )}

            {delivery.state === "AT_PHARMACY" && delivery.readinessState === "READY_FOR_PICKUP" && (
              <form onSubmit={handlePickupVerify} className="space-y-3 pt-1">
                <input
                  type="text"
                  value={pickupCode}
                  onChange={(e) => setPickupCode(e.target.value)}
                  placeholder="Enter pharmacy pickup code"
                  className="input-base font-mono"
                  required
                />
                <button type="submit" disabled={busy} className="btn-primary w-full min-h-[48px]">
                  Verify Pickup Code
                </button>
              </form>
            )}
          </div>

          <div className="card p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <MapPin className="h-4 w-4 text-primary" aria-hidden="true" />
              <span>Stage B — Customer Drop ({delivery.dropZone})</span>
            </div>
            {delivery.dropInstructions && (
              <p className="text-xs text-muted-foreground">{delivery.dropInstructions}</p>
            )}

            {delivery.state === "PICKED_UP" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleTransition("OUT_FOR_DELIVERY")}
                className="btn-primary w-full min-h-[48px]"
              >
                Confirm Out for Delivery
              </button>
            )}

            {delivery.state === "OUT_FOR_DELIVERY" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleTransition("AT_CUSTOMER")}
                className="btn-primary w-full min-h-[48px]"
              >
                Arrived at Customer
              </button>
            )}

            {delivery.state === "AT_CUSTOMER" && (
              <form onSubmit={handleDeliverOtp} className="space-y-3 pt-1">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <KeyRound className="h-4 w-4 text-primary" aria-hidden="true" />
                  <span>Enter 6-digit customer handover OTP</span>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={customerOtp}
                  onChange={(e) => setCustomerOtp(e.target.value.replace(/\D/g, ""))}
                  placeholder="6-digit OTP"
                  className="input-base font-mono text-center text-lg tracking-widest"
                  required
                />
                <button
                  type="submit"
                  disabled={busy || delivery.customerOtpLocked}
                  className="btn-primary w-full min-h-[48px]"
                >
                  Complete Delivery
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
