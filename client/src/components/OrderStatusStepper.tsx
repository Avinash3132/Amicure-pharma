import { Check, Clock, Package, Truck, CheckCircle2, XCircle, AlertTriangle } from "lucide-react";

export type OrderStatus =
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

interface OrderStatusStepperProps {
  status: OrderStatus;
  rejectionReason?: string;
  cancelReason?: string;
}

const STEPS = [
  { key: "PLACED", label: "Placed", icon: Clock },
  { key: "ACCEPTED", label: "Accepted", icon: Check },
  { key: "PACKED", label: "Packed", icon: Package },
  { key: "OUT_FOR_DELIVERY", label: "Out for Delivery", icon: Truck },
  { key: "DELIVERED", label: "Delivered", icon: CheckCircle2 },
];

function getStepIndex(status: OrderStatus): number {
  switch (status) {
    case "PENDING_PRESCRIPTION":
    case "PENDING_PAYMENT":
    case "PLACED":
      return 0;
    case "ACCEPTED":
      return 1;
    case "PACKED":
      return 2;
    case "OUT_FOR_DELIVERY":
      return 3;
    case "DELIVERED":
      return 4;
    default:
      return -1;
  }
}

export function OrderStatusStepper({
  status,
  rejectionReason,
  cancelReason,
}: OrderStatusStepperProps): JSX.Element {
  const isTerminalNegative = ["REJECTED", "CANCELLED", "EXPIRED"].includes(status);
  const currentStepIdx = getStepIndex(status);

  if (isTerminalNegative) {
    return (
      <div className="rounded-xl border p-3.5 space-y-2 bg-destructive/5 border-destructive/20 text-xs">
        <div className="flex items-center gap-2 font-semibold text-destructive">
          {status === "REJECTED" && (
            <>
              <XCircle className="h-4 w-4 shrink-0" />
              <span>Order Rejected by Pharmacy</span>
            </>
          )}
          {status === "CANCELLED" && (
            <>
              <XCircle className="h-4 w-4 shrink-0" />
              <span>Order Cancelled</span>
            </>
          )}
          {status === "EXPIRED" && (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
              <span className="text-amber-600 dark:text-amber-400">Payment Hold Expired</span>
            </>
          )}
        </div>

        {status === "REJECTED" && rejectionReason && (
          <p className="text-muted-foreground pl-6 text-[11px]">
            Reason: <span className="font-medium text-foreground">{rejectionReason}</span>
          </p>
        )}
        {status === "CANCELLED" && cancelReason && (
          <p className="text-muted-foreground pl-6 text-[11px]">
            Reason: <span className="font-medium text-foreground">{cancelReason}</span>
          </p>
        )}
        {status === "EXPIRED" && (
          <p className="text-muted-foreground pl-6 text-[11px]">
            The payment window timed out and inventory reservations have been returned to the store.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="w-full py-2">
      <div className="relative flex items-center justify-between">
        {/* Connecting progress track line */}
        <div className="absolute left-4 right-4 top-1/2 -translate-y-1/2 h-0.5 bg-border -z-0">
          <div
            className="h-full bg-primary transition-all duration-500"
            style={{
              width: `${Math.max(0, Math.min(100, (currentStepIdx / (STEPS.length - 1)) * 100))}%`,
            }}
          />
        </div>

        {STEPS.map((step, idx) => {
          const isDone = idx < currentStepIdx;
          const isCurrent = idx === currentStepIdx;
          const StepIcon = step.icon;

          return (
            <div key={step.key} className="flex flex-col items-center relative z-10">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-all ${
                  isDone
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : isCurrent
                      ? "bg-primary text-primary-foreground ring-4 ring-primary/20 scale-110 shadow"
                      : "bg-surface-raised border border-border text-muted-foreground"
                }`}
              >
                <StepIcon className="w-3.5 h-3.5" />
              </div>
              <span
                className={`mt-1.5 text-[10px] whitespace-nowrap font-medium ${
                  isCurrent
                    ? "text-primary font-bold"
                    : isDone
                      ? "text-foreground font-semibold"
                      : "text-muted-foreground"
                }`}
              >
                {step.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
