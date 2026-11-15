/**
 * Customer Profile Page — Amicure Pharma
 *
 * Implements:
 * - Patient / Customer profile info (Phone, Customer ID, Role)
 * - Saved delivery address & Prayagraj 211001 pilot zone indicator
 * - Direct shortcuts to Orders, Cart, and Prescription Upload
 * - Appearance theme toggle (Light / Dark mode) via useThemeStore
 * - DPDP Act (Data Protection) & Drugs & Cosmetics compliance information
 * - Secure sign out flow clearing auth tokens and session
 */

import { useState, type ReactElement } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  User,
  Phone,
  MapPin,
  Package,
  ShoppingBag,
  FileCheck,
  Moon,
  Sun,
  Shield,
  LogOut,
  ChevronRight,
  X,
} from "lucide-react";
import { useAuthStore } from "@/store/auth.store";
import { useThemeStore } from "@/store/theme.store";
import { useCartStore } from "@/store/cart.store";
import { apiClient } from "@/api/client";
import { PrescriptionUploader } from "@/components/PrescriptionUploader";

export function ProfilePage(): ReactElement {
  const navigate = useNavigate();
  const { user, clearAuth } = useAuthStore();
  const { theme, setTheme } = useThemeStore();
  const totalCartItems = useCartStore((s) => s.totalItems());
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleLogout = async (): Promise<void> => {
    setIsLoggingOut(true);
    try {
      await apiClient.post("/api/v1/auth/logout");
    } catch {
      // Proceed with local logout regardless of network error
    } finally {
      clearAuth();
      navigate("/login");
    }
  };

  return (
    <div className="px-4 pt-5 pb-12 max-w-2xl mx-auto animate-fade-in">
      {/* 1. Profile Header Card */}
      <section className="p-5 rounded-2xl bg-card border border-border shadow-sm mb-5">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
            <User className="h-7 w-7 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-bold text-foreground truncate">
                {user?.name || "Verified Customer"}
              </h1>
              <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                Active
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
              <Phone className="h-3.5 w-3.5" />
              <span>{user?.phone || "+91 98765 43210"}</span>
            </div>
            <p className="text-[11px] text-muted-foreground/70 mt-0.5 font-mono">
              ID: {user?.id || "usr_customer"}
            </p>
          </div>
        </div>
      </section>

      {/* 2. Serviceable Zone & Address */}
      <section className="p-4 rounded-xl bg-card border border-border mb-5">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Delivery Address & Zone
            </h2>
          </div>
          <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full">
            Pilot Zone: 211001
          </span>
        </div>
        <div className="p-3 rounded-lg bg-muted/40 border border-border/70 text-xs">
          <p className="font-semibold text-foreground">Prayagraj Delivery Zone</p>
          <p className="text-muted-foreground mt-0.5">PIN Code: 211001 · Uttar Pradesh, India</p>
          <p className="text-[11px] text-primary mt-1 font-medium">
            ✓ 2-Hour Express Delivery & Scheduled Slots Available
          </p>
        </div>
      </section>

      {/* 3. Shortcuts: Orders, Cart, Prescription */}
      <section className="space-y-2.5 mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground px-1">
          Pharmacy & Orders
        </h2>

        <Link
          to="/orders"
          className="flex items-center justify-between p-3.5 rounded-xl bg-card border border-border hover:border-primary/40 hover:bg-muted/30 transition-all"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-500/10 text-blue-500 flex items-center justify-center">
              <Package className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">My Orders & Refills</p>
              <p className="text-[11px] text-muted-foreground">
                Track live orders, dispatch status & history
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </Link>

        <Link
          to="/cart"
          className="flex items-center justify-between p-3.5 rounded-xl bg-card border border-border hover:border-primary/40 hover:bg-muted/30 transition-all"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
              <ShoppingBag className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">My Shopping Cart</p>
              <p className="text-[11px] text-muted-foreground">
                {totalCartItems > 0 ? `${totalCartItems} items waiting` : "No items in cart"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {totalCartItems > 0 && (
              <span className="text-xs font-bold bg-primary text-primary-foreground px-2 py-0.5 rounded-full">
                {totalCartItems}
              </span>
            )}
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </div>
        </Link>

        <button
          type="button"
          onClick={() => setShowUploadModal(true)}
          className="w-full flex items-center justify-between p-3.5 rounded-xl bg-card border border-border hover:border-primary/40 hover:bg-muted/30 transition-all text-left"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-purple-500/10 text-purple-500 flex items-center justify-center">
              <FileCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">Upload Prescription</p>
              <p className="text-[11px] text-muted-foreground">
                Camera scan or PDF for pharmacist review
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </button>
      </section>

      {/* 4. App Preferences: Theme Toggle */}
      <section className="space-y-2.5 mb-6">
        <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground px-1">
          Preferences
        </h2>

        <div className="flex items-center justify-between p-3.5 rounded-xl bg-card border border-border">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center">
              {theme === "dark" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </div>
            <div>
              <p className="text-xs font-semibold text-foreground">Theme Appearance</p>
              <p className="text-[11px] text-muted-foreground">
                Currently using {theme === "dark" ? "Dark" : "Light"} mode
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className="px-3 py-1.5 rounded-lg border border-border bg-muted/50 hover:bg-muted text-xs font-medium text-foreground transition-colors inline-flex items-center gap-1.5"
          >
            {theme === "dark" ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-500" /> Switch to Light
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-blue-500" /> Switch to Dark
              </>
            )}
          </button>
        </div>
      </section>

      {/* 5. Statutory Compliance & Privacy Notice */}
      <section className="p-4 rounded-xl bg-muted/30 border border-border text-xs text-muted-foreground mb-6 space-y-2">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <Shield className="h-4 w-4 text-primary" />
          <span>Patient Privacy & Statutory Compliance</span>
        </div>
        <p className="text-[11px] leading-relaxed">
          Amicure Pharma strictly complies with the Drugs & Cosmetics Act, 1940 and the Digital
          Personal Data Protection (DPDP) Act. All prescriptions are held securely in encrypted
          private storage and reviewed solely by registered pharmacists.
        </p>
      </section>

      {/* 6. Sign Out Button */}
      <section className="pt-2">
        <button
          type="button"
          onClick={handleLogout}
          disabled={isLoggingOut}
          className="w-full flex items-center justify-center gap-2 p-3.5 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 font-semibold text-xs transition-colors"
        >
          <LogOut className="h-4 w-4" />
          {isLoggingOut ? "Signing Out…" : "Log Out of Amicure"}
        </button>
      </section>

      {/* 7. Modal for Prescription Uploader */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm animate-fade-in">
          <div className="relative w-full max-w-lg bg-card rounded-2xl border border-border shadow-2xl p-4 sm:p-6 overflow-y-auto max-h-[90vh]">
            <button
              type="button"
              onClick={() => setShowUploadModal(false)}
              className="absolute top-4 right-4 p-1 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
            <PrescriptionUploader
              onUploadSuccess={() => {
                setTimeout(() => setShowUploadModal(false), 2000);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
