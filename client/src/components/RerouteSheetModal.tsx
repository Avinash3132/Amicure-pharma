/**
 * Re-Route Offer Sheet Modal — V1-805 (Phase 9 / Sprint 8)
 *
 * Implements:
 * - Seamless re-routing when a partner pharmacy rejects or encounters stock conflict
 * - Compares candidate partner pharmacies in the customer's delivery zone:
 *   - Verified status (Form 20/21)
 *   - Live stock match (100% full stock match vs partial)
 *   - Price comparison (lower / higher / same)
 *   - Delivery slot window
 * - 1-tap confirmation with optimistic lock & stock reservation transfer
 * - 1-tap cancellation with refund initiation
 */

import { useState, type ReactElement } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  TrendingDown,
  TrendingUp,
  Clock,
  ShieldCheck,
  XCircle,
  RefreshCw,
} from "lucide-react";
import { getRerouteOptions, confirmReroute } from "@/api/admin";

interface RerouteSheetModalProps {
  orderId: string;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  onCancelOrder?: () => void;
}

export function RerouteSheetModal({
  orderId,
  isOpen,
  onClose,
  onSuccess,
  onCancelOrder,
}: RerouteSheetModalProps): ReactElement | null {
  const queryClient = useQueryClient();
  const [selectedPharmacyId, setSelectedPharmacyId] = useState<string | null>(null);

  // 1. Fetch alternate pharmacy options
  const { data, isLoading } = useQuery({
    queryKey: ["rerouteOptions", orderId],
    queryFn: () => getRerouteOptions(orderId),
    enabled: isOpen && !!orderId,
  });

  // 2. Confirm Re-route Mutation
  const rerouteMutation = useMutation({
    mutationFn: (variables: { targetPharmacyId: string; version: number }) =>
      confirmReroute(orderId, variables),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["adminOrders"] });
      onSuccess?.();
      onClose();
    },
  });

  if (!isOpen) return null;

  const currentOrder = data?.order;
  const currentPharmacy = data?.currentPharmacy;
  const options = data?.options ?? [];

  const handleConfirm = () => {
    if (!selectedPharmacyId || !currentOrder) return;
    rerouteMutation.mutate({
      targetPharmacyId: selectedPharmacyId,
      version: currentOrder.version,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-card border border-border rounded-2xl max-w-xl w-full p-6 space-y-5 shadow-2xl overflow-y-auto max-h-[90vh] text-foreground">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-border pb-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs font-semibold text-primary mb-1">
              <ShieldCheck size={14} />
              <span>Smart Order Re-Routing (V1-805)</span>
            </div>
            <h2 className="font-heading font-bold text-lg text-foreground">
              Select Alternate Partner Pharmacy
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              The initial pharmacy could not fulfill this order. Choose another verified pharmacy
              with your medicines in stock.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <XCircle size={18} />
          </button>
        </div>

        {/* Current Pharmacy Notice */}
        {currentPharmacy && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs flex items-center justify-between text-amber-800 dark:text-amber-300">
            <div className="flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0 text-amber-600" />
              <span>
                Original Store: <strong>{currentPharmacy.name}</strong> (Unfulfilled)
              </span>
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">
              Order #{orderId.substring(0, 8)}
            </span>
          </div>
        )}

        {/* Options List */}
        <div className="space-y-3">
          <span className="text-xs font-bold text-muted-foreground uppercase tracking-wider">
            Available Verified Stores ({options.length})
          </span>

          {isLoading ? (
            <div className="py-8 text-center text-muted-foreground text-xs space-y-2">
              <RefreshCw className="h-5 w-5 animate-spin mx-auto text-primary" />
              <p>Scanning zone pharmacies for stock availability…</p>
            </div>
          ) : options.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground space-y-2">
              <p className="font-semibold text-foreground">
                No alternate pharmacies with immediate stock.
              </p>
              <p className="text-[11px]">You can cancel this order for a full instant refund.</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {options.map((opt) => {
                const isSelected = selectedPharmacyId === opt.pharmacyId;
                return (
                  <div
                    key={opt.pharmacyId}
                    onClick={() => opt.fullStockMatch && setSelectedPharmacyId(opt.pharmacyId)}
                    className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                      isSelected
                        ? "border-primary bg-primary/5 ring-1 ring-primary shadow-sm"
                        : opt.fullStockMatch
                          ? "border-border bg-card hover:border-primary/50"
                          : "border-border/50 bg-muted/20 opacity-60 cursor-not-allowed"
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-foreground">
                          {opt.pharmacyName}
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                          Form 20/21 Verified
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <CheckCircle2
                            size={12}
                            className={opt.fullStockMatch ? "text-emerald-500" : "text-amber-500"}
                          />
                          <span>
                            {opt.fullStockMatch
                              ? "All items in stock"
                              : `${opt.availableItemsCount}/${opt.totalItemsCount} items`}
                          </span>
                        </span>

                        <span className="flex items-center gap-1">
                          <Clock size={12} />
                          <span>{opt.estimatedDeliveryWindow}</span>
                        </span>
                      </div>
                    </div>

                    {/* Price comparison */}
                    <div className="text-right shrink-0">
                      <div className="font-bold text-xs text-foreground">
                        ₹{opt.recalculatedTotal.toFixed(2)}
                      </div>
                      <div className="text-[10px] font-semibold flex items-center justify-end gap-0.5">
                        {opt.priceDifference < 0 ? (
                          <span className="text-emerald-600 flex items-center">
                            <TrendingDown size={10} />
                            <span>Save ₹{Math.abs(opt.priceDifference).toFixed(2)}</span>
                          </span>
                        ) : opt.priceDifference > 0 ? (
                          <span className="text-amber-600 flex items-center">
                            <TrendingUp size={10} />
                            <span>+₹{opt.priceDifference.toFixed(2)}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Same price</span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="pt-3 border-t border-border flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onCancelOrder?.();
              onClose();
            }}
            className="px-3.5 py-2 rounded-xl border border-destructive/30 text-destructive text-xs font-semibold hover:bg-destructive/10 transition-all"
          >
            Cancel Order & Refund
          </button>

          <button
            type="button"
            disabled={!selectedPharmacyId || rerouteMutation.isPending}
            onClick={handleConfirm}
            className="px-5 py-2 rounded-xl bg-primary text-primary-foreground text-xs font-bold hover:bg-primary/90 transition-all flex items-center gap-1.5 disabled:opacity-50 shadow-sm"
          >
            <span>{rerouteMutation.isPending ? "Re-routing…" : "Confirm Re-Route"}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
