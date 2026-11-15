/**
 * Page re-exports and NotFoundPage — Amicure Pharma
 */

import { type ReactElement } from "react";

// Re-export actual implementations
export { HomePage } from "./HomePage";
export { SearchPage } from "./SearchPage";
export { OrdersPage } from "./OrdersPage";
export { ProfilePage } from "./ProfilePage";
export { CartPage } from "./CartPage";
export { ConsoleOrdersPage } from "./ConsoleOrdersPage";
export { ConsolePrescriptionsPage } from "./ConsolePrescriptionsPage";
export { ConsoleInventoryPage } from "./ConsoleInventoryPage";
export { AdminDashboardPage as AdminPage } from "./AdminDashboardPage";

// ─── 404 Page ─────────────────────────────────────────────────────────────────

export function NotFoundPage(): ReactElement {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="text-center max-w-sm animate-fade-in">
        <p className="text-6xl font-heading font-black text-primary/20 mb-4">404</p>
        <h1 className="font-heading text-2xl font-bold text-foreground mb-2">Page not found</h1>
        <p className="text-muted-foreground mb-6">
          This page doesn&apos;t exist or has been moved.
        </p>
        <a href="/" className="btn-primary">
          Go Home
        </a>
      </div>
    </div>
  );
}
