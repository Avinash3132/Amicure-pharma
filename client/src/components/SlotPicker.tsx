/**
 * SlotPicker Component — V1-404
 *
 * Implements:
 * - 2-hour Express delivery option with earliest window calculation
 * - Scheduled delivery windows by day (Today, Tomorrow, Day After)
 * - Atomic capacity tracking feedback (full slots disabled with reason)
 * - Accessible radio selection group
 */

import { useState, useEffect } from "react";
import { Zap, Calendar, Clock, AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { apiRequest } from "@/api/client";

export interface SelectedSlot {
  type: "2-hour" | "scheduled";
  date: string;
  windowStart?: string;
  windowEnd?: string;
  displayTime: string;
  fee: number;
}

interface SlotOption {
  id: string;
  type: "2-hour" | "scheduled";
  date: string;
  label: string;
  windowStart: string;
  windowEnd: string;
  displayTime: string;
  capacity: number;
  booked: number;
  available: boolean;
  reason?: string;
  fee: number;
}

interface AvailableSlotsResponse {
  pharmacyId: string;
  date: string;
  expressSlot: SlotOption | null;
  scheduledSlots: SlotOption[];
}

interface SlotPickerProps {
  pharmacyId: string;
  selectedSlot: SelectedSlot | null;
  onSelectSlot: (slot: SelectedSlot) => void;
  disabled?: boolean;
}

export function SlotPicker({
  pharmacyId,
  selectedSlot,
  onSelectSlot,
  disabled = false,
}: SlotPickerProps): JSX.Element {
  // Generate date tabs: Today, Tomorrow, Day After
  const [dateTabs] = useState(() => {
    const tabs = [];
    const today = new Date();
    for (let i = 0; i < 3; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      const dateStr = `${yyyy}-${mm}-${dd}`;

      let label = "Today";
      if (i === 1) label = "Tomorrow";
      else if (i === 2) {
        label = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
      }

      tabs.push({ dateStr, label });
    }
    return tabs;
  });

  const [activeDate, setActiveDate] = useState<string>(dateTabs[0].dateStr);
  const [slotsData, setSlotsData] = useState<AvailableSlotsResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    async function loadSlots(): Promise<void> {
      if (!pharmacyId) return;
      setIsLoading(true);
      setFetchError(null);

      try {
        const res = await apiRequest<{ data: AvailableSlotsResponse }>(
          `/api/v1/delivery/slots?pharmacyId=${pharmacyId}&date=${activeDate}`
        );
        if (isMounted) {
          setSlotsData(res.data);
          // If no slot is selected yet, default to first available
          if (!selectedSlot) {
            if (res.data.expressSlot?.available) {
              onSelectSlot({
                type: "2-hour",
                date: res.data.expressSlot.date,
                windowStart: res.data.expressSlot.windowStart,
                windowEnd: res.data.expressSlot.windowEnd,
                displayTime: res.data.expressSlot.displayTime,
                fee: res.data.expressSlot.fee,
              });
            } else {
              const firstSched = res.data.scheduledSlots.find((s) => s.available);
              if (firstSched) {
                onSelectSlot({
                  type: "scheduled",
                  date: firstSched.date,
                  windowStart: firstSched.windowStart,
                  windowEnd: firstSched.windowEnd,
                  displayTime: firstSched.displayTime,
                  fee: firstSched.fee,
                });
              }
            }
          }
        }
      } catch (err: unknown) {
        if (isMounted) {
          const appErr = err as { message?: string };
          setFetchError(appErr.message || "Failed to load delivery slots");
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    void loadSlots();
    return () => {
      isMounted = false;
    };
  }, [pharmacyId, activeDate]);

  const isToday = activeDate === dateTabs[0].dateStr;

  return (
    <div className="space-y-4" role="region" aria-label="Delivery slot picker">
      {/* Date selector tabs */}
      <div className="flex gap-2 p-1 bg-surface-raised rounded-xl border border-border/80">
        {dateTabs.map((tab) => {
          const isActive = tab.dateStr === activeDate;
          return (
            <button
              key={tab.dateStr}
              type="button"
              disabled={disabled || isLoading}
              onClick={() => setActiveDate(tab.dateStr)}
              className={`flex-1 py-2 px-3 text-xs font-semibold rounded-lg transition-all ${
                isActive
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground hover:bg-surface"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-6 text-muted-foreground gap-2">
          <Loader2 size={18} className="animate-spin text-primary" />
          <span className="text-xs">Checking slot capacities…</span>
        </div>
      )}

      {fetchError && (
        <div className="flex items-center gap-2 p-3 text-xs text-destructive bg-destructive/10 rounded-xl border border-destructive/20">
          <AlertCircle size={16} className="shrink-0" />
          <span>{fetchError}</span>
        </div>
      )}

      {!isLoading && !fetchError && slotsData && (
        <div className="space-y-3">
          {/* 1. Express 2-Hour Slot (Available on Today only) */}
          {isToday && slotsData.expressSlot && (
            <div>
              <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase mb-1.5 flex items-center gap-1.5">
                <Zap size={13} className="text-amber-500" /> Express Delivery
              </p>
              {(() => {
                const s = slotsData.expressSlot;
                const isSelected = selectedSlot?.type === "2-hour";
                const isAvailable = s.available && !disabled;

                return (
                  <button
                    type="button"
                    disabled={!isAvailable}
                    onClick={() => {
                      if (isAvailable) {
                        onSelectSlot({
                          type: "2-hour",
                          date: s.date,
                          windowStart: s.windowStart,
                          windowEnd: s.windowEnd,
                          displayTime: s.displayTime,
                          fee: s.fee,
                        });
                      }
                    }}
                    className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                      isSelected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : isAvailable
                          ? "border-border hover:border-primary/50 bg-surface"
                          : "border-border/40 bg-surface-raised/40 opacity-60 cursor-not-allowed"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`mt-0.5 w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          isSelected
                            ? "bg-primary text-primary-foreground"
                            : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                        }`}
                      >
                        <Zap size={15} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {s.displayTime}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400">
                            ₹{s.fee}
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          Priority dispatch from nearby pharmacy
                        </p>
                        {!s.available && s.reason && (
                          <p className="text-[11px] text-destructive font-medium mt-1">
                            {s.reason}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 ml-3">
                      {isSelected ? (
                        <CheckCircle2 size={18} className="text-primary" />
                      ) : (
                        <div className="w-4 h-4 rounded-full border border-border" />
                      )}
                    </div>
                  </button>
                );
              })()}
            </div>
          )}

          {/* 2. Scheduled Time Windows */}
          <div>
            <p className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase mb-1.5 flex items-center gap-1.5">
              <Calendar size={13} className="text-primary" /> Scheduled Delivery (₹30 or FREE over
              ₹500)
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {slotsData.scheduledSlots.map((s) => {
                const isSelected =
                  selectedSlot?.type === "scheduled" &&
                  selectedSlot.date === s.date &&
                  selectedSlot.displayTime === s.displayTime;
                const isAvailable = s.available && !disabled;

                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={!isAvailable}
                    onClick={() => {
                      if (isAvailable) {
                        onSelectSlot({
                          type: "scheduled",
                          date: s.date,
                          windowStart: s.windowStart,
                          windowEnd: s.windowEnd,
                          displayTime: s.displayTime,
                          fee: s.fee,
                        });
                      }
                    }}
                    className={`text-left p-3 rounded-xl border transition-all flex items-center justify-between ${
                      isSelected
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : isAvailable
                          ? "border-border hover:border-primary/50 bg-surface"
                          : "border-border/40 bg-surface-raised/40 opacity-50 cursor-not-allowed"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5">
                        <Clock size={13} className="text-muted-foreground" />
                        <span className="text-xs font-semibold text-foreground">
                          {s.displayTime}
                        </span>
                      </div>
                      {!s.available && s.reason && (
                        <span className="inline-block text-[10px] text-destructive mt-1 font-medium">
                          {s.reason}
                        </span>
                      )}
                    </div>

                    <div className="shrink-0 ml-2">
                      {isSelected ? (
                        <CheckCircle2 size={16} className="text-primary" />
                      ) : (
                        <div className="w-3.5 h-3.5 rounded-full border border-border" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
