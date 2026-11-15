/**
 * AdminPharmaciesPage — V1-301, V1-302
 *
 * Admin pharmacy management:
 * - View all pharmacies filtered by status (All, Pending, Approved, Suspended)
 * - Onboard new pharmacy partner
 * - Verify / approve pending pharmacies (checks licence, coords, pin)
 * - Suspend pharmacy with mandatory reason
 * - Add pharmacy staff account linked to pharmacyId
 */

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CheckCircle2,
  AlertOctagon,
  Clock,
  Plus,
  RefreshCw,
  MapPin,
  FileText,
  UserPlus,
  ShieldCheck,
  X,
  Search,
} from "lucide-react";
import {
  getPharmacies,
  onboardPharmacy,
  verifyPharmacy,
  suspendPharmacy,
  createPharmacyStaff,
  type Pharmacy,
  type PharmacyOnboardPayload,
} from "@/api/pharmacies";

function getErrorMessage(err: unknown, defaultMsg: string): string {
  if (err && typeof err === "object") {
    const errorObj = err as {
      response?: { data?: { error?: { message?: string } } };
      message?: string;
    };
    return errorObj.response?.data?.error?.message ?? errorObj.message ?? defaultMsg;
  }
  return defaultMsg;
}

export function AdminPharmaciesPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState("");

  // Modals state
  const [isOnboardOpen, setIsOnboardOpen] = useState(false);
  const [suspendingPharmacy, setSuspendingPharmacy] = useState<Pharmacy | null>(null);
  const [suspensionReason, setSuspensionReason] = useState("");
  const [staffModalPharmacy, setStaffModalPharmacy] = useState<Pharmacy | null>(null);
  const [staffPhone, setStaffPhone] = useState("");
  const [staffName, setStaffName] = useState("");

  // Toast state
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Form state for Onboarding
  const [onboardForm, setOnboardForm] = useState<PharmacyOnboardPayload>({
    name: "",
    licenceNo: "",
    location: {
      type: "Point",
      coordinates: [81.8463, 25.4358],
    },
    pinCode: "211001",
    slotConfig: {
      standardSlotMinutes: 120,
      maxConcurrentOrders: 50,
    },
    documents: [],
  });

  // ── Queries ───────────────────────────────────────────────────────────────
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin-pharmacies", statusFilter],
    queryFn: () => getPharmacies({ status: statusFilter || undefined, limit: 50 }),
  });

  const pharmacies = data?.data || [];
  const filtered = pharmacies.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      p.licenceNo.toLowerCase().includes(search.toLowerCase()) ||
      p.pinCode.includes(search)
  );

  // ── Mutations ─────────────────────────────────────────────────────────────
  const onboardMutation = useMutation({
    mutationFn: (payload: PharmacyOnboardPayload) => onboardPharmacy(payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-pharmacies"] });
      setIsOnboardOpen(false);
      setModalError(null);
      setOnboardForm({
        name: "",
        licenceNo: "",
        location: { type: "Point", coordinates: [81.8463, 25.4358] },
        pinCode: "211001",
        slotConfig: { standardSlotMinutes: 120, maxConcurrentOrders: 50 },
        documents: [],
      });
      showToast("Pharmacy submitted successfully (PENDING verification)");
    },
    onError: (err: unknown) => {
      setModalError(getErrorMessage(err, "Failed to onboard pharmacy"));
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (id: string) => verifyPharmacy(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-pharmacies"] });
      showToast("Pharmacy approved and marked serviceable");
    },
    onError: (err: unknown) => {
      showToast(`Verification failed: ${getErrorMessage(err, "Verification failed")}`);
    },
  });

  const suspendMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => suspendPharmacy(id, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-pharmacies"] });
      setSuspendingPharmacy(null);
      setSuspensionReason("");
      showToast("Pharmacy suspended");
    },
    onError: (err: unknown) => {
      setModalError(getErrorMessage(err, "Failed to suspend pharmacy"));
    },
  });

  const staffMutation = useMutation({
    mutationFn: ({
      pharmacyId,
      phone,
      name,
    }: {
      pharmacyId: string;
      phone: string;
      name: string;
    }) => createPharmacyStaff(pharmacyId, { phone, name }),
    onSuccess: () => {
      setStaffModalPharmacy(null);
      setStaffPhone("");
      setStaffName("");
      showToast("Pharmacy staff account created successfully");
    },
    onError: (err: unknown) => {
      setModalError(getErrorMessage(err, "Failed to create staff account"));
    },
  });

  return (
    <div className="space-y-6 pb-12">
      {/* Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 bg-primary text-primary-foreground rounded-card shadow-lg text-sm font-medium animate-fade-in"
        >
          <CheckCircle2 size={18} />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">Pharmacy Management</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Review onboarding requests, verify licences, manage suspensions, and assign staff
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => refetch()}
            className="btn-outline flex items-center gap-1.5 text-xs py-2 px-3"
          >
            <RefreshCw size={14} className={isLoading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            onClick={() => {
              setIsOnboardOpen(true);
              setModalError(null);
            }}
            className="btn-primary flex items-center gap-1.5 text-xs py-2 px-3"
          >
            <Plus size={15} />
            Onboard Pharmacy
          </button>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-card border border-border bg-surface">
        <div className="relative flex-1 max-w-sm">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by pharmacy name, licence, or PIN…"
            className="w-full pl-9 pr-3 py-2 text-sm bg-background border border-border rounded-input text-foreground"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: "", label: "All" },
            { id: "PENDING", label: "Pending Verification" },
            { id: "APPROVED", label: "Approved" },
            { id: "SUSPENDED", label: "Suspended" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === tab.id
                  ? "bg-primary text-primary-foreground"
                  : "bg-surface text-muted-foreground hover:bg-muted/40 hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Pharmacies Grid / List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {isLoading && (
          <div className="col-span-2 py-12 text-center text-muted-foreground">
            <RefreshCw size={24} className="animate-spin text-primary mx-auto mb-2" />
            <p className="text-xs">Loading pharmacies…</p>
          </div>
        )}

        {isError && (
          <div className="col-span-2 py-12 text-center text-danger">
            <p className="font-semibold text-sm">Failed to load pharmacies</p>
          </div>
        )}

        {!isLoading && filtered.length === 0 && (
          <div className="col-span-2 py-12 text-center text-muted-foreground bg-surface rounded-card border border-border">
            <Building2 size={36} className="mx-auto mb-2 opacity-40" />
            <p className="font-semibold text-foreground text-sm">No pharmacies found</p>
            <p className="text-xs text-muted-foreground mt-1">
              Click &quot;Onboard Pharmacy&quot; to register a partner.
            </p>
          </div>
        )}

        {!isLoading &&
          filtered.map((ph) => (
            <div
              key={ph._id}
              className="p-5 rounded-card border border-border bg-surface shadow-sm space-y-4 hover:border-border/80 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0 mt-0.5">
                    <Building2 size={20} />
                  </div>
                  <div>
                    <h3 className="font-heading font-bold text-foreground text-base leading-tight">
                      {ph.name}
                    </h3>
                    <div className="text-xs text-muted-foreground flex items-center gap-2 mt-1">
                      <span className="flex items-center gap-1 font-mono">
                        <FileText size={12} /> {ph.licenceNo}
                      </span>
                      <span>•</span>
                      <span className="flex items-center gap-1">
                        <MapPin size={12} /> PIN: {ph.pinCode}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Status Badge */}
                <div>
                  {ph.status === "APPROVED" && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-secondary/15 text-secondary">
                      <CheckCircle2 size={13} /> Approved
                    </span>
                  )}
                  {ph.status === "PENDING" && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      <Clock size={13} /> Pending
                    </span>
                  )}
                  {ph.status === "SUSPENDED" && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-danger/15 text-danger">
                      <AlertOctagon size={13} /> Suspended
                    </span>
                  )}
                </div>
              </div>

              {/* Geo location & slot config info */}
              <div className="p-3 rounded-lg bg-background border border-border/60 text-xs space-y-1.5">
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Coordinates:</span>
                  <span className="font-mono text-foreground">
                    {ph.location.coordinates[1].toFixed(4)}°N,{" "}
                    {ph.location.coordinates[0].toFixed(4)}°E
                  </span>
                </div>
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>Slot Config:</span>
                  <span className="text-foreground">
                    {ph.slotConfig?.standardSlotMinutes || 120} min standard • Max{" "}
                    {ph.slotConfig?.maxConcurrentOrders || 50} orders
                  </span>
                </div>
                {ph.suspensionReason && (
                  <div className="pt-1.5 border-t border-border/40 text-danger">
                    <span className="font-semibold">Reason:</span> {ph.suspensionReason}
                  </div>
                )}
              </div>

              {/* Actions Footer */}
              <div className="flex items-center justify-between pt-1 border-t border-border/40">
                <button
                  onClick={() => {
                    setStaffModalPharmacy(ph);
                    setModalError(null);
                  }}
                  className="text-xs text-primary hover:underline font-medium flex items-center gap-1"
                >
                  <UserPlus size={14} /> Add Staff
                </button>

                <div className="flex items-center gap-2">
                  {ph.status === "PENDING" && (
                    <button
                      onClick={() => verifyMutation.mutate(ph._id)}
                      disabled={verifyMutation.isPending}
                      className="btn-primary text-xs py-1.5 px-3 flex items-center gap-1"
                    >
                      <ShieldCheck size={14} /> Verify & Approve
                    </button>
                  )}

                  {ph.status === "APPROVED" && (
                    <button
                      onClick={() => {
                        setSuspendingPharmacy(ph);
                        setSuspensionReason("");
                        setModalError(null);
                      }}
                      className="btn-outline text-xs py-1.5 px-3 text-danger border-danger/30 hover:bg-danger/10 flex items-center gap-1"
                    >
                      <AlertOctagon size={14} /> Suspend
                    </button>
                  )}

                  {ph.status === "SUSPENDED" && (
                    <button
                      onClick={() => verifyMutation.mutate(ph._id)}
                      className="btn-outline text-xs py-1.5 px-3 flex items-center gap-1 text-secondary border-secondary/30 hover:bg-secondary/10"
                    >
                      <CheckCircle2 size={14} /> Re-instate
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
      </div>

      {/* ── Onboard Pharmacy Modal ───────────────────────────────────────── */}
      {isOnboardOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg bg-surface border border-border rounded-card p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="font-heading text-lg font-bold text-foreground">
                Onboard Pharmacy Partner
              </h2>
              <button onClick={() => setIsOnboardOpen(false)} className="text-muted-foreground p-1">
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                onboardMutation.mutate(onboardForm);
              }}
              className="mt-4 space-y-3.5 text-sm"
            >
              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Pharmacy Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Apollo Pharmacy Fort"
                  value={onboardForm.name}
                  onChange={(e) => setOnboardForm({ ...onboardForm, name: e.target.value })}
                  className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Drug Licence Number
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. MH-MZ1-123456"
                  value={onboardForm.licenceNo}
                  onChange={(e) => setOnboardForm({ ...onboardForm, licenceNo: e.target.value })}
                  className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Pin Code (Zone 211001)
                  </label>
                  <input
                    type="text"
                    required
                    pattern="[0-9]{6}"
                    value={onboardForm.pinCode}
                    onChange={(e) => setOnboardForm({ ...onboardForm, pinCode: e.target.value })}
                    className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Standard Slot (min)
                  </label>
                  <input
                    type="number"
                    min={30}
                    value={onboardForm.slotConfig?.standardSlotMinutes || 120}
                    onChange={(e) =>
                      setOnboardForm({
                        ...onboardForm,
                        slotConfig: {
                          standardSlotMinutes: parseInt(e.target.value, 10),
                          maxConcurrentOrders: onboardForm.slotConfig?.maxConcurrentOrders || 50,
                        },
                      })
                    }
                    className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Longitude (°E)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={onboardForm.location.coordinates[0]}
                    onChange={(e) =>
                      setOnboardForm({
                        ...onboardForm,
                        location: {
                          type: "Point",
                          coordinates: [
                            parseFloat(e.target.value),
                            onboardForm.location.coordinates[1],
                          ],
                        },
                      })
                    }
                    className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-foreground mb-1">
                    Latitude (°N)
                  </label>
                  <input
                    type="number"
                    step="0.0001"
                    required
                    value={onboardForm.location.coordinates[1]}
                    onChange={(e) =>
                      setOnboardForm({
                        ...onboardForm,
                        location: {
                          type: "Point",
                          coordinates: [
                            onboardForm.location.coordinates[0],
                            parseFloat(e.target.value),
                          ],
                        },
                      })
                    }
                    className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm font-mono"
                  />
                </div>
              </div>

              {modalError && (
                <div className="p-3 bg-danger/10 border border-danger/20 rounded-card text-xs text-danger">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-border">
                <button
                  type="button"
                  onClick={() => setIsOnboardOpen(false)}
                  className="btn-outline text-xs py-2 px-4"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={onboardMutation.isPending}
                  className="btn-primary text-xs py-2 px-4"
                >
                  {onboardMutation.isPending ? "Submitting…" : "Submit Partner"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Suspend Modal ───────────────────────────────────────────────── */}
      {suspendingPharmacy && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-card p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="font-heading text-lg font-bold text-foreground flex items-center gap-2">
                <AlertOctagon size={18} className="text-danger" /> Suspend Pharmacy
              </h2>
              <button
                onClick={() => setSuspendingPharmacy(null)}
                className="text-muted-foreground p-1"
              >
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!suspensionReason.trim()) {
                  setModalError("Suspension reason is mandatory");
                  return;
                }
                suspendMutation.mutate({ id: suspendingPharmacy._id, reason: suspensionReason });
              }}
              className="mt-4 space-y-4"
            >
              <p className="text-xs text-muted-foreground">
                You are about to suspend{" "}
                <span className="font-bold text-foreground">{suspendingPharmacy.name}</span>.
                Suspended pharmacies are immediately removed from customer search and cannot accept
                orders.
              </p>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Reason for Suspension (Required)
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="e.g. Failure to comply with Schedule M storage conditions during regulatory audit…"
                  value={suspensionReason}
                  onChange={(e) => setSuspensionReason(e.target.value)}
                  className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm focus:outline-none focus:ring-2 focus:ring-danger/30"
                />
              </div>

              {modalError && (
                <div className="p-3 bg-danger/10 border border-danger/20 rounded-card text-xs text-danger">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setSuspendingPharmacy(null)}
                  className="btn-outline text-xs py-2 px-4"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={suspendMutation.isPending || !suspensionReason.trim()}
                  className="btn-primary bg-danger hover:bg-danger/90 text-xs py-2 px-4 disabled:opacity-50"
                >
                  {suspendMutation.isPending ? "Suspending…" : "Confirm Suspension"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Add Staff Modal ─────────────────────────────────────────────── */}
      {staffModalPharmacy && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-card p-6 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-border">
              <h2 className="font-heading text-lg font-bold text-foreground flex items-center gap-2">
                <UserPlus size={18} className="text-primary" /> Add Pharmacy Staff
              </h2>
              <button
                onClick={() => setStaffModalPharmacy(null)}
                className="text-muted-foreground p-1"
              >
                <X size={18} />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                staffMutation.mutate({
                  pharmacyId: staffModalPharmacy._id,
                  phone: staffPhone,
                  name: staffName,
                });
              }}
              className="mt-4 space-y-3.5 text-sm"
            >
              <div className="p-2.5 bg-muted/20 border border-border rounded-lg text-xs">
                <span className="text-muted-foreground">Assigning staff to:</span>
                <p className="font-bold text-foreground">{staffModalPharmacy.name}</p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Staff Member Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Suresh Kumar"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-foreground mb-1">
                  Mobile Number (Indian)
                </label>
                <input
                  type="tel"
                  required
                  pattern="^\+?[6-9]\d{9,14}$"
                  placeholder="+919876543210"
                  value={staffPhone}
                  onChange={(e) => setStaffPhone(e.target.value)}
                  className="w-full px-3 py-2 bg-background border border-border rounded-input text-foreground text-sm font-mono"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Staff will log in using this phone number via OTP
                </p>
              </div>

              {modalError && (
                <div className="p-3 bg-danger/10 border border-danger/20 rounded-card text-xs text-danger">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={() => setStaffModalPharmacy(null)}
                  className="btn-outline text-xs py-2 px-4"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={staffMutation.isPending}
                  className="btn-primary text-xs py-2 px-4"
                >
                  {staffMutation.isPending ? "Creating…" : "Create Staff Account"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
