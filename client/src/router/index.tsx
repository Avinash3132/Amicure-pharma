/**
 * App Router — V1-101 & V1-102
 *
 * Route structure:
 * - /login                  → LoginPage (RequireGuest)
 * - /                       → CustomerLayout (RequireAuth: customer)
 *   - /                     → HomePage
 *   - /search               → SearchPage
 *   - /orders               → OrdersPage
 *   - /profile              → ProfilePage
 *   - /cart                 → CartPage
 * - /console                → ConsoleLayout (RequireAuth: pharmacy_staff, pharmacist, admin)
 *   - /console/orders       → ConsoleOrdersPage
 *   - /console/prescriptions→ ConsolePrescriptionsPage (pharmacist, admin)
 *   - /console/inventory    → ConsoleInventoryPage (pharmacy_staff, admin)
 * - /admin                  → AdminPage (RequireAuth: admin)
 * - *                       → NotFoundPage
 *
 * Lazy chunks per workspace for bundle size (NFR-02):
 * - Customer workspace
 * - Console workspace
 * - Admin workspace
 */

import { Suspense, lazy } from "react";
import { createBrowserRouter, RouterProvider, Navigate } from "react-router-dom";
import { RequireAuth, RequireGuest } from "@/components/RoleGuard";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { LoginPage } from "@/pages/LoginPage";
import { HomePage } from "@/pages/HomePage";
import { SearchPage } from "@/pages/SearchPage";
import { MedicineDetailPage } from "@/pages/MedicineDetailPage";
import { AdminMedicinesPage } from "@/pages/AdminMedicinesPage";
import { AdminPharmaciesPage } from "@/pages/AdminPharmaciesPage";
import { AdminDashboardPage } from "@/pages/AdminDashboardPage";
import { AdminOrdersPage } from "@/pages/AdminOrdersPage";
import { AdminAuditLogsPage } from "@/pages/AdminAuditLogsPage";
import { ConsoleInventoryPage } from "@/pages/ConsoleInventoryPage";
import { ConsoleOrdersPage } from "@/pages/ConsoleOrdersPage";
import { ConsolePrescriptionsPage } from "@/pages/ConsolePrescriptionsPage";
import { CartPage } from "@/pages/CartPage";
import { CheckoutPage } from "@/pages/CheckoutPage";
import { OrdersPage } from "@/pages/OrdersPage";
import { ProfilePage } from "@/pages/ProfilePage";
import { PaymentConfirmPage } from "@/pages/PaymentConfirmPage";
import { NotFoundPage } from "@/pages/placeholder";

// Lazy-loaded layout chunks per workspace (V1-102)
const CustomerLayout = lazy(() =>
  import("@/layouts/CustomerLayout").then((m) => ({ default: m.CustomerLayout }))
);
const ConsoleLayout = lazy(() =>
  import("@/layouts/ConsoleLayout").then((m) => ({ default: m.ConsoleLayout }))
);

function PageLoader() {
  return (
    <div
      className="min-h-screen flex items-center justify-center bg-background"
      aria-busy="true"
      aria-label="Loading"
    >
      <div className="flex flex-col items-center gap-3 animate-fade-in">
        <div className="w-10 h-10 rounded-full border-2 border-primary border-t-transparent animate-spin" />
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    </div>
  );
}

const router = createBrowserRouter([
  // ── Public ──────────────────────────────────────────────────────────────────
  {
    path: "/login",
    element: (
      <RequireGuest>
        <LoginPage />
      </RequireGuest>
    ),
  },

  // ── Customer workspace ───────────────────────────────────────────────────────
  {
    path: "/",
    element: (
      <RequireAuth allowedRoles={["customer"]}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            <CustomerLayout />
          </Suspense>
        </ErrorBoundary>
      </RequireAuth>
    ),
    children: [
      { index: true, element: <HomePage /> },
      { path: "search", element: <SearchPage /> },
      { path: "medicine/:id", element: <MedicineDetailPage /> },
      { path: "orders", element: <OrdersPage /> },
      { path: "profile", element: <ProfilePage /> },
      { path: "cart", element: <CartPage /> },
      { path: "checkout", element: <CheckoutPage /> },
      { path: "payment/confirm/:orderId", element: <PaymentConfirmPage /> },
    ],
  },

  // ── Console workspace (pharmacy staff / pharmacist / admin) ──────────────────
  {
    path: "/console",
    element: (
      <RequireAuth allowedRoles={["pharmacy_staff", "pharmacist", "admin"]}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            <ConsoleLayout />
          </Suspense>
        </ErrorBoundary>
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Navigate to="/console/orders" replace /> },
      { path: "orders", element: <ConsoleOrdersPage /> },
      {
        path: "prescriptions",
        element: (
          <RequireAuth allowedRoles={["pharmacist", "admin"]}>
            <ConsolePrescriptionsPage />
          </RequireAuth>
        ),
      },
      {
        path: "inventory",
        element: (
          <RequireAuth allowedRoles={["pharmacy_staff", "admin"]}>
            <ConsoleInventoryPage />
          </RequireAuth>
        ),
      },
    ],
  },

  // ── Admin workspace ──────────────────────────────────────────────────────────
  {
    path: "/admin",
    element: (
      <RequireAuth allowedRoles={["admin"]}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoader />}>
            <ConsoleLayout />
          </Suspense>
        </ErrorBoundary>
      </RequireAuth>
    ),
    children: [
      { index: true, element: <AdminDashboardPage /> },
      { path: "dashboard", element: <AdminDashboardPage /> },
      {
        path: "medicines",
        element: (
          <RequireAuth allowedRoles={["admin"]}>
            <AdminMedicinesPage />
          </RequireAuth>
        ),
      },
      {
        path: "pharmacies",
        element: (
          <RequireAuth allowedRoles={["admin"]}>
            <AdminPharmaciesPage />
          </RequireAuth>
        ),
      },
      {
        path: "orders",
        element: (
          <RequireAuth allowedRoles={["admin"]}>
            <AdminOrdersPage />
          </RequireAuth>
        ),
      },
      {
        path: "audit",
        element: (
          <RequireAuth allowedRoles={["admin"]}>
            <AdminAuditLogsPage />
          </RequireAuth>
        ),
      },
    ],
  },

  // ── 404 ─────────────────────────────────────────────────────────────────────
  {
    path: "*",
    element: <NotFoundPage />,
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
