/**
 * Role Guard — V1-102
 *
 * - Signed-out users are redirected to /login
 * - Cross-role URLs are blocked with a 403 page
 * - Lazy chunk boundaries are placed per workspace (customer, pharmacy, admin)
 */

import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuthStore } from "@/store/auth.store";
import type { UserRole } from "@/store/auth.store";
import { STRINGS } from "@/constants/strings";

interface RoleGuardProps {
  /** Roles that are allowed to access this route. Empty = any authenticated user. */
  allowedRoles?: UserRole[];
  children: ReactNode;
}

/**
 * RequireAuth — redirects unauthenticated users to /login.
 * Optionally restricts to specific roles.
 */
export function RequireAuth({ allowedRoles, children }: RoleGuardProps) {
  const { isAuthenticated, user } = useAuthStore();
  const location = useLocation();

  if (!isAuthenticated || !user) {
    // Preserve the intended destination for post-login redirect
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user.role)) {
    return <ForbiddenPage />;
  }

  return <>{children}</>;
}

/**
 * RequireGuest — redirects authenticated users away from auth pages (e.g. /login).
 * Sends them to their role-appropriate dashboard.
 */
export function RequireGuest({ children }: { children: ReactNode }) {
  const { isAuthenticated, user } = useAuthStore();

  if (isAuthenticated && user) {
    const destination = getRoleDashboard(user.role);
    return <Navigate to={destination} replace />;
  }

  return <>{children}</>;
}

/** Returns the default landing route for each role */
export function getRoleDashboard(role: UserRole): string {
  switch (role) {
    case "customer":
      return "/";
    case "pharmacy_staff":
      return "/console/orders";
    case "pharmacist":
      return "/console/prescriptions";
    case "admin":
      return "/admin";
    default:
      return "/";
  }
}

/** 403 Forbidden page */
function ForbiddenPage() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="text-center max-w-sm animate-fade-in">
        <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-danger/10 flex items-center justify-center">
          <svg
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="hsl(var(--danger))"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
          </svg>
        </div>
        <h1 className="font-heading text-2xl font-bold text-foreground mb-2">Access Denied</h1>
        <p className="text-muted-foreground mb-6">{STRINGS.ERROR_FORBIDDEN}</p>
        <a href="/" className="btn-primary">
          Go Home
        </a>
      </div>
    </div>
  );
}
