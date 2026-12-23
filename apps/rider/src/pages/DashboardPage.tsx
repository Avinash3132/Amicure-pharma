import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  IndianRupee,
  MapPin,
  Navigation,
  Power,
  ShieldAlert,
} from "lucide-react";
import { apiRequest, ApiError } from "../lib/api";
import { useAuthStore, type RiderProfile } from "../store/auth.store";

interface DeliveryOffer {
  offerId: string;
  deliveryId: string;
  storeName: string;
  pickupZone: string;
  dropZone: string;
  isExpress: boolean;
  codAmountPaise: number;
  expiresAt: string;
}

export const DashboardPage: React.FC = () => {
  const { rider, setRider } = useAuthStore();
  const [geoStatus, setGeoStatus] = useState<"idle" | "granted" | "denied" | "error">("idle");
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const [dutyLoading, setDutyLoading] = useState(false);
  const [dutyError, setDutyError] = useState<string | null>(null);
  const [offer, setOffer] = useState<DeliveryOffer | null>(null);

  useEffect(() => {
    if (!online || rider?.status !== "approved") {
      setOffer(null);
      return;
    }
    let active = true;
    const poll = () => {
      apiRequest<DeliveryOffer | null>("/offers/current")
        .then((res) => {
          if (active) setOffer(res);
        })
        .catch(() => undefined);
    };
    poll();
    const id = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [online, rider?.status]);

  const toggleDuty = async () => {
    setDutyError(null);
    setDutyLoading(true);
    try {
      const res = await apiRequest<{ online: boolean }>("/availability", {
        method: "PATCH",
        body: JSON.stringify({ online: !online }),
      });
      setOnline(res.online);
    } catch (err) {
      setDutyError(err instanceof ApiError ? err.message : "Failed to update availability.");
    } finally {
      setDutyLoading(false);
    }
  };

  const handleOfferAction = async (action: "accept" | "reject") => {
    if (!offer) return;
    setDutyError(null);
    try {
      await apiRequest(`/offers/${offer.offerId}/${action}`, { method: "POST" });
      setOffer(null);
    } catch (err) {
      setDutyError(err instanceof ApiError ? err.message : `Failed to ${action} offer.`);
    }
  };

  const requestLocationPermission = () => {
    setGeoMessage(null);
    if (!("geolocation" in navigator)) {
      setGeoStatus("error");
      setGeoMessage("Geolocation is not supported on this device/browser.");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async () => {
        setGeoStatus("granted");
        setGeoMessage("Location permission granted.");
        try {
          const updated = await apiRequest<RiderProfile>("/consent/location", {
            method: "PATCH",
            body: JSON.stringify({ consentLocation: true }),
          });
          setRider(updated);
        } catch {
          // Non-blocking in UI; consent state remains synced on next fetch
        }
      },
      (err) => {
        setGeoStatus("denied");
        setGeoMessage(
          err.code === err.PERMISSION_DENIED
            ? "Location permission was denied. Enable location access in browser settings to go online."
            : "Unable to read current GPS position."
        );
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {rider?.status === "pending" && (
        <div className="card p-4 border-warning/30 bg-warning/10 flex items-start gap-3">
          <Clock className="h-5 w-5 text-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-foreground">Application Pending Approval</h2>
            <p className="text-xs text-muted-foreground">
              Your account is under Admin review. Delivery offers and dispatch are disabled until
              approved.
            </p>
            {!rider.applicationSubmittedAt && (
              <Link to="/onboarding" className="inline-block text-xs font-semibold text-primary hover:underline pt-1">
                Complete onboarding application →
              </Link>
            )}
          </div>
        </div>
      )}

      {rider?.status === "suspended" && (
        <div className="card p-4 border-danger/30 bg-danger/10 flex items-start gap-3">
          <ShieldAlert className="h-5 w-5 text-danger shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-danger">Account Suspended</h2>
            <p className="text-xs text-muted-foreground">
              {rider.suspensionReason ||
                "Your Delivery Partner account is suspended. Contact operations support."}
            </p>
          </div>
        </div>
      )}

      {rider?.status === "approved" && (
        <div className="card p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span
              className={`w-10 h-10 rounded-full inline-flex items-center justify-center ${
                online ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
              }`}
            >
              <Power className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <div className="text-sm font-semibold">
                {online ? "Online for Dispatch" : "Offline"}
              </div>
              <div className="text-xs text-muted-foreground">
                {online ? "Receiving nearby delivery offers" : "Toggle on to start receiving offers"}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={online}
            aria-label="Toggle online availability"
            disabled={dutyLoading || !rider.consentLocation}
            onClick={toggleDuty}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 disabled:opacity-50 ${
              online ? "bg-primary border-primary" : "bg-muted border-border"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-surface shadow transition duration-150 ${
                online ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      )}

      {dutyError && (
        <div role="alert" className="card p-3 border-danger/30 bg-danger/10 text-xs text-danger">
          {dutyError}
        </div>
      )}

      {offer && (
        <div className="card p-5 border-primary/40 space-y-4 animate-slide-up">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold text-primary">New Delivery Offer</span>
            {offer.isExpress && <span className="badge-rx">Express 2-Hr</span>}
          </div>
          <div className="space-y-1 text-sm">
            <div className="font-semibold">{offer.storeName}</div>
            <div className="text-xs text-muted-foreground">
              Pickup {offer.pickupZone} → Drop {offer.dropZone}
            </div>
            <div className="text-xs font-mono tabular-nums pt-1">
              {offer.codAmountPaise > 0
                ? `COD Due: ₹${(offer.codAmountPaise / 100).toFixed(2)}`
                : "Prepaid Order"}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleOfferAction("reject")}
              className="btn-outline min-h-[48px]"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={() => handleOfferAction("accept")}
              className="btn-primary min-h-[48px]"
            >
              Accept Offer
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="card p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Completed
            </span>
            <span className="w-8 h-8 rounded-lg bg-primary/10 text-primary inline-flex items-center justify-center">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="text-2xl font-bold font-heading tabular-nums">0</div>
          <div className="text-xs text-muted-foreground">Today&apos;s drops</div>
        </div>

        <div className="card p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              COD Cash
            </span>
            <span className="w-8 h-8 rounded-lg bg-secondary/10 text-primary inline-flex items-center justify-center">
              <IndianRupee className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="text-2xl font-bold font-heading tabular-nums">₹0.00</div>
          <div className="text-xs text-muted-foreground">Cash in hand</div>
        </div>
      </div>

      <div className="card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="h-5 w-5 text-primary" aria-hidden="true" />
            <h2 className="text-base font-semibold">Location &amp; Dispatch Consent</h2>
          </div>
          <span className={rider?.consentLocation ? "badge-success" : "badge-rx"}>
            {rider?.consentLocation ? "Consented" : "Required"}
          </span>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Amicure Pharma collects your GPS location only while you are online for dispatch or
          completing an active delivery. Location is never collected offline.
        </p>
        {geoMessage && (
          <div
            className={`rounded-button px-3 py-2 text-xs font-medium flex items-center gap-2 ${
              geoStatus === "granted"
                ? "bg-primary/10 text-primary"
                : "bg-danger/10 text-danger"
            }`}
          >
            {geoStatus !== "granted" && <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />}
            <span>{geoMessage}</span>
          </div>
        )}
        <button type="button" onClick={requestLocationPermission} className="btn-secondary w-full">
          <Navigation className="h-4 w-4" aria-hidden="true" />
          {rider?.consentLocation ? "Verify Location Permission" : "Enable Location Permission"}
        </button>
      </div>
    </div>
  );
};
