/**
 * CustomerLayout — Bottom tab bar navigation for customers (V1-101)
 *
 * Mobile-first layout with Home, My Orders, Cart, and Profile tabs.
 * The branded header keeps the service area and a single theme control.
 */

import { useState, type UIEvent } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { MapPin, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCartStore } from "@/store/cart.store";
import { useThemeStore } from "@/store/theme.store";
import { STRINGS } from "@/constants/strings";
import { BrandLogo } from "@/components/BrandLogo";

interface TabItem {
  to: string;
  label: string;
  icon: (active: boolean) => JSX.Element;
  id: string;
}

const tabs: TabItem[] = [
  {
    to: "/",
    id: "nav-home",
    label: STRINGS.NAV_HOME,
    icon: (active) => (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={active ? "hsl(var(--primary))" : "currentColor"}
      >
        <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <polyline points="9 22 9 12 15 12 15 22" />
      </svg>
    ),
  },
  {
    to: "/orders",
    id: "nav-orders",
    label: STRINGS.NAV_ORDERS,
    icon: (active) => (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={active ? "hsl(var(--primary))" : "currentColor"}
      >
        <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
        <line x1="3" y1="6" x2="21" y2="6" />
        <path d="M16 10a4 4 0 0 1-8 0" />
      </svg>
    ),
  },
  {
    to: "/cart",
    id: "nav-cart",
    label: STRINGS.NAV_CART,
    icon: (active) => (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={active ? "hsl(var(--primary))" : "currentColor"}
      >
        <circle cx="9" cy="21" r="1" />
        <circle cx="20" cy="21" r="1" />
        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
      </svg>
    ),
  },
  {
    to: "/profile",
    id: "nav-profile",
    label: STRINGS.NAV_PROFILE,
    icon: (active) => (
      <svg
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={active ? "hsl(var(--primary))" : "currentColor"}
      >
        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
        <circle cx="12" cy="7" r="4" />
      </svg>
    ),
  },
];

export function CustomerLayout() {
  const totalItems = useCartStore((s) => s.totalItems());
  const { theme, setTheme } = useThemeStore();
  const [isBottomNavVisible, setIsBottomNavVisible] = useState(false);

  const handleContentScroll = (event: UIEvent<HTMLElement>) => {
    const content = event.currentTarget;
    const isAtBottom =
      content.scrollTop + content.clientHeight >= content.scrollHeight - 24;
    setIsBottomNavVisible(isAtBottom);
  };

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background">
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[4.25rem] max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link to="/" aria-label="Amicure Pharma home" className="rounded-lg">
            <BrandLogo size="sm" />
          </Link>
          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-1.5 rounded-full bg-primary/5 px-3 py-2 text-xs font-medium text-muted-foreground sm:flex">
              <MapPin className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>Prayagraj · 211001</span>
            </div>
            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              aria-label={
                theme === "dark"
                  ? "Switch to light mode"
                  : "Switch to dark mode"
              }
              aria-pressed={theme === "dark"}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-foreground transition-colors hover:bg-muted"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main
        className="customer-scroll-area min-h-0 flex-1 overflow-y-auto pb-[calc(5rem+env(safe-area-inset-bottom))]"
        id="main-content"
        onScroll={handleContentScroll}
      >
        <Outlet />
      </main>

      {isBottomNavVisible && (
        <nav
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border/70 bg-surface/95 px-2 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(20,40,28,0.06)] backdrop-blur-xl"
          aria-label="Main navigation"
        >
          <div className="mx-auto flex min-h-[4.5rem] w-full max-w-4xl items-center justify-around px-1 sm:px-6">
            {tabs.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.to === "/"}
                id={tab.id}
                className={({ isActive }) =>
                  cn(
                    "flex flex-col items-center gap-1 px-3 py-1.5 rounded-xl touch-target",
                    "transition-all duration-200",
                    isActive
                      ? "text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )
                }
                aria-label={
                  tab.to === "/cart"
                    ? `Cart${totalItems ? ` with ${totalItems} item${totalItems !== 1 ? "s" : ""}` : ""}`
                    : tab.label
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={cn(
                        "relative flex items-center justify-center rounded-full px-3.5 py-1 transition-all duration-200",
                        isActive && "bg-primary/12 scale-105",
                      )}
                    >
                      {tab.icon(isActive)}
                      {tab.to === "/cart" && totalItems > 0 && (
                        <span
                          className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-danger-foreground tabular-nums"
                          aria-hidden="true"
                        >
                          {totalItems > 9 ? "9+" : totalItems}
                        </span>
                      )}
                    </span>
                    <span
                      className={cn(
                        "text-[10px] font-medium leading-none transition-colors duration-200",
                        isActive ? "text-primary" : "text-muted-foreground",
                      )}
                    >
                      {tab.label}
                    </span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
