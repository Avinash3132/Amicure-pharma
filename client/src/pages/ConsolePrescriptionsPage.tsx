/**
 * ConsolePrescriptionsPage — V1-503, V1-504
 *
 * Pharmacist review queue and clinical review workspace:
 * - Real-time queue polling every 15 seconds
 * - Age badges (oldest-first queue)
 * - Review concurrency locking to prevent double-review
 * - Zoomable scan viewer via signed URL
 * - Requested medicines verification checklist
 * - Drug-Drug Interaction (DDI) alert flags
 * - Compliant approval & rejection workflows with canonical reason codes
 */

import { useState, useEffect, type ReactElement } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  FileCheck,
  Clock,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Eye,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ExternalLink,
  Search,
  Lock,
  AlertCircle,
  X,
  Check,
} from "lucide-react";
import {
  getPrescriptionQueue,
  getPrescriptionReview,
  approvePrescription,
  rejectPrescription,
  REJECTION_REASONS,
} from "../api/prescriptions";

export function ConsolePrescriptionsPage(): ReactElement {
  const queryClient = useQueryClient();
  const [filterTab, setFilterTab] = useState<"all" | "queued" | "reviewing">(
    "all",
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [activeReviewId, setActiveReviewId] = useState<string | null>(null);

  // Rejection Form State
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReasonCode, setRejectReasonCode] = useState<string>("illegible");
  const [rejectNote, setRejectNote] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  // Zoom State for Preview
  const [zoomLevel, setZoomLevel] = useState(1);

  // 1. Queue Query with 15-second polling (V1-503)
  const {
    data: queue = [],
    isLoading: isQueueLoading,
    isRefetching: isQueueRefetching,
    refetch: refetchQueue,
  } = useQuery({
    queryKey: ["prescriptionQueue"],
    queryFn: () => getPrescriptionQueue(50),
    refetchInterval: 15000, // Poll every 15 seconds
  });

  // 2. Active Review Data Query
  const {
    data: reviewData,
    isLoading: isReviewLoading,
    error: reviewError,
  } = useQuery({
    queryKey: ["prescriptionReview", activeReviewId],
    queryFn: () =>
      activeReviewId ? getPrescriptionReview(activeReviewId) : null,
    enabled: Boolean(activeReviewId),
  });

  // Checklist of confirmed items in modal
  const [confirmedItemIds, setConfirmedItemIds] = useState<
    Record<string, boolean>
  >({});

  useEffect(() => {
    if (reviewData?.order?.items) {
      const initial: Record<string, boolean> = {};
      reviewData.order.items.forEach((it) => {
        initial[it.medicineId] = true;
      });
      setConfirmedItemIds(initial);
      setZoomLevel(1);
      setActionError(null);
    }
  }, [reviewData]);

  // 3. Approve Mutation
  const approveMutation = useMutation({
    mutationFn: async ({ id, items }: { id: string; items?: string[] }) => {
      return approvePrescription(id, items);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["prescriptionQueue"] });
      setActiveReviewId(null);
      setActionError(null);
    },
    onError: (err: unknown) => {
      const msg =
        err instanceof Error ? err.message : "Failed to approve prescription";
      setActionError(msg);
    },
  });

  // 4. Reject Mutation
  const rejectMutation = useMutation({
    mutationFn: async ({
      id,
      code,
      note,
    }: {
      id: string;
      code: string;
      note: string;
    }) => {
      return rejectPrescription(id, code, note);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["prescriptionQueue"] });
      setShowRejectModal(false);
      setActiveReviewId(null);
      setRejectNote("");
      setActionError(null);
    },
    onError: (err: unknown) => {
      const msg =
        err instanceof Error ? err.message : "Failed to reject prescription";
      setActionError(msg);
    },
  });

  // Filtered Queue
  const filteredQueue = queue.filter((item) => {
    if (filterTab === "queued" && item.status !== "QUEUED") return false;
    if (filterTab === "reviewing" && item.status !== "REVIEWING") return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = item.customerName?.toLowerCase().includes(q);
      const matchPhone = item.customerPhone?.includes(q);
      const matchOrder = item.orderId?.toLowerCase().includes(q);
      const matchId = item._id.toLowerCase().includes(q);
      return matchName || matchPhone || matchOrder || matchId;
    }

    return true;
  });

  const queuedCount = queue.filter((i) => i.status === "QUEUED").length;
  const reviewingCount = queue.filter((i) => i.status === "REVIEWING").length;

  const getAgeBadge = (minutes: number) => {
    if (minutes < 15) {
      return {
        text: `${minutes}m ago`,
        color:
          "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
      };
    }
    if (minutes < 45) {
      return {
        text: `${minutes}m ago`,
        color:
          "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
      };
    }
    return {
      text: `${minutes}m ago (Urgent)`,
      color:
        "bg-destructive/10 text-destructive border-destructive/20 font-semibold",
    };
  };

  const handleOpenReview = (id: string) => {
    setActiveReviewId(id);
    setActionError(null);
  };

  const handleApprove = () => {
    if (!activeReviewId) return;
    const confirmedList = Object.entries(confirmedItemIds).flatMap(
      ([id, confirmed]) => (confirmed ? [id] : []),
    );

    approveMutation.mutate({ id: activeReviewId, items: confirmedList });
  };

  const handleConfirmReject = () => {
    if (!activeReviewId) return;
    if (rejectNote.trim().length < 10) {
      setActionError(
        "Please provide a clinical rejection note with at least 10 characters.",
      );
      return;
    }

    rejectMutation.mutate({
      id: activeReviewId,
      code: rejectReasonCode,
      note: rejectNote.trim(),
    });
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2.5">
            <FileCheck className="h-7 w-7 text-primary" />
            Pharmacist Prescription Review Queue
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Review uploaded prescriptions, verify requested dosages, inspect
            drug interactions, and authorize dispensing.
          </p>
        </div>

        {/* Polling status & manual refresh */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/40 px-3 py-1.5 rounded-full border border-border">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Live Sync (15s)</span>
          </div>
          <button
            type="button"
            onClick={() => refetchQueue()}
            disabled={isQueueRefetching}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-muted text-foreground transition disabled:opacity-50"
            title="Refresh queue"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isQueueRefetching ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Metrics Banner */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Awaiting Review
            </span>
            <Clock className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {queuedCount}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Oldest queued orders prioritized
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              In Active Review
            </span>
            <Lock className="h-4 w-4 text-primary" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            {reviewingCount}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Locked to preventing double-work
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">
              Queue Compliance
            </span>
            <ShieldAlert className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-2 text-2xl font-bold text-foreground">
            Rule 65 / D&C Act
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            100% audited view & review actions
          </p>
        </div>
      </div>

      {/* Filter and Search controls */}
      <div className="flex flex-col sm:flex-row gap-3 items-center justify-between bg-card p-3 rounded-xl border border-border">
        {/* Tabs */}
        <div className="flex items-center gap-1.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setFilterTab("all")}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
              filterTab === "all"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            All Active ({queue.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab("queued")}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
              filterTab === "queued"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            Queued ({queuedCount})
          </button>
          <button
            type="button"
            onClick={() => setFilterTab("reviewing")}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition ${
              filterTab === "reviewing"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            In Review ({reviewingCount})
          </button>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search patient, phone, order ID..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-border bg-background focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      {/* Queue Table */}
      <div className="rounded-xl border border-border bg-card shadow-sm overflow-hidden">
        {isQueueLoading ? (
          <div className="py-16 text-center text-sm text-muted-foreground flex flex-col items-center gap-3">
            <RefreshCw className="h-6 w-6 animate-spin text-primary" />
            Loading pharmacist prescription queue...
          </div>
        ) : filteredQueue.length === 0 ? (
          <div className="py-16 text-center text-muted-foreground space-y-2">
            <CheckCircle2 className="h-10 w-10 text-muted-foreground/60 mx-auto" />
            <h3 className="font-semibold text-foreground">Queue is Clear</h3>
            <p className="text-xs max-w-sm mx-auto">
              There are no pending prescriptions awaiting pharmacist review in
              this scope.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 border-b border-border text-muted-foreground font-semibold">
                <tr>
                  <th className="px-4 py-3">Age / Waiting</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Order Details</th>
                  <th className="px-4 py-3">Review Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredQueue.map((item) => {
                  const badge = getAgeBadge(item.ageMinutes);
                  const isReviewing = item.status === "REVIEWING";

                  return (
                    <tr key={item._id} className="hover:bg-muted/20 transition">
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] ${badge.color}`}
                        >
                          <Clock className="h-3 w-3" />
                          {badge.text}
                        </span>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="font-medium text-foreground">
                          {item.customerName || "Anonymous"}
                        </div>
                        {item.customerPhone && (
                          <div className="text-[11px] text-muted-foreground">
                            {item.customerPhone}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {item.orderId ? (
                          <>
                            <div className="font-mono text-[11px] text-foreground">
                              Order #{item.orderId.slice(-6).toUpperCase()}
                            </div>
                            {item.orderTotal !== undefined && (
                              <div className="text-[11px] text-muted-foreground">
                                ₹{item.orderTotal}
                              </div>
                            )}
                          </>
                        ) : (
                          <span className="text-muted-foreground">
                            Pre-order upload
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5">
                        {isReviewing ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-primary/10 border border-primary/20 text-primary text-[11px] font-medium">
                            <Lock className="h-3 w-3" />
                            Under Review
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-[11px] font-medium">
                            <Clock className="h-3 w-3" />
                            Queued
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleOpenReview(item._id)}
                          className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-medium transition inline-flex items-center gap-1.5 shadow-sm"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Review Prescription
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ──────────────────────────────────────────────────────────────────────────
          V1-504: Comprehensive Pharmacist Review Modal Workspace
         ────────────────────────────────────────────────────────────────────────── */}
      {activeReviewId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="relative w-full max-w-6xl max-h-[95vh] bg-background rounded-2xl shadow-2xl border border-border flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-border px-6 py-4 bg-muted/20">
              <div className="flex items-center gap-3">
                <FileCheck className="h-6 w-6 text-primary" />
                <div>
                  <h2 className="text-lg font-bold text-foreground">
                    Prescription Clinical Review
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Prescription ID:{" "}
                    <span className="font-mono">{activeReviewId}</span>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setActiveReviewId(null);
                  setActionError(null);
                }}
                className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Content: Split Screen */}
            <div className="flex-1 overflow-y-auto p-6">
              {isReviewLoading ? (
                <div className="py-20 text-center flex flex-col items-center justify-center gap-3">
                  <RefreshCw className="h-8 w-8 animate-spin text-primary" />
                  <span className="text-sm text-muted-foreground">
                    Locking review session and fetching signed scan...
                  </span>
                </div>
              ) : reviewError ? (
                <div className="p-8 text-center text-destructive space-y-2">
                  <AlertCircle className="h-10 w-10 mx-auto" />
                  <h3 className="font-semibold text-lg">
                    Unable to Open Review
                  </h3>
                  <p className="text-xs max-w-md mx-auto">
                    {reviewError instanceof Error
                      ? reviewError.message
                      : "Prescription may be currently locked by another pharmacist."}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveReviewId(null)}
                    className="mt-4 px-4 py-2 text-xs rounded-lg border border-border text-foreground hover:bg-muted"
                  >
                    Close
                  </button>
                </div>
              ) : reviewData ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 h-full">
                  {/* Left Column: Zoomable Image / PDF Document Viewer (7 cols) */}
                  <div className="lg:col-span-7 flex flex-col rounded-xl border border-border bg-muted/30 overflow-hidden min-h-[450px]">
                    {/* Viewer Toolbar */}
                    <div className="flex items-center justify-between border-b border-border bg-card/60 px-4 py-2.5 text-xs">
                      <span className="font-medium text-foreground">
                        Original Prescription Scan
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setZoomLevel((z) => Math.max(0.5, z - 0.25))
                          }
                          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                          title="Zoom Out"
                        >
                          <ZoomOut className="h-4 w-4" />
                        </button>
                        <span className="text-[11px] font-mono text-muted-foreground w-12 text-center">
                          {Math.round(zoomLevel * 100)}%
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setZoomLevel((z) => Math.min(3, z + 0.25))
                          }
                          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                          title="Zoom In"
                        >
                          <ZoomIn className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setZoomLevel(1)}
                          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                          title="Reset Zoom"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <a
                          href={reviewData.signedUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground ml-1"
                          title="Open in new window"
                        >
                          <ExternalLink className="h-4 w-4" />
                        </a>
                      </div>
                    </div>

                    {/* Scan Canvas Container */}
                    <div className="flex-1 overflow-auto p-4 flex items-center justify-center bg-black/5 dark:bg-black/30">
                      {reviewData.signedUrl.endsWith(".pdf") ||
                      reviewData.prescription.fileKey.endsWith(".pdf") ? (
                        <iframe
                          src={reviewData.signedUrl}
                          title="Prescription PDF"
                          className="w-full h-[520px] rounded border border-border"
                        />
                      ) : (
                        <div
                          style={{
                            transform: `scale(${zoomLevel})`,
                            transformOrigin: "center center",
                            transition: "transform 0.15s ease-out",
                          }}
                          className="max-w-full max-h-[550px] flex items-center justify-center cursor-zoom-in"
                          onClick={() =>
                            setZoomLevel((z) => (z >= 2 ? 1 : z + 0.5))
                          }
                        >
                          <img
                            src={reviewData.signedUrl}
                            alt="Prescription Scan"
                            className="max-h-[500px] w-auto object-contain rounded shadow-md border border-border"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Clinical Verification & Actions (5 cols) */}
                  <div className="lg:col-span-5 flex flex-col gap-4">
                    {/* Patient & Pharmacy Overview */}
                    <div className="rounded-xl border border-border bg-card p-4 space-y-2 text-xs">
                      <div className="flex justify-between items-start">
                        <div>
                          <span className="text-[11px] text-muted-foreground">
                            Patient / Customer
                          </span>
                          <div className="font-semibold text-foreground text-sm">
                            {reviewData.order?.customerName ||
                              "Customer Account"}
                          </div>
                          {reviewData.order?.customerPhone && (
                            <div className="text-muted-foreground">
                              {reviewData.order.customerPhone}
                            </div>
                          )}
                        </div>
                        {reviewData.order?.pharmacyId && (
                          <div className="text-right">
                            <span className="text-[11px] text-muted-foreground">
                              Dispensing Pharmacy
                            </span>
                            <div className="font-medium text-foreground">
                              {reviewData.order.pharmacyId.name}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              Licence #{reviewData.order.pharmacyId.licenceNo}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* DDI Alert Flags (V1-504) */}
                    {reviewData.ddiCheck &&
                      reviewData.ddiCheck.pairs.length > 0 && (
                        <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-4 space-y-2 text-xs">
                          <div className="flex items-center gap-2 font-semibold text-destructive">
                            <AlertTriangle className="h-4 w-4 shrink-0" />
                            <span>Drug-Drug Interaction Alert</span>
                          </div>
                          <div className="space-y-1.5 pt-1">
                            {reviewData.ddiCheck.pairs.map((pair, idx) => (
                              <div
                                key={idx}
                                className="rounded bg-background/80 p-2 border border-destructive/20 text-foreground"
                              >
                                <div className="flex items-center justify-between font-medium">
                                  <span>
                                    {pair.medicineAName || pair.medicineA} ↔{" "}
                                    {pair.medicineBName || pair.medicineB}
                                  </span>
                                  <span className="uppercase text-[10px] px-1.5 py-0.5 rounded bg-destructive text-destructive-foreground font-bold">
                                    {pair.severity}
                                  </span>
                                </div>
                                {pair.note && (
                                  <p className="text-[11px] text-muted-foreground mt-1">
                                    {pair.note}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Requested Items Checklist (V1-504) */}
                    <div className="rounded-xl border border-border bg-card p-4 space-y-3 flex-1">
                      <div className="flex items-center justify-between border-b border-border pb-2">
                        <span className="font-semibold text-foreground text-xs">
                          Requested Medicines Checklist
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          Confirm matches on Rx
                        </span>
                      </div>

                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {reviewData.order?.items &&
                        reviewData.order.items.length > 0 ? (
                          reviewData.order.items.map((item) => {
                            const isConfirmed = Boolean(
                              confirmedItemIds[item.medicineId],
                            );

                            return (
                              <div
                                key={item.medicineId}
                                onClick={() =>
                                  setConfirmedItemIds((prev) => ({
                                    ...prev,
                                    [item.medicineId]: !prev[item.medicineId],
                                  }))
                                }
                                className={`flex items-center justify-between p-2.5 rounded-lg border text-xs cursor-pointer transition select-none ${
                                  isConfirmed
                                    ? "border-primary/40 bg-primary/5"
                                    : "border-border bg-muted/20 opacity-75"
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <div
                                    className={`h-4 w-4 rounded flex items-center justify-center border transition ${
                                      isConfirmed
                                        ? "bg-primary border-primary text-primary-foreground"
                                        : "border-muted-foreground bg-background"
                                    }`}
                                  >
                                    {isConfirmed && (
                                      <Check className="h-3 w-3 stroke-[3]" />
                                    )}
                                  </div>
                                  <div>
                                    <div className="font-medium text-foreground">
                                      {item.name}
                                    </div>
                                    <div className="text-[11px] text-muted-foreground">
                                      Qty: {item.quantity} • ₹
                                      {item.pricePerUnit} each
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  {item.rxRequired && (
                                    <span className="px-1.5 py-0.5 rounded bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20 text-[10px] font-semibold">
                                      Rx Required
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <p className="text-xs text-muted-foreground text-center py-4">
                            No linked order items. Reviewing stand-alone
                            prescription scan.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Action Error Notice */}
                    {actionError && (
                      <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-3 text-xs text-destructive flex items-center gap-2">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>{actionError}</span>
                      </div>
                    )}

                    {/* Review Decisions: Approve / Reject Actions */}
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowRejectModal(true)}
                        disabled={
                          approveMutation.isPending || rejectMutation.isPending
                        }
                        className="py-2.5 px-4 rounded-xl border border-destructive/40 text-destructive hover:bg-destructive/10 font-semibold text-xs transition flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4" />
                        Reject Prescription
                      </button>

                      <button
                        type="button"
                        onClick={handleApprove}
                        disabled={
                          approveMutation.isPending || rejectMutation.isPending
                        }
                        className="py-2.5 px-4 rounded-xl bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        {approveMutation.isPending ? (
                          <>
                            <RefreshCw className="h-4 w-4 animate-spin" />
                            Authorizing...
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            Approve & Dispense
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* ──────────────────────────────────────────────────────────────────────────
          Rejection Dialog with Mandatory Reason Code & Clinical Note (V1-504)
         ────────────────────────────────────────────────────────────────────────── */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
          <div className="relative w-full max-w-md bg-background rounded-2xl p-6 shadow-2xl border border-border space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-foreground text-sm flex items-center gap-2 text-destructive">
                <AlertTriangle className="h-4 w-4" />
                Reject Prescription
              </h3>
              <button
                type="button"
                onClick={() => setShowRejectModal(false)}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-muted-foreground">
              Select the compliant rejection reason code and provide a clinical
              explanation that will be delivered to the patient.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Rejection Reason Code *
                </label>
                <select
                  value={rejectReasonCode}
                  onChange={(e) => setRejectReasonCode(e.target.value)}
                  className="w-full text-xs rounded-lg border border-border bg-background px-3 py-2 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  {REJECTION_REASONS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label} ({r.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Clinical Explanation Note * (min 10 characters)
                </label>
                <textarea
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                  placeholder="e.g., Doctor signature or clinic seal is missing from the scanned page. Please re-upload a clear copy."
                  rows={3}
                  className="w-full text-xs rounded-lg border border-border bg-background p-2.5 text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRejectModal(false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-border hover:bg-muted text-foreground"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={
                  rejectMutation.isPending || rejectNote.trim().length < 10
                }
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-destructive text-destructive-foreground hover:bg-destructive/90 transition shadow-sm disabled:opacity-50"
              >
                {rejectMutation.isPending
                  ? "Submitting..."
                  : "Confirm Rejection"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
