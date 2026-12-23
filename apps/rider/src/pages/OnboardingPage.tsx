import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, FileText, Loader2, Upload } from "lucide-react";
import { apiRequest, ApiError } from "../lib/api";
import { useAuthStore, type RiderProfile, type RiderVehicleType } from "../store/auth.store";

interface DocDraft {
  docType: "driving_license" | "vehicle_rc" | "id_proof";
  fileName: string;
  mimeType: "image/jpeg" | "image/png" | "application/pdf";
  sizeBytes: number;
}

export const OnboardingPage: React.FC = () => {
  const navigate = useNavigate();
  const { rider, setRider } = useAuthStore();

  const [fullName, setFullName] = useState(rider?.fullName ?? "");
  const [vehicleType, setVehicleType] = useState<RiderVehicleType>(
    rider?.vehicleType ?? "TWO_WHEELER"
  );
  const [vehicleNumber, setVehicleNumber] = useState(rider?.vehicleNumber ?? "");
  const [zone, setZone] = useState(rider?.zone ?? "211001");
  const [documents, setDocuments] = useState<DocDraft[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const handleFilePick = (
    docType: DocDraft["docType"],
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedTypes = ["image/jpeg", "image/png", "application/pdf"];
    if (!allowedTypes.includes(file.type)) {
      setError("Only JPEG, PNG, or PDF documents are accepted.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Document size must be 5 MB or less.");
      return;
    }

    setError(null);
    setDocuments((prev) => [
      ...prev.filter((d) => d.docType !== docType),
      {
        docType,
        fileName: file.name,
        mimeType: file.type as DocDraft["mimeType"],
        sizeBytes: file.size,
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (documents.length === 0) {
      setError("Please attach at least one KYC document.");
      return;
    }
    setLoading(true);
    try {
      const updated = await apiRequest<RiderProfile>("/application", {
        method: "POST",
        body: JSON.stringify({
          fullName,
          vehicleType,
          vehicleNumber,
          zone,
          documents,
        }),
      });
      setRider(updated);
      setSuccess(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to submit application.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="card p-5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-bold text-foreground">Delivery Partner Onboarding</h1>
          <span
            className={
              rider?.status === "approved"
                ? "badge-success"
                : rider?.status === "suspended"
                  ? "badge-danger"
                  : "badge-rx"
            }
          >
            {rider?.status ?? "pending"}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Submit your vehicle and KYC details for Admin verification. Pending and suspended accounts
          cannot receive delivery offers.
        </p>
      </div>

      {success && (
        <div className="card p-4 border-primary/30 bg-primary/5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-primary font-medium">
            <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>Application submitted for review.</span>
          </div>
          <button type="button" onClick={() => navigate("/")} className="btn-secondary text-xs px-3 py-2">
            Go to Dashboard
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-button bg-danger/10 border border-danger/20 px-4 py-3 text-xs font-medium text-danger"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="card p-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="full-name" className="block text-sm font-medium text-foreground">
            Full name
          </label>
          <input
            id="full-name"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="As on government ID"
            className="input-base"
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="vehicle-type" className="block text-sm font-medium text-foreground">
              Vehicle type
            </label>
            <select
              id="vehicle-type"
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value as RiderVehicleType)}
              className="input-base"
            >
              <option value="TWO_WHEELER">Two-Wheeler</option>
              <option value="BICYCLE">Bicycle</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="vehicle-number" className="block text-sm font-medium text-foreground">
              Vehicle registration
            </label>
            <input
              id="vehicle-number"
              type="text"
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
              placeholder="UP70AB1234"
              className="input-base font-mono"
              required
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="zone-pin" className="block text-sm font-medium text-foreground">
            Operating zone PIN
          </label>
          <input
            id="zone-pin"
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={zone}
            onChange={(e) => setZone(e.target.value.replace(/\D/g, ""))}
            className="input-base font-mono"
            required
          />
        </div>

        <div className="space-y-3 pt-2 border-t border-border">
          <p className="text-sm font-medium text-foreground">KYC Documents (JPEG, PNG, or PDF, max 5 MB)</p>
          {(
            [
              { key: "driving_license", label: "Driving License" },
              { key: "vehicle_rc", label: "Vehicle RC" },
              { key: "id_proof", label: "Government ID Proof" },
            ] as const
          ).map(({ key, label }) => {
            const attached = documents.find((d) => d.docType === key);
            return (
              <label
                key={key}
                className="flex items-center justify-between gap-3 rounded-input border border-border bg-surface-raised px-4 py-3 cursor-pointer hover:bg-muted/50 transition"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">{label}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {attached ? attached.fileName : "Tap to select file"}
                    </div>
                  </div>
                </div>
                <Upload className="h-4 w-4 text-muted-foreground shrink-0" aria-hidden="true" />
                <input
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  className="sr-only"
                  onChange={(e) => handleFilePick(key, e)}
                />
              </label>
            );
          })}
        </div>

        <button type="submit" disabled={loading || rider?.status === "suspended"} className="btn-primary w-full">
          {loading ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Submitting...
            </>
          ) : (
            "Submit Application"
          )}
        </button>
      </form>
    </div>
  );
};
