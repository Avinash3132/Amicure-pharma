import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogOut, Monitor, Moon, Sun, Truck } from "lucide-react";
import { apiRequest } from "../lib/api";
import { useAuthStore } from "../store/auth.store";
import { useThemeStore, type Theme } from "../store/theme.store";

export const ProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const { rider, clearSession } = useAuthStore();
  const { theme, setTheme } = useThemeStore();

  const handleLogout = async () => {
    try {
      await apiRequest("/auth/logout", { method: "POST" });
    } catch {
      // Clear local session regardless
    }
    clearSession();
    navigate("/login", { replace: true });
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold">{rider?.fullName || "Delivery Partner"}</h1>
            <p className="text-sm font-mono text-muted-foreground">{rider?.phone}</p>
          </div>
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

        <div className="pt-3 border-t border-border flex items-center justify-between text-sm">
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <Truck className="h-4 w-4" aria-hidden="true" />
            Vehicle
          </span>
          <span className="font-mono font-medium">
            {rider?.vehicleType ? `${rider.vehicleType} · ${rider.vehicleNumber}` : "Not submitted"}
          </span>
        </div>

        <Link to="/onboarding" className="btn-outline w-full text-xs">
          View / Update Onboarding Application
        </Link>
      </div>

      <div className="card p-5 space-y-3">
        <h2 className="text-sm font-semibold">Appearance</h2>
        <div className="p-1 bg-surface-raised border border-border rounded-xl grid grid-cols-3 gap-1">
          {(
            [
              { key: "light", label: "Light", icon: Sun },
              { key: "dark", label: "Dark", icon: Moon },
              { key: "system", label: "System", icon: Monitor },
            ] as Array<{ key: Theme; label: string; icon: React.ComponentType<{ className?: string }> }>
          ).map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => setTheme(key)}
              className={`min-h-[40px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition ${
                theme === key
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        onClick={handleLogout}
        className="btn-outline w-full text-danger border-danger/30 hover:bg-danger/10"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Log Out
      </button>
    </div>
  );
};
