/**
 * ConsoleOrdersPage — Amicure Pharma (Sprint 6 / Phase 7)
 *
 * Implements pharmacy orders dashboard UI (V1-601 & V1-602):
 * - 5 canonical tabs: New, Accepted, Packed, Out for delivery, Done (+ All)
 * - 15-second background polling
 * - Elapsed age badges with alert tinting for aging orders (>15m)
 * - Slot badges (⚡ Express 2-Hour vs 📅 Scheduled)
 * - Contextual action buttons: Accept, Reject (with modal & reason), Pack, Dispatch, Deliver
 * - Optimistic locking protection with version checks
 */

import { useState, type ReactElement } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Package,
  Clock,
  Search,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Truck,
  FileCheck,
  Eye,
  Check,
  AlertTriangle,
  Send,
  Calendar,
} from "lucide-react";
import { apiRequest } from "@/api/client";

interface OrderItem {
  medicineId: string;
  name: string;
  quantity: number;
  pricePerUnit: number;
  rxRequired: boolean;
  ddiCovered: boolean;
}

interface OrderRecord {
  _id: string;
  status:
    | "PENDING_PRESCRIPTION"
    | "PENDING_PAYMENT"
    | "PLACED"
    | "ACCEPTED"
    | "PACKED"
    | "OUT_FOR_DELIVERY"
    | "DELIVERED"
    | "REJECTED"
    | "CANCELLED"
    | "EXPIRED";
  subtotal: number;
  deliveryFee: number;
  total: number;
  version?: number;
  paymentMethod: "razorpay" | "cod";
  items: OrderItem[];
  pharmacyId?: {
    _id: string;
    name: string;
    licenceNo?: string;
  };
  address?: {
    line1: string;
    line2?: string;
    city: string;
    pinCode: string;
  };
  slot?: {
    type: "2-hour" | "scheduled";
    windowStart?: string;
    windowEnd?: string;
  };
  statusHistory?: Array<{
    status: string;
    changedAt: string;
    reason?: string;
  }>;
  customerPhone?: string;
  createdAt: string;
}

