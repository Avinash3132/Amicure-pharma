import React, { useEffect, useState } from "react";
import { History, IndianRupee, Lock } from "lucide-react";
import { apiRequest, ApiError } from "../lib/api";
import { useAuthStore } from "../store/auth.store";

interface LedgerEntry {
  id: string;
  entryType: "COD_COLLECTION" | "ADMIN_SETTLEMENT";
  amountPaise: number;
  deliveryId: string | null;
  createdAt: string;
}

export const HistoryPage: React.FC = () => {
  const rider = useAuthStore((s) => s.rider);
  const [cashInHandPaise, setCashInHandPaise] = useState(0);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (rider?.status !== "approved") return;
    apiRequest<{ cashInHandPaise: number; entries: LedgerEntry[] }>("/cash/summary")
      .then((res) => {
        setCashInHandPaise(res.cashInHandPaise);
        setEntries(res.entries ?? []);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load cash summary."));
  }, [rider?.status]);

  if (rider?.status !== "approved") {
    return (
      <div className="card p-6 text-center space-y-3 animate-fade-in">
        <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
          <Lock className="h-5 w-5" aria-hidden="true" />
        </div>
        <h1 className="text-lg font-bold">History Locked</h1>
        <p className="text-sm text-muted-foreground">
          Delivery history and cash ledger are available after account approval.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      <h1 className="text-xl font-bold">Delivery History &amp; Cash</h1>
      <div className="card p-4 flex items-center justify-between">
        <span className="text-sm font-medium text-muted-foreground inline-flex items-center gap-2">
          <IndianRupee className="h-4 w-4 text-primary" aria-hidden="true" />
          Cash in hand
        </span>
        <span className="text-lg font-bold font-heading tabular-nums">
          ₹{(cashInHandPaise / 100).toFixed(2)}
        </span>
      </div>

      {error ? (
        <div role="alert" className="card p-4 border-danger/30 bg-danger/10 text-xs text-danger">
          {error}
        </div>
      ) : entries.length === 0 ? (
        <div className="card p-6 text-center space-y-3">
          <div className="mx-auto w-12 h-12 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
            <History className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold">No cash entries yet</h2>
          <p className="text-xs text-muted-foreground">
            COD collections and Admin-confirmed settlements will appear here.
          </p>
        </div>
      ) : (
        <div className="card divide-y divide-border overflow-hidden">
          {entries.map((entry) => (
            <div key={entry.id} className="p-4 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold">
                  {entry.entryType === "COD_COLLECTION" ? "COD Collected" : "Admin Settlement"}
                </div>
                <div className="text-xs text-muted-foreground font-mono">
                  {new Date(entry.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                </div>
              </div>
              <span
                className={`font-mono font-bold tabular-nums text-sm ${
                  entry.amountPaise >= 0 ? "text-primary" : "text-muted-foreground"
                }`}
              >
                {entry.amountPaise >= 0 ? "+" : "-"}₹{(Math.abs(entry.amountPaise) / 100).toFixed(2)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
