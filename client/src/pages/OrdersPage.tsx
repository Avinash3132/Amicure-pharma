/**
 * Customer Orders Screen — V1-403 & V1-405
 *
 * Implements:
 * - Real customer orders query (GET /api/v1/orders)
 * - Order lifecycle badges & status tracking
 * - Order cancellation flow with stock reservation release
 * - View detailed order items and fulfilling pharmacy info
 */

import { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Package,
  Clock,
  Building2,
  AlertCircle,
  XCircle,
  RefreshCw,
  ShoppingBag,
  CheckCircle2,
  Calendar,
  FileText,
  CreditCard,
} from "lucide-react";
import { apiRequest } from "@/api/client";
import { PrescriptionUploader } from "@/components/PrescriptionUploader";
import { OrderStatusStepper } from "@/components/OrderStatusStepper";
import { RerouteSheetModal } from "@/components/RerouteSheetModal";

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
  statusHistory?: Array<{
    status: string;
    changedAt: string;
    reason?: string;
  }>;
  paymentMethod: "razorpay" | "cod";
  items: OrderItem[];
  pharmacyId: {
    _id: string;
    name: string;
    licenceNo?: string;
    pinCode?: string;
  };
  address: {
    line1?: string;
    line2?: string;
    city?: string;
    pinCode: string;
  };
  slot: {
    type: "2-hour" | "scheduled";
    windowStart?: string;
    windowEnd?: string;
  };
  createdAt: string;
}

