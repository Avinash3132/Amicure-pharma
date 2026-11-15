/**
 * Admin Orders & Exceptions Management Page — V1-801 (Phase 9 / Sprint 8)
 *
 * Implements:
 * - Central operations view of platform orders across all partner pharmacies
 * - First-class exception filters:
 *   - Payment mismatch (captured payments without placed order, or amount drift)
 *   - Stuck orders (active orders without progression for > 15 minutes)
 *   - Rejected prescriptions (clinical rejections requiring customer follow-up or re-route)
 * - Detail inspection drawer & administrative remediation actions (manual refund, cancel & release, contact pharmacy)
 */

import { useState, type ReactElement } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Clock,
  FileX2,
  CheckCircle2,
  RefreshCw,
  Search,
  Filter,
  DollarSign,
  Building2,
  XCircle,
  ChevronRight,
  ShieldAlert,
} from "lucide-react";
import {
  getAdminOrders,
  resolveAdminException,
  type AdminOrder,
} from "@/api/admin";

type ExceptionFilter =
  "all" | "payment_mismatch" | "stuck_order" | "rejected_prescription" | "none";

export function AdminOrdersPage(): ReactElement {
  const queryClient = useQueryClient();
  const [exceptionFilter, setExceptionFilter] =
    useState<ExceptionFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<AdminOrder | null>(null);
  const [resolutionAction, setResolutionAction] = useState<
    | "manual_refund"
    | "order_cancellation"
    | "contact_pharmacy"
    | "force_retry_webhook"
    | null
  >(null);
  const [resolutionNotes, setResolutionNotes] = useState("");

  // 1. Fetch Orders with exception filter
  const {
    data: ordersData,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ["adminOrders", exceptionFilter, searchQuery],
    queryFn: () =>
      getAdminOrders({
        exceptionType: exceptionFilter,
        search: searchQuery.trim() || undefined,
        limit: 50,
      }),
    refetchInterval: 15000, // 15-second live polling
  });

  // 2. Exception resolution mutation
  const resolveMutation = useMutation({
    mutationFn: (variables: {
      orderId: string;
      action:
        | "manual_refund"
        | "order_cancellation"
        | "contact_pharmacy"
        | "force_retry_webhook";
      notes: string;
    }) =>
      resolveAdminException(variables.orderId, {
        action: variables.action,
        notes: variables.notes,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["adminOrders"] });
      void queryClient.invalidateQueries({ queryKey: ["adminKPIs"] });
      setSelectedOrder(null);
      setResolutionAction(null);
      setResolutionNotes("");
    },
  });

  const orders = ordersData?.data ?? [];
  const totalExceptions = orders.filter(
    (o) => o.exceptions && o.exceptions.length > 0,
  ).length;

  const handleOpenResolve = (
    order: AdminOrder,
    action:
      | "manual_refund"
      | "order_cancellation"
      | "contact_pharmacy"
      | "force_retry_webhook",
  ) => {
    setSelectedOrder(order);
    setResolutionAction(action);
    setResolutionNotes("");
  };

  const handleConfirmResolve = () => {
    if (!selectedOrder || !resolutionAction) return;
    resolveMutation.mutate({
      orderId: selectedOrder._id,
      action: resolutionAction,
      notes:
        resolutionNotes || `Admin resolved exception via ${resolutionAction}`,
    });
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 animate-fade-in text-foreground sm:space-y-6">
      {/* 1. Header & Live Indicator */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-primary mb-1">
            <ShieldAlert className="h-4 w-4 text-primary" />
            <span>Platform Operations & Oversight (V1-801)</span>
          </div>
          <h1 className="text-2xl font-bold font-heading">
            Admin Orders & Exception Controls
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Monitor transaction status, investigate payment mismatches, resolve
            stuck holds, and trace clinical reviews.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => refetch()}
            disabled={isFetching}
            className="px-3.5 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-xs font-medium flex items-center gap-2 transition-all shadow-sm"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isFetching ? "animate-spin text-primary" : ""}`}
            />
            <span>{isFetching ? "Refreshing…" : "Refresh"}</span>
          </button>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Live 15s Polling
          </span>
        </div>
      </div>

      {/* 2. Filter Pills & Search */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setExceptionFilter("all")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              exceptionFilter === "all"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "bg-card border border-border hover:bg-muted text-muted-foreground"
            }`}
          >
            <Filter size={13} />
            <span>All Exceptions</span>
            {totalExceptions > 0 && (
              <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-rose-500 text-white font-bold">
                {totalExceptions}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setExceptionFilter("payment_mismatch")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              exceptionFilter === "payment_mismatch"
                ? "bg-amber-600 text-white shadow-sm"
                : "bg-card border border-border hover:bg-muted text-muted-foreground"
            }`}
          >
            <AlertTriangle size={13} />
            <span>Payment Mismatches</span>
          </button>

          <button
            type="button"
            onClick={() => setExceptionFilter("stuck_order")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              exceptionFilter === "stuck_order"
                ? "bg-purple-600 text-white shadow-sm"
                : "bg-card border border-border hover:bg-muted text-muted-foreground"
            }`}
          >
            <Clock size={13} />
            <span>Stuck Orders (&gt;15m)</span>
          </button>

          <button
            type="button"
            onClick={() => setExceptionFilter("rejected_prescription")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              exceptionFilter === "rejected_prescription"
                ? "bg-rose-600 text-white shadow-sm"
                : "bg-card border border-border hover:bg-muted text-muted-foreground"
            }`}
          >
            <FileX2 size={13} />
            <span>Rejected Rx</span>
          </button>

          <button
            type="button"
            onClick={() => setExceptionFilter("none")}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
              exceptionFilter === "none"
                ? "bg-card border-primary text-primary shadow-sm font-bold"
                : "bg-card border border-border hover:bg-muted text-muted-foreground"
            }`}
          >
            <span>All System Orders</span>
          </button>
        </div>

        {/* Search */}
        <div className="relative min-w-[260px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search by Order ID or Customer…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-xl border border-border bg-card text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      {/* 3. Orders Table */}
      <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground font-semibold">
                <th className="py-3 px-4">Order ID & Date</th>
                <th className="py-3 px-4">Partner Pharmacy</th>
                <th className="py-3 px-4">Amount & Method</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Active Exceptions</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-muted-foreground"
                  >
                    <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-primary" />
                    <span>Loading platform orders…</span>
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-muted-foreground"
                  >
                    <CheckCircle2 className="h-6 w-6 text-emerald-500 mx-auto mb-2" />
                    <p className="font-semibold text-foreground">
                      No matching exceptions found
                    </p>
                    <p className="text-[11px] mt-1">
                      All orders are progressing normally through fulfillment
                      gates.
                    </p>
                  </td>
                </tr>
              ) : (
                orders.map((order) => {
                  const hasException =
                    order.exceptions && order.exceptions.length > 0;
                  return (
                    <tr
                      key={order._id}
                      className={`hover:bg-muted/30 transition-colors ${
                        hasException ? "bg-rose-500/5 dark:bg-rose-950/10" : ""
                      }`}
                    >
                      {/* Order ID & Date */}
                      <td className="py-3.5 px-4">
                        <div className="font-mono font-bold text-foreground">
                          {order._id.substring(0, 10)}…
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {new Date(order.createdAt).toLocaleDateString(
                            "en-IN",
                            {
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            },
                          )}
                        </div>
                      </td>

                      {/* Pharmacy */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <Building2
                            size={13}
                            className="text-muted-foreground"
                          />
                          <span>
                            {order.pharmacyName ||
                              order.pharmacyId.substring(0, 8)}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {order.items.length} SKU
                          {order.items.length > 1 ? "s" : ""}
                        </div>
                      </td>

                      {/* Amount & Method */}
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-foreground">
                          ₹{order.total.toFixed(2)}
                        </div>
                        <div className="text-[11px] text-muted-foreground uppercase tracking-wide">
                          {order.paymentMethod}
                          {order.payment?.status && (
                            <span
                              className={`ml-1.5 font-bold ${
                                order.payment.status === "CAPTURED"
                                  ? "text-emerald-600"
                                  : order.payment.status === "REFUNDED"
                                    ? "text-blue-600"
                                    : "text-amber-600"
                              }`}
                            >
                              ({order.payment.status})
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${
                            order.status === "DELIVERED"
                              ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20"
                              : order.status === "REJECTED" ||
                                  order.status === "CANCELLED"
                                ? "bg-rose-500/10 text-rose-600 border border-rose-500/20"
                                : "bg-blue-500/10 text-blue-600 border border-blue-500/20"
                          }`}
                        >
                          {order.status}
                        </span>
                        <div className="text-[10px] text-muted-foreground mt-0.5 font-mono">
                          v{order.version}
                        </div>
                      </td>

                      {/* Active Exceptions */}
                      <td className="py-3.5 px-4">
                        {hasException ? (
                          <div className="flex flex-col gap-1">
                            {order.exceptions.map((ex) => (
                              <span
                                key={ex}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold w-fit ${
                                  ex === "payment_mismatch"
                                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                                    : ex === "stuck_order"
                                      ? "bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20"
                                      : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                                }`}
                              >
                                {ex === "payment_mismatch" && (
                                  <AlertTriangle size={11} />
                                )}
                                {ex === "stuck_order" && <Clock size={11} />}
                                {ex === "rejected_prescription" && (
                                  <FileX2 size={11} />
                                )}
                                <span>
                                  {ex.replace("_", " ").toUpperCase()}
                                </span>
                              </span>
                            ))}
                            {order.exceptionDetails && (
                              <p className="text-[10px] text-muted-foreground line-clamp-1">
                                {order.exceptionDetails}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">
                            None
                          </span>
                        )}
                      </td>

                      {/* Action CTAs */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {hasException && (
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenResolve(order, "manual_refund")
                              }
                              className="px-2 py-1 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] font-bold transition-all shadow-sm"
                            >
                              Resolve
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className="p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground transition-all"
                            title="Inspect Order Details"
                          >
                            <ChevronRight size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 4. Inspection & Remediation Drawer / Modal */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-card border border-border rounded-2xl max-w-2xl w-full p-6 space-y-5 shadow-2xl overflow-y-auto max-h-[90vh]">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-border pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-foreground">
                    Order #{selectedOrder._id}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-muted text-foreground">
                    Status: {selectedOrder.status}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Pharmacy:{" "}
                  {selectedOrder.pharmacyName || selectedOrder.pharmacyId} |
                  Created:{" "}
                  {new Date(selectedOrder.createdAt).toLocaleString("en-IN")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedOrder(null);
                  setResolutionAction(null);
                }}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
              >
                <XCircle size={18} />
              </button>
            </div>

            {/* Exceptions Alert */}
            {selectedOrder.exceptions &&
              selectedOrder.exceptions.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle size={14} />
                    <span>Flagged Exceptions:</span>
                  </div>
                  <p>
                    {selectedOrder.exceptionDetails ||
                      "Irregular payment or execution state detected."}
                  </p>
                </div>
              )}

            {/* Financial Details */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl border border-border bg-muted/20">
                <span className="text-muted-foreground block text-[11px]">
                  Order Financial Total
                </span>
                <span className="text-base font-bold text-foreground">
                  ₹{selectedOrder.total.toFixed(2)}
                </span>
                <span className="text-[10px] text-muted-foreground block">
                  Subtotal: ₹{selectedOrder.subtotal.toFixed(2)} + Delivery: ₹
                  {selectedOrder.deliveryFee.toFixed(2)}
                </span>
              </div>
              <div className="p-3 rounded-xl border border-border bg-muted/20">
                <span className="text-muted-foreground block text-[11px]">
                  Payment Gateway State
                </span>
                <span className="text-base font-bold text-foreground">
                  {selectedOrder.payment?.status || "NO_RECORD"}
                </span>
                <span className="text-[10px] text-muted-foreground block font-mono">
                  {selectedOrder.payment?.razorpayPaymentId || "N/A"}
                </span>
              </div>
            </div>

            {/* Order Items */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                Order Items ({selectedOrder.items.length})
              </span>
              <div className="border border-border rounded-xl divide-y divide-border overflow-hidden">
                {selectedOrder.items.map((it, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 text-xs flex items-center justify-between"
                  >
                    <div>
                      <span className="font-semibold text-foreground">
                        {it.quantity}x {it.name}
                      </span>
                      {it.rxRequired && (
                        <span className="ml-1.5 px-1 py-0.2 rounded text-[9px] bg-orange-500/10 text-orange-600 font-bold">
                          Rx
                        </span>
                      )}
                    </div>
                    <span className="font-mono">
                      ₹{(it.pricePerUnit * it.quantity).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Remediation Action Selection */}
            {resolutionAction ? (
              <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-primary">
                  Confirm Administrative Action:{" "}
                  {resolutionAction.replace(/_/g, " ").toUpperCase()}
                </h3>
                <textarea
                  placeholder="Enter audit rationale and resolution notes (required for compliance log)…"
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-border bg-card text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary h-20"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setResolutionAction(null)}
                    className="px-3 py-1.5 rounded-xl border border-border text-xs font-medium hover:bg-muted"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={resolveMutation.isPending}
                    onClick={handleConfirmResolve}
                    className="px-4 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-all disabled:opacity-50"
                  >
                    {resolveMutation.isPending
                      ? "Executing…"
                      : "Execute Remediation"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 pt-2 border-t border-border">
                <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
                  Remediation Options
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => setResolutionAction("manual_refund")}
                    className="p-2.5 rounded-xl border border-border bg-card hover:border-primary/50 text-xs font-semibold text-foreground text-left"
                  >
                    <DollarSign size={14} className="text-amber-600 mb-1" />
                    <span>Issue Refund</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResolutionAction("order_cancellation")}
                    className="p-2.5 rounded-xl border border-border bg-card hover:border-destructive/50 text-xs font-semibold text-foreground text-left"
                  >
                    <XCircle size={14} className="text-destructive mb-1" />
                    <span>Cancel & Release</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResolutionAction("contact_pharmacy")}
                    className="p-2.5 rounded-xl border border-border bg-card hover:border-primary/50 text-xs font-semibold text-foreground text-left"
                  >
                    <Building2 size={14} className="text-blue-600 mb-1" />
                    <span>Contact Store</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setResolutionAction("force_retry_webhook")}
                    className="p-2.5 rounded-xl border border-border bg-card hover:border-primary/50 text-xs font-semibold text-foreground text-left"
                  >
                    <RefreshCw size={14} className="text-emerald-600 mb-1" />
                    <span>Sync Payment</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
