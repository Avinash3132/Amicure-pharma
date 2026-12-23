import React from "react";
import { NavLink, Outlet } from "react-router-dom";
import { History, LayoutDashboard, Moon, PackageCheck, Sun, User } from "lucide-react";
import { BrandLogo } from "../components/BrandLogo";
import { useAuthStore } from "../store/auth.store";
import { useThemeStore } from "../store/theme.store";

const TABS = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/deliveries", label: "Deliveries", icon: PackageCheck, end: false },
  { to: "/history", label: "History", icon: History, end: false },
  { to: "/profile", label: "Profile", icon: User, end: false },
] as const;

export const RiderLayout: React.FC = () => {
  const rider = useAuthStore((s) => s.rider);
  const { theme, setTheme } = useThemeStore();

  const isDark =
    theme === "dark" ||
    (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);

  const toggleTheme = () => {
    setTheme(isDark ? "light" : "dark");
  };

  return (
    <div className="h-dvh min-h-0 flex flex-col overflow-hidden bg-background text-foreground">
      <header className="sticky top-0 z-30 h-[4.25rem] shrink-0 bg-background/90 backdrop-blur-xl border-b border-border/70">
        <div className="mx-auto flex h-full max-w-3xl items-center justify-between px-4">
          <BrandLogo size="sm" />
          <div className="flex items-center gap-2">
            {rider && (
              <span
                className={
                  rider.status === "approved"
                    ? "badge-success"
                    : rider.status === "suspended"
                      ? "badge-danger"
                      : "badge-rx"
                }
              >
                {rider.status === "approved"
                  ? "Approved"
                  : rider.status === "suspended"
                    ? "Suspended"
                    : "Pending"}
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              aria-pressed={isDark}
              className="touch-target inline-flex items-center justify-center rounded-full border border-border bg-surface text-foreground hover:bg-muted transition duration-150 ease-out active:scale-[0.98]"
            >
              {isDark ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      <main
        id="main-content"
        className="customer-scroll-area flex-1 overflow-y-auto px-4 py-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))]"
      >
        <div className="mx-auto max-w-3xl space-y-5">
          <Outlet />
        </div>
      </main>

      <nav
        aria-label="Delivery Partner navigation"
        className="fixed bottom-0 inset-x-0 z-40 min-h-[4.5rem] bg-surface/95 backdrop-blur-xl border-t border-border/70 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(20,40,28,0.06)] dark:shadow-none"
      >
        <div className="mx-auto grid h-full max-w-3xl grid-cols-4 items-center px-2 py-1.5">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `touch-target flex flex-col items-center justify-center gap-1 rounded-button px-2 py-1.5 text-[11px] font-medium transition duration-200 ease-out ${
                  isActive ? "text-primary" : "text-muted-foreground hover:text-foreground"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={`inline-flex items-center justify-center rounded-full px-3 py-1 transition duration-200 ${
                      isActive ? "bg-primary/12" : ""
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span>{label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
};