export function OrdersPage(): JSX.Element {
  const location = useLocation();
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [activeUploadOrderId, setActiveUploadOrderId] = useState<string | null>(null);
  const [rerouteOrderId, setRerouteOrderId] = useState<string | null>(null);
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);

  const stateObj = location.state as { justPlaced?: boolean } | null;
  const justPlaced = Boolean(stateObj?.justPlaced);

  const loadOrders = async (silent = false): Promise<void> => {
    if (!silent) setIsLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ data: OrderRecord[] }>("/api/v1/orders");
      setOrders(res.data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load orders";
      if (!silent) setError(msg);
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders();

    // 10s active polling for real-time order tracking (V1-603)
    pollTimerRef.current = setInterval(() => {
      void loadOrders(true);
    }, 10000);

    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  const handleCancelOrder = async (orderId: string): Promise<void> => {
    if (!window.confirm("Are you sure you want to cancel this order? Stock will be released.")) {
      return;
    }

    setCancellingId(orderId);
    try {
      await apiRequest(`/api/v1/orders/${orderId}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: "Customer initiated cancellation" }),
      });
      await loadOrders();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Could not cancel order";
      alert(msg);
    } finally {
      setCancellingId(null);
    }
  };

  const getStatusBadge = (status: OrderRecord["status"]): { label: string; color: string } => {
    switch (status) {
      case "PENDING_PRESCRIPTION":
        return {
          label: "Rx Review Needed",
          color: "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20",
        };
      case "PENDING_PAYMENT":
        return {
          label: "Payment Pending",
          color: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
        };
      case "PLACED":
        return {
          label: "Order Placed",
          color: "bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20",
        };
      case "ACCEPTED":
        return {
          label: "Pharmacy Accepted",
          color: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20",
        };
      case "PACKED":
        return {
          label: "Packed",
          color: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20",
        };
      case "OUT_FOR_DELIVERY":
        return {
          label: "Out for Delivery",
          color: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
        };
      case "DELIVERED":
        return {
          label: "Delivered",
          color: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
        };
      case "CANCELLED":
        return {
          label: "Cancelled",
          color: "bg-destructive/10 text-destructive border-destructive/20",
        };
      default:
        return {
          label: status,
          color: "bg-surface-raised text-muted-foreground border-border",
        };
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold text-foreground">My Orders</h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Track status, delivery slots, and history
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOrders()}
          disabled={isLoading}
          className="p-2 text-muted-foreground hover:text-foreground transition-colors rounded-xl border border-border bg-surface"
          aria-label="Refresh orders"
        >
          <RefreshCw size={15} className={isLoading ? "animate-spin text-primary" : ""} />
        </button>
      </div>

      {/* Just placed banner notification */}
      {justPlaced && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400 flex items-center gap-3">
          <CheckCircle2 size={20} className="shrink-0" />
          <div className="text-xs">
            <span className="font-bold">Order placed successfully!</span>
            <p className="mt-0.5 text-foreground/80">
              Your medicines have been reserved at the pharmacy. We will notify you once packed.
            </p>
          </div>
        </div>
      )}

      {/* Loading state */}
      {isLoading && orders.length === 0 && (
        <div className="py-16 text-center text-muted-foreground">
          <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-primary" />
          <p className="text-xs">Loading your orders…</p>
        </div>
      )}

      {/* Error state */}
      {error && (
        <div className="p-4 rounded-2xl bg-destructive/10 border border-destructive/20 text-xs text-destructive flex items-center gap-2">
          <AlertCircle size={16} className="shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && orders.length === 0 && (
        <div className="py-16 text-center">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-primary/10 flex items-center justify-center text-primary">
            <ShoppingBag size={28} />
          </div>
          <h2 className="text-base font-bold text-foreground mb-1">No orders yet</h2>
          <p className="text-xs text-muted-foreground mb-6">
            When you place an order, you will see real-time updates and delivery tracking here.
          </p>
          <Link
            to="/search"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold text-xs"
          >
            Start Shopping
          </Link>
        </div>
      )}

      {/* Orders List */}
      <div className="space-y-4">
        {orders.map((order) => {
          const badge = getStatusBadge(order.status);
          const isCancellable = [
            "PENDING_PRESCRIPTION",
            "PENDING_PAYMENT",
            "PLACED",
            "ACCEPTED",
          ].includes(order.status);
          const rejectionEntry = order.statusHistory
            ?.slice()
            .reverse()
            .find((h) => h.status === "REJECTED");
          const rejectionReason = rejectionEntry?.reason;
          const cancelEntry = order.statusHistory
            ?.slice()
            .reverse()
            .find((h) => h.status === "CANCELLED");
          const cancelReason = cancelEntry?.reason;

          const dateStr = new Date(order.createdAt).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          });

          return (
            <div
              key={order._id}
              className="p-5 rounded-2xl bg-surface border border-border space-y-4 hover:border-border/80 transition-all shadow-sm"
            >
              {/* Order Card Top Bar */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-border">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-bold text-foreground">
                      #{order._id.slice(-8).toUpperCase()}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.color}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">{dateStr}</p>
                </div>

                <div className="text-right">
                  <span className="text-base font-bold text-foreground tabular-nums">
                    ₹{order.total.toFixed(2)}
                  </span>
                  <p className="text-[10px] text-muted-foreground uppercase font-semibold">
                    {order.paymentMethod === "cod" ? "Cash on Delivery" : "Online (Razorpay)"}
                  </p>
                </div>
              </div>

              {/* Order Status Stepper */}
              <div className="py-1">
                <OrderStatusStepper
                  status={order.status}
                  rejectionReason={rejectionReason}
                  cancelReason={cancelReason}
                />
              </div>

              {/* Fulfilling Pharmacy & Delivery Window */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Building2 size={14} className="text-primary shrink-0" />
                  <span className="truncate text-foreground font-medium">
                    {order.pharmacyId?.name || "Local Partner Pharmacy"}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {order.slot?.type === "2-hour" ? (
                    <Clock size={14} className="text-amber-500 shrink-0" />
                  ) : (
                    <Calendar size={14} className="text-primary shrink-0" />
                  )}
                  <span>
                    {order.slot?.type === "2-hour"
                      ? "⚡ Express 2-Hour Delivery"
                      : "📅 Scheduled Window"}
                  </span>
                </div>
              </div>

              {/* Order Items */}
              <div className="space-y-1.5 pt-1 text-xs">
                {order.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between items-center text-muted-foreground"
                  >
                    <div className="flex items-center gap-2">
                      <Package size={13} className="text-muted-foreground/60" />
                      <span className="text-foreground">
                        {item.quantity}x {item.name}
                      </span>
                      {item.rxRequired && (
                        <span className="text-[9px] font-bold text-orange-600 dark:text-orange-400 bg-orange-500/10 px-1 py-0.2 rounded">
                          Rx
                        </span>
                      )}
                    </div>
                    <span className="tabular-nums">
                      ₹{(item.pricePerUnit * item.quantity).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Action Buttons (Prescription Upload, Payment & Cancellation) */}
              <div className="pt-2 border-t border-border flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  {order.status === "PENDING_PRESCRIPTION" && (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveUploadOrderId((curr) => (curr === order._id ? null : order._id))
                      }
                      className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      <FileText size={14} />
                      <span>
                        {activeUploadOrderId === order._id
                          ? "Close Uploader"
                          : "Upload Prescription"}
                      </span>
                    </button>
                  )}

                  {order.status === "PENDING_PAYMENT" && (
                    <Link
                      to={`/payment/confirm/${order._id}`}
                      className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      <CreditCard size={14} />
                      <span>Complete Payment</span>
                    </Link>
                  )}

                  {order.status === "REJECTED" && (
                    <button
                      type="button"
                      onClick={() => setRerouteOrderId(order._id)}
                      className="px-3 py-1.5 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-colors flex items-center gap-1.5 shadow-sm"
                    >
                      <RefreshCw size={14} />
                      <span>Re-Route to Alternate Store</span>
                    </button>
                  )}
                </div>

                {isCancellable ? (
                  <button
                    type="button"
                    disabled={cancellingId === order._id}
                    onClick={() => handleCancelOrder(order._id)}
                    className="px-3 py-1.5 rounded-xl border border-destructive/30 text-destructive text-xs font-semibold hover:bg-destructive/10 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <XCircle size={14} />
                    <span>{cancellingId === order._id ? "Cancelling…" : "Cancel Order"}</span>
                  </button>
                ) : (
                  ["PACKED", "OUT_FOR_DELIVERY"].includes(order.status) && (
                    <span className="text-[11px] text-muted-foreground italic">
                      Locked for delivery (cancellation unavailable once packed)
                    </span>
                  )
                )}
              </div>

              {/* Embedded Prescription Uploader for this Order */}
              {activeUploadOrderId === order._id && order.status === "PENDING_PRESCRIPTION" && (
                <div className="pt-3 border-t border-border/70">
                  <PrescriptionUploader
                    orderId={order._id}
                    onUploadSuccess={() => {
                      void loadOrders();
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Re-Route Alternate Pharmacy Modal */}
      {rerouteOrderId && (
        <RerouteSheetModal
          orderId={rerouteOrderId}
          isOpen={!!rerouteOrderId}
          onClose={() => setRerouteOrderId(null)}
          onSuccess={() => void loadOrders()}
          onCancelOrder={() => handleCancelOrder(rerouteOrderId)}
        />
      )}
    </div>
  );
}
