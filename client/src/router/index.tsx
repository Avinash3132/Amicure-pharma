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
const V3PrescriptionsPage = lazy(() =>
  import("@/pages/v3/V3PrescriptionsPage").then((m) => ({ default: m.V3PrescriptionsPage }))
);
const V3AssistantPage = lazy(() =>
  import("@/pages/v3/V3AssistantPage").then((m) => ({ default: m.V3AssistantPage }))
);
const V3PharmacistChatPage = lazy(() =>
  import("@/pages/v3/V3PharmacistChatPage").then((m) => ({ default: m.V3PharmacistChatPage }))
);
const V3ConsultationsPage = lazy(() =>
  import("@/pages/v3/V3ConsultationsPage").then((m) => ({ default: m.V3ConsultationsPage }))
);
const V3HealthRecordsPage = lazy(() =>
  import("@/pages/v3/V3HealthRecordsPage").then((m) => ({ default: m.V3HealthRecordsPage }))
);
const V3AccessibilitySettingsPage = lazy(() =>
  import("@/pages/v3/V3AccessibilitySettingsPage").then((m) => ({
    default: m.V3AccessibilitySettingsPage,
  }))
);
const V4SosPage = lazy(() =>
  import("@/pages/v4/V4SosPage").then((m) => ({ default: m.V4SosPage }))
);
const V4EmergencyPassportPage = lazy(() =>
  import("@/pages/v4/V4EmergencyPassportPage").then((m) => ({
    default: m.V4EmergencyPassportPage,
  }))
);
const V4VisitsPage = lazy(() =>
  import("@/pages/v4/V4VisitsPage").then((m) => ({ default: m.V4VisitsPage }))
);
const V4LabBookingsPage = lazy(() =>
  import("@/pages/v4/V4LabBookingsPage").then((m) => ({ default: m.V4LabBookingsPage }))
);
const V4DonationsPage = lazy(() =>
  import("@/pages/v4/V4DonationsPage").then((m) => ({ default: m.V4DonationsPage }))
);
const V4EligibilityPage = lazy(() =>
  import("@/pages/v4/V4InsurancePage").then((m) => ({ default: m.V4EligibilityPage }))
);
const V4ClaimsPage = lazy(() =>
  import("@/pages/v4/V4InsurancePage").then((m) => ({ default: m.V4ClaimsPage }))
);
const V4BenefitsPage = lazy(() =>
  import("@/pages/v4/V4BenefitsPage").then((m) => ({ default: m.V4BenefitsPage }))
);
const V4RefillsAndAyushPage = lazy(() =>
  import("@/pages/v4/V4RefillsAndAyushPage").then((m) => ({
    default: m.V4RefillsAndAyushPage,
  }))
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
  {
    path: "/sos",
    element: (
      <ErrorBoundary>
        <Suspense fallback={<PageLoader />}>
          <V4SosPage />
        </Suspense>
      </ErrorBoundary>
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
      { path: "prescriptions", element: <V3PrescriptionsPage /> },
      { path: "assistant", element: <V3AssistantPage /> },
      { path: "pharmacist-chat", element: <V3PharmacistChatPage /> },
      { path: "consultations", element: <V3ConsultationsPage /> },
      { path: "health-records", element: <V3HealthRecordsPage /> },
      { path: "settings/accessibility", element: <V3AccessibilitySettingsPage /> },
      { path: "care/passport", element: <V4EmergencyPassportPage /> },
      { path: "visits", element: <V4VisitsPage /> },
      { path: "lab-bookings", element: <V4LabBookingsPage /> },
      { path: "donations", element: <V4DonationsPage /> },
      { path: "eligibility", element: <V4EligibilityPage /> },
      { path: "claims", element: <V4ClaimsPage /> },
      { path: "benefits", element: <V4BenefitsPage /> },
      { path: "refill-drafts", element: <V4RefillsAndAyushPage /> },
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

  // Private admin is deployed independently from apps/admin.

  // ── 404 ─────────────────────────────────────────────────────────────────────
  {
    path: "*",
    element: <NotFoundPage />,
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