export function ConsoleOrdersPage(): ReactElement {
  const queryClient = useQueryClient();
  const [filterTab, setFilterTab] = useState<string>("new");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<OrderRecord | null>(null);

  // Modals state
  const [rejectingOrder, setRejectingOrder] = useState<OrderRecord | null>(
    null,
  );
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejectionError, setRejectionError] = useState<string | null>(null);

  const [dispatchingOrder, setDispatchingOrder] = useState<OrderRecord | null>(
    null,
  );
  const [deliveryAgentName, setDeliveryAgentName] = useState("");
  const [deliveryAgentPhone, setDeliveryAgentPhone] = useState("");

  const [deliveringOrder, setDeliveringOrder] = useState<OrderRecord | null>(
    null,
  );
  const [codCollected, setCodCollected] = useState(false);

  // Live polling every 15 seconds (V1-601)
  const {
    data: orders = [],
    isLoading,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: ["consoleOrders"],
    queryFn: async () => {
      const res = await apiRequest<{ data: OrderRecord[] }>("/api/v1/orders");
      return res.data || [];
    },
    refetchInterval: 15000,
  });

  const handleActionError = (err: unknown): void => {
    const errorObj =
      err instanceof Error
        ? (err as Error & { code?: string; statusCode?: number })
        : null;
    if (
      errorObj?.code === "ORDER_VERSION_CONFLICT" ||
      errorObj?.statusCode === 409
    ) {
      alert(
        "Notice: This order was updated by another team member. The queue has been refreshed.",
      );
    } else {
      alert(errorObj?.message || "Action failed");
    }
    void queryClient.invalidateQueries({ queryKey: ["consoleOrders"] });
  };

  // Mutations for order lifecycle (V1-602)
  const acceptMutation = useMutation({
    mutationFn: async ({
      orderId,
      version,
    }: {
      orderId: string;
      version?: number;
    }) => {
      return apiRequest(`/api/v1/orders/${orderId}/accept`, {
        method: "POST",
        body: JSON.stringify({ version }),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["consoleOrders"] });
    },
    onError: handleActionError,
  });

  const rejectMutation = useMutation({
    mutationFn: async ({
      orderId,
      reason,
      version,
    }: {
      orderId: string;
      reason: string;
      version?: number;
    }) => {
      return apiRequest(`/api/v1/orders/${orderId}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason, version }),
      });
    },
    onSuccess: () => {
      setRejectingOrder(null);
      setRejectionReason("");
      setRejectionError(null);
      void queryClient.invalidateQueries({ queryKey: ["consoleOrders"] });
    },
    onError: handleActionError,
  });

  const packMutation = useMutation({
    mutationFn: async ({
      orderId,
      version,
    }: {
      orderId: string;
      version?: number;
    }) => {
      return apiRequest(`/api/v1/orders/${orderId}/pack`, {
        method: "POST",
        body: JSON.stringify({ version }),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["consoleOrders"] });
    },
    onError: handleActionError,
  });

  const dispatchMutation = useMutation({
    mutationFn: async ({
      orderId,
      deliveryAgentName,
      deliveryAgentPhone,
      version,
    }: {
      orderId: string;
      deliveryAgentName?: string;
      deliveryAgentPhone?: string;
      version?: number;
    }) => {
      return apiRequest(`/api/v1/orders/${orderId}/dispatch`, {
        method: "POST",
        body: JSON.stringify({
          deliveryAgentName,
          deliveryAgentPhone,
          version,
        }),
      });
    },
    onSuccess: () => {
      setDispatchingOrder(null);
      setDeliveryAgentName("");
      setDeliveryAgentPhone("");
      void queryClient.invalidateQueries({ queryKey: ["consoleOrders"] });
    },
    onError: handleActionError,
  });

  const deliverMutation = useMutation({
    mutationFn: async ({
      orderId,
      codCollected,
      version,
    }: {
      orderId: string;
      codCollected?: boolean;
      version?: number;
    }) => {
      return apiRequest(`/api/v1/orders/${orderId}/deliver`, {
        method: "POST",
        body: JSON.stringify({ codCollected, version }),
      });
    },
    onSuccess: () => {
      setDeliveringOrder(null);
      setCodCollected(false);
      void queryClient.invalidateQueries({ queryKey: ["consoleOrders"] });
    },
    onError: handleActionError,
  });

  // Canonical tab filtering (V1-601)
  const filteredOrders = orders.filter((o) => {
    if (
      filterTab === "new" &&
      !["PLACED", "PENDING_PRESCRIPTION"].includes(o.status)
    )
      return false;
    if (filterTab === "accepted" && o.status !== "ACCEPTED") return false;
    if (filterTab === "packed" && o.status !== "PACKED") return false;
    if (filterTab === "out_for_delivery" && o.status !== "OUT_FOR_DELIVERY")
      return false;
    if (
      filterTab === "done" &&
      !["DELIVERED", "CANCELLED", "REJECTED", "EXPIRED"].includes(o.status)
    )
      return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchId = o._id.toLowerCase().includes(q);
      const matchPhone = o.customerPhone?.toLowerCase().includes(q);
      const matchItems = o.items.some((it) =>
        it.name.toLowerCase().includes(q),
      );
      if (!matchId && !matchPhone && !matchItems) return false;
    }

    return true;
  });

  const getElapsedBadge = (createdAt: string): ReactElement => {
    const elapsedMinutes = Math.floor(
      (Date.now() - new Date(createdAt).getTime()) / (1000 * 60),
    );
    if (elapsedMinutes < 1) {
      return (
        <span className="text-[10px] text-emerald-600 font-semibold">
          Just now
        </span>
      );
    }
    const isOverdue = elapsedMinutes > 15;
    return (
      <span
        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
          isOverdue
            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
            : "bg-surface-raised text-muted-foreground border border-border"
        }`}
      >
        <Clock className="w-2.5 h-2.5" />
        {elapsedMinutes}m ago
      </span>
    );
  };

  const getStatusBadge = (status: OrderRecord["status"]): ReactElement => {
    switch (status) {
      case "PENDING_PRESCRIPTION":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            <Clock className="h-3 w-3" /> Awaiting Rx Review
          </span>
        );
      case "PLACED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            <Package className="h-3 w-3" /> New Order
          </span>
        );
      case "ACCEPTED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20">
            <Check className="h-3 w-3" /> Accepted
          </span>
        );
      case "PACKED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20">
            <Package className="h-3 w-3" /> Packed & Sealed
          </span>
        );
      case "OUT_FOR_DELIVERY":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
            <Truck className="h-3 w-3" /> Out for Delivery
          </span>
        );
      case "DELIVERED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <CheckCircle2 className="h-3 w-3" /> Delivered
          </span>
        );
      case "REJECTED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-destructive/10 text-destructive border border-destructive/20">
            <XCircle className="h-3 w-3" /> Rejected
          </span>
        );
      case "CANCELLED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-destructive/10 text-destructive border border-destructive/20">
            <XCircle className="h-3 w-3" /> Cancelled
          </span>
        );
      case "EXPIRED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 border border-amber-500/20">
            <AlertTriangle className="h-3 w-3" /> Hold Expired
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-muted text-muted-foreground border border-border">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="mx-auto max-w-6xl animate-fade-in space-y-5 px-0 py-2 sm:space-y-6 sm:py-0">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-primary mb-1">
            <Package className="h-4 w-4" />
            <span>Pharmacy Fulfillment Console</span>
          </div>
          <h1 className="text-2xl font-bold font-heading text-foreground">
            Orders Dashboard
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            5 canonical lifecycle stages, 15s live polling, age & slot badges,
            and inventory commitment.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isRefetching}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-medium text-foreground transition-colors"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefetching ? "animate-spin text-primary" : ""}`}
            />
            Refresh Queue
          </button>
        </div>
      </div>

      {/* 2. Controls & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Canonical 5 Tabs (V1-601) */}
        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {[
            {
              id: "new",
              label: `New (${orders.filter((o) => ["PLACED", "PENDING_PRESCRIPTION"].includes(o.status)).length})`,
            },
            {
              id: "accepted",
              label: `Accepted (${orders.filter((o) => o.status === "ACCEPTED").length})`,
            },
            {
              id: "packed",
              label: `Packed (${orders.filter((o) => o.status === "PACKED").length})`,
            },
            {
              id: "out_for_delivery",
              label: `Out for Delivery (${orders.filter((o) => o.status === "OUT_FOR_DELIVERY").length})`,
            },
            {
              id: "done",
              label: `Done (${orders.filter((o) => ["DELIVERED", "CANCELLED", "REJECTED", "EXPIRED"].includes(o.status)).length})`,
            },
            { id: "all", label: `All (${orders.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                filterTab === tab.id
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground border border-border"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search */}
        <div className="relative min-w-[240px]">
          <Search className="h-4 w-4 absolute left-3 top-2.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search order ID or medicine…"
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-card border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      </div>

      {/* 3. Orders List */}
      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl bg-card border border-border animate-pulse"
            />
          ))}
        </div>
      ) : filteredOrders.length > 0 ? (
        <div className="space-y-3">
          {filteredOrders.map((order) => (
            <div
              key={order._id}
              className="p-4 rounded-xl bg-card border border-border hover:border-primary/40 shadow-sm transition-all space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-3">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="font-mono text-xs font-bold text-foreground">
                    #{order._id.slice(-8).toUpperCase()}
                  </span>
                  {getStatusBadge(order.status)}
                  {getElapsedBadge(order.createdAt)}

                  {/* Slot Badge */}
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-surface-raised border border-border text-muted-foreground inline-flex items-center gap-1">
                    {order.slot?.type === "2-hour" ? (
                      <>
                        <Clock className="w-2.5 h-2.5 text-amber-500" />
                        <span>⚡ 2-Hour Express</span>
                      </>
                    ) : (
                      <>
                        <Calendar className="w-2.5 h-2.5 text-primary" />
                        <span>📅 Scheduled</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <span className="text-sm font-bold text-foreground tabular-nums">
                    ₹{order.total.toFixed(2)}
                  </span>
                  <span className="text-[11px] uppercase tracking-wider px-2 py-0.5 rounded bg-muted font-medium text-muted-foreground">
                    {order.paymentMethod.toUpperCase()}
                  </span>
                </div>
              </div>

              {/* Order Info & Action Buttons */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1.5 flex-1 text-xs">
                  <div className="flex items-center gap-2 text-foreground font-medium flex-wrap">
                    <span>{order.items.length} items:</span>
                    <span className="text-muted-foreground">
                      {order.items
                        .map((i) => `${i.name} (×${i.quantity})`)
                        .join(", ")}
                    </span>
                  </div>

                  {order.address && (
                    <p className="text-[11px] text-muted-foreground">
                      Delivery: {order.address.line1}, PIN{" "}
                      {order.address.pinCode}
                    </p>
                  )}
                </div>

                {/* Contextual Action Buttons (V1-601 & V1-602) */}
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {order.status === "PENDING_PRESCRIPTION" && (
                    <Link
                      to="/console/prescriptions"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-500 text-white shadow-sm hover:bg-amber-600 transition-colors"
                    >
                      <FileCheck className="h-3.5 w-3.5" />
                      Review Rx
                    </Link>
                  )}

                  {order.status === "PLACED" && (
                    <>
                      <button
                        type="button"
                        disabled={acceptMutation.isPending}
                        onClick={() =>
                          acceptMutation.mutate({
                            orderId: order._id,
                            version: order.version,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Accept Order
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRejectingOrder(order);
                          setRejectionReason("");
                          setRejectionError(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-destructive/30 text-destructive hover:bg-destructive/10 transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </>
                  )}

                  {order.status === "ACCEPTED" && (
                    <>
                      <button
                        type="button"
                        disabled={packMutation.isPending}
                        onClick={() =>
                          packMutation.mutate({
                            orderId: order._id,
                            version: order.version,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-600 text-white shadow-sm hover:bg-teal-700 transition-colors"
                      >
                        <Package className="h-3.5 w-3.5" />
                        Mark Packed
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRejectingOrder(order);
                          setRejectionReason("");
                          setRejectionError(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-destructive/30 text-destructive hover:bg-destructive/10 transition-colors"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </>
                  )}

                  {order.status === "PACKED" && (
                    <button
                      type="button"
                      onClick={() => {
                        setDispatchingOrder(order);
                        setDeliveryAgentName("");
                        setDeliveryAgentPhone("");
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-indigo-600 text-white shadow-sm hover:bg-indigo-700 transition-colors"
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Dispatch
                    </button>
                  )}

                  {order.status === "OUT_FOR_DELIVERY" && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeliveringOrder(order);
                        setCodCollected(order.paymentMethod === "cod");
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white shadow-sm hover:bg-emerald-700 transition-colors"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Delivered
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setSelectedOrder(order)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium border border-border bg-card hover:bg-muted text-foreground transition-colors"
                  >
                    <Eye className="h-3.5 w-3.5 text-muted-foreground" />
                    Details
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-center py-12 rounded-xl bg-card border border-border">
          <Package className="h-10 w-10 text-muted-foreground/40 mx-auto mb-2" />
          <h3 className="text-sm font-semibold text-foreground">
            No orders in this tab
          </h3>
          <p className="text-xs text-muted-foreground mt-1">
            Orders matching this filter will show up here automatically via
            real-time 15s polling.
          </p>
        </div>
      )}

      {/* 4. Reject Order Modal (Mandatory Reason) */}
      {rejectingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-md bg-card rounded-2xl border border-border shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-sm text-destructive flex items-center gap-2">
                <XCircle className="h-4 w-4" />
                Reject Order #{rejectingOrder._id.slice(-8).toUpperCase()}
              </h3>
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-muted-foreground">
              Rejecting this order releases the reserved inventory back into
              shelf stock and cancels the booked delivery slot. A mandatory
              reason is required for the customer.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Rejection Reason (min 5 characters) *
              </label>
              <textarea
                value={rejectionReason}
                onChange={(e) => {
                  setRejectionReason(e.target.value);
                  if (rejectionError) setRejectionError(null);
                }}
                rows={3}
                placeholder="e.g. Stock damaged, medicine unavailable in required batch, customer address out of coverage."
                className="w-full p-2.5 text-xs bg-surface border border-border rounded-xl text-foreground focus:outline-none focus:ring-1 focus:ring-destructive"
              />
              {rejectionError && (
                <p className="text-[11px] text-destructive">{rejectionError}</p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setRejectingOrder(null)}
                className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rejectMutation.isPending}
                onClick={() => {
                  if (rejectionReason.trim().length < 5) {
                    setRejectionError(
                      "Please provide a reason with at least 5 characters",
                    );
                    return;
                  }
                  rejectMutation.mutate({
                    orderId: rejectingOrder._id,
                    reason: rejectionReason.trim(),
                    version: rejectingOrder.version,
                  });
                }}
                className="px-4 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-xs font-semibold hover:bg-destructive/90 transition-colors disabled:opacity-50"
              >
                {rejectMutation.isPending ? "Rejecting…" : "Confirm Rejection"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. Dispatch Order Modal */}
      {dispatchingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-md bg-card rounded-2xl border border-border shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Truck className="h-4 w-4 text-indigo-500" />
                Dispatch Order #{dispatchingOrder._id.slice(-8).toUpperCase()}
              </h3>
              <button
                type="button"
                onClick={() => setDispatchingOrder(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-muted-foreground">
              Assign a delivery executive or courier partner to hand over the
              packed parcel.
            </p>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-foreground">
                  Rider / Partner Name
                </label>
                <input
                  type="text"
                  value={deliveryAgentName}
                  onChange={(e) => setDeliveryAgentName(e.target.value)}
                  placeholder="e.g. Ramesh Kumar / Dunzo Express"
                  className="w-full mt-1 p-2 text-xs bg-surface border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-foreground">
                  Rider Phone
                </label>
                <input
                  type="text"
                  value={deliveryAgentPhone}
                  onChange={(e) => setDeliveryAgentPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full mt-1 p-2 text-xs bg-surface border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setDispatchingOrder(null)}
                className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={dispatchMutation.isPending}
                onClick={() => {
                  dispatchMutation.mutate({
                    orderId: dispatchingOrder._id,
                    deliveryAgentName: deliveryAgentName.trim() || undefined,
                    deliveryAgentPhone: deliveryAgentPhone.trim() || undefined,
                    version: dispatchingOrder.version,
                  });
                }}
                className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors disabled:opacity-50 flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                {dispatchMutation.isPending
                  ? "Dispatching…"
                  : "Confirm Dispatch"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Deliver Order Modal */}
      {deliveringOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-md bg-card rounded-2xl border border-border shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                Confirm Delivery #{deliveringOrder._id.slice(-8).toUpperCase()}
              </h3>
              <button
                type="button"
                onClick={() => setDeliveringOrder(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-muted-foreground">
              Confirm that the customer has received the medicines in good
              condition.
            </p>

            {deliveringOrder.paymentMethod === "cod" && (
              <label className="flex items-center gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={codCollected}
                  onChange={(e) => setCodCollected(e.target.checked)}
                  className="rounded border-border text-primary focus:ring-primary h-4 w-4"
                />
                <span className="font-semibold text-amber-700 dark:text-amber-400">
                  Cash collected: ₹{deliveringOrder.total.toFixed(2)}
                </span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-border">
              <button
                type="button"
                onClick={() => setDeliveringOrder(null)}
                className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deliverMutation.isPending}
                onClick={() => {
                  deliverMutation.mutate({
                    orderId: deliveringOrder._id,
                    codCollected:
                      deliveringOrder.paymentMethod === "cod"
                        ? codCollected
                        : true,
                    version: deliveringOrder.version,
                  });
                }}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors disabled:opacity-50"
              >
                {deliverMutation.isPending
                  ? "Marking Delivered…"
                  : "Confirm Handover"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. Order Details Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-lg bg-card rounded-2xl border border-border shadow-2xl p-5 overflow-y-auto max-h-[90vh]">
            <div className="flex items-center justify-between border-b border-border pb-3 mb-4">
              <div>
                <h3 className="font-bold text-sm text-foreground">
                  Order Details #{selectedOrder._id.slice(-8).toUpperCase()}
                </h3>
                <p className="text-[11px] text-muted-foreground">
                  Placed on {new Date(selectedOrder.createdAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                ✕
              </button>
            </div>

            {/* Status & Delivery */}
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between p-3 rounded-lg bg-muted/40 border border-border">
                <span className="font-semibold text-foreground">
                  Current Status:
                </span>
                {getStatusBadge(selectedOrder.status)}
              </div>

              {/* Items */}
              <div>
                <h4 className="font-semibold text-foreground mb-2">
                  Prescribed Medicines
                </h4>
                <div className="space-y-1.5 border border-border rounded-lg divide-y divide-border/60">
                  {selectedOrder.items.map((it) => (
                    <div
                      key={it.medicineId}
                      className="p-2.5 flex items-center justify-between"
                    >
                      <div>
                        <p className="font-medium text-foreground">{it.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Qty: {it.quantity}
                        </p>
                      </div>
                      <span className="font-semibold text-foreground">
                        ₹{(it.pricePerUnit * it.quantity).toFixed(2)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Status History */}
              {selectedOrder.statusHistory &&
                selectedOrder.statusHistory.length > 0 && (
                  <div>
                    <h4 className="font-semibold text-foreground mb-1.5">
                      Audit & Status Log
                    </h4>
                    <div className="space-y-1.5 border border-border rounded-lg p-2.5 bg-surface-raised max-h-36 overflow-y-auto">
                      {selectedOrder.statusHistory.map((h, i) => (
                        <div
                          key={i}
                          className="text-[11px] text-muted-foreground border-b border-border/40 pb-1 last:border-0 last:pb-0"
                        >
                          <div className="flex justify-between font-semibold text-foreground">
                            <span>{h.status}</span>
                            <span className="text-[10px] text-muted-foreground">
                              {new Date(h.changedAt).toLocaleTimeString()}
                            </span>
                          </div>
                          {h.reason && (
                            <p className="italic text-[10px] text-muted-foreground mt-0.5">
                              {h.reason}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Bill Breakdown */}
              <div className="p-3 rounded-lg bg-muted/30 border border-border space-y-1">
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span>₹{selectedOrder.subtotal.toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Delivery Fee</span>
                  <span>₹{selectedOrder.deliveryFee.toFixed(2)}</span>
                </div>
                <div className="flex justify-between font-bold text-foreground text-sm pt-1 border-t border-border">
                  <span>Total Payable</span>
                  <span>₹{selectedOrder.total.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
