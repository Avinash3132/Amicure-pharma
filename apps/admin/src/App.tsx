import {CommunityAdmin} from "./community/Community";
import {useCommunityStatus} from "./community/api";
import { Healthcare } from "./health/Healthcare";
import { useEffect, useState, type FormEvent } from "react";
import {
  NavLink,
  Route,
  Routes,
  Navigate,
  useLocation,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  LayoutDashboard,
  ClipboardList,
  Store,
  Pill,
  Wallet,
  ShieldCheck,
  ScrollText,
  SlidersHorizontal,
  Activity,
  LogOut,
  ChevronRight,
  LockKeyhole,
  Sun,
  Moon,
  Menu,
  ArrowUpRight,
} from "lucide-react";
import type { AdminIdentity } from "@amicure/shared";
import { api, login, logout, refresh, setExpiryHandler } from "./api";
import { ActionForm, Field, Loading } from "./components";
import {
  Overview,
  Orders,
  Pharmacies,
  Catalog,
  Payments,
  Audit,
  Access,
  Zones,
  Operations,
} from "./pages";

const navigation = [
  { path: "/", title: "Overview", icon: LayoutDashboard },
  { path: "/orders", title: "Orders", icon: ClipboardList },
  { path: "/pharmacies", title: "Partner pharmacies", icon: Store },
  { path: "/catalog", title: "Medicine catalog", icon: Pill },
  { path: "/payments", title: "Payments & reviews", icon: Wallet },
  { path: "/operations", title: "Operations", icon: Activity },
  { path:"/healthcare/community",title:"Emergency & community",icon:Activity },
  { path: "/healthcare", title: "Healthcare operations", icon: Activity },
  { path: "/audit", title: "Audit trail", icon: ScrollText },
  { path: "/zones", title: "Zone controls", icon: SlidersHorizontal },
  { path: "/access", title: "Access & security", icon: ShieldCheck },
];
function BrandLogo() {
  return (
    <div className="brand">
      <div className="brand-mark">
        <img src="/logo.png" alt="" />
      </div>
      <div>
        <strong>
          amicure<span> pharma</span>
        </strong>
        <small>OPERATIONS CONSOLE</small>
      </div>
    </div>
  );
}

function SignIn({ onLogin }: { onLogin: (account: AdminIdentity) => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null);
  const [enroll, setEnroll] = useState(
    () =>
      new URLSearchParams(window.location.hash.slice(1)).get("enroll") ?? "",
  );
  const [setup, setSetup] = useState<any>(null),
    [recovery, setRecovery] = useState<string[]>([]);
  useEffect(() => {
    if (window.location.hash.includes("enroll="))
      history.replaceState(null, "", window.location.pathname);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const data = new FormData(event.currentTarget);
    try {
      if (setup) {
        const result = await api("/auth/enrollment/complete", {
          method: "POST",
          body: JSON.stringify({
            token: enroll,
            password: data.get("password"),
            code: data.get("code"),
          }),
        });
        setRecovery(result.recoveryCodes);
        setSetup(null);
        setEnroll("");
      } else if (enroll)
        setSetup(
          await api("/auth/enrollment", {
            method: "POST",
            body: JSON.stringify({ token: enroll }),
          }),
        );
      else
        onLogin(
          await login(
            String(data.get("email")),
            String(data.get("password")),
            String(data.get("code")),
          ),
        );
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login-shell">
      <section className="login-story">
        <BrandLogo />
        <div>
          <span className="eyebrow">CARE, COORDINATED.</span>
          <h1>
            Behind every order,
            <br />a little more care.
          </h1>
          <p>
            A focused workspace for the people keeping local pharmacy care
            moving.
          </p>
          <div className="login-points">
            <span>
              <ShieldCheck />
              Verified access
            </span>
            <span>
              <Activity />
              Shared operations
            </span>
            <span>
              <ScrollText />
              Accountable actions
            </span>
          </div>
        </div>
        <small>Amicure Pharma · Private administration</small>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <span className="secure-label">
            <LockKeyhole size={15} /> PRIVATE WORKSPACE
          </span>
          <h2>
            {recovery.length
              ? "Keep your recovery codes"
              : setup
                ? "Set up your authenticator"
                : enroll
                  ? "Accept your invitation"
                  : "Welcome back."}
          </h2>
          <p>
            {recovery.length
              ? "These single-use codes are shown once. Store them somewhere private before continuing."
              : "Access is restricted to invited administrators."}
          </p>
          {recovery.length ? (
            <>
              <div className="recovery-grid">
                {recovery.map((code) => (
                  <code key={code}>{code}</code>
                ))}
              </div>
              <button
                className="button primary"
                onClick={() => setRecovery([])}
              >
                I saved the codes. Sign in
              </button>
            </>
          ) : (
            <ActionForm
              onSubmit={submit}
              busy={busy}
              submit={
                setup
                  ? "Complete enrollment"
                  : enroll
                    ? "Set up authenticator"
                    : "Sign in securely"
              }
              error={error}
            >
              {setup && (
                <div className="setup-secret">
                  <p>Add this setup key in your authenticator app:</p>
                  <code>{setup.secret}</code>
                  <small>Account: {setup.email}</small>
                </div>
              )}
              {!enroll && (
                <Field label="Work email">
                  <input
                    name="email"
                    type="email"
                    autoComplete="username"
                    required
                    placeholder="you@amicure.in"
                  />
                </Field>
              )}
              {(!enroll || setup) && (
                <>
                  <Field
                    label={setup ? "Create a password" : "Password"}
                    hint={setup ? "Use at least 15 characters." : undefined}
                  >
                    <input
                      name="password"
                      type="password"
                      autoComplete={setup ? "new-password" : "current-password"}
                      minLength={setup ? 15 : 1}
                      maxLength={128}
                      required
                    />
                  </Field>
                  <Field label="Authenticator or recovery code">
                    <input
                      name="code"
                      autoComplete="one-time-code"
                      required
                      placeholder="6-digit code"
                      maxLength={64}
                    />
                  </Field>
                </>
              )}
            </ActionForm>
          )}
          <div className="login-help">
            <ShieldCheck size={17} />
            <p>
              No public registration. Contact a super admin if you need access
              or two-person account recovery.
            </p>
          </div>
        </div>
        <small className="login-bottom">
          Protected access. Every administrative action is accountable.
        </small>
      </section>
    </div>
  );
}

export function App() {
  const [account, setAccount] = useState<AdminIdentity | null>(null),
    [loading, setLoading] = useState(true),
    [menu, setMenu] = useState(false);
  const [theme, setTheme] = useState(
    () => localStorage.getItem("amicure-admin-theme") ?? "light",
  );
  const community=useCommunityStatus(Boolean(account?.healthCapabilities?.some(c=>c.startsWith("community."))));
  const queryClient = useQueryClient(),
    location = useLocation();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("amicure-admin-theme", theme);
  }, [theme]);
  useEffect(() => {
    setExpiryHandler(() => {
      setAccount(null);
      queryClient.clear();
    });
    refresh()
      .then(setAccount)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [queryClient]);
  useEffect(() => {
    setMenu(false);
    document.title = `${navigation.find((x) => x.path === location.pathname)?.title ?? "Operations"} | Amicure Pharma Admin`;
  }, [location.pathname]);
  async function signOut() {
    try {
      await logout();
    } finally {
      setAccount(null);
      queryClient.clear();
    }
  }
  if (loading) return <Loading />;
  if (!account) return <SignIn onLogin={setAccount} />;
  const current =
    navigation.find((x) => x.path === location.pathname)?.title ??
    "Order detail";
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className={`sidebar ${menu ? "open" : ""}`}>
        <BrandLogo />
        <div className="workspace-label">
          <span className="workspace-dot" />
          Private workspace
          <LockKeyhole size={12} />
        </div>
        <div className="nav-label">MANAGE</div>
        <nav aria-label="Main navigation">
          {navigation.slice(0, 6).map(({ path, title, icon: Icon }) => (
            <NavLink key={path} to={path} end={path === "/"}>
              <Icon size={18} />
              <span>{title}</span>
              {path === "/" && <ChevronRight className="nav-arrow" size={15} />}
            </NavLink>
          ))}
        </nav>
        <div className="nav-label">ADMINISTRATION</div>
        <nav aria-label="Administration">
          {navigation
            .slice(6).filter(n=>n.path!=="/healthcare/community" || (community.data?.mode==="local_simulation" && community.data.permissions.length>0))
            .filter(
              (n) =>
                n.path !== "/healthcare" ||
                Boolean(account.healthCapabilities?.length),
            )
            .map(({ path, title, icon: Icon }) => (
              <NavLink key={path} to={path}>
                <Icon size={18} />
                <span>{title}</span>
              </NavLink>
            ))}
        </nav>
        <div className="sidebar-note">
          <ShieldCheck size={22} />
          <strong>Care starts with trust.</strong>
          <p>Use the minimum access needed. Keep every decision traceable.</p>
        </div>
        <div className="account">
          <span className="avatar">
            {account.name.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <strong>{account.name}</strong>
            <small>
              {account.role === "super_admin"
                ? "Super administrator"
                : "Administrator"}
            </small>
          </div>
          <button
            aria-label="Sign out"
            className="icon-button"
            onClick={signOut}
          >
            <LogOut size={17} />
          </button>
        </div>
      </aside>
      {menu && (
        <button
          aria-label="Close navigation"
          className="sidebar-shade"
          onClick={() => setMenu(false)}
        />
      )}
      <div className="workspace">
        <header className="topbar">
          <div>
            <button
              className="icon-button menu-button"
              aria-label="Open navigation"
              onClick={() => setMenu(!menu)}
            >
              <Menu size={21} />
            </button>
            <span>Workspace</span>
            <ChevronRight size={13} />
            <strong>{current}</strong>
          </div>
          <div>
            <span className="private-chip">
              <LockKeyhole size={12} />
              Private access
            </span>
            <button
              className="icon-button"
              aria-label="Toggle color theme"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            <span className="avatar small">
              {account.name.slice(0, 1).toUpperCase()}
            </span>
          </div>
        </header>
        <main id="main">
          <Routes>
            <Route path="/" element={<Overview name={account.name} />} />
            <Route path="/orders/*" element={<Orders />} />
            <Route path="/pharmacies" element={<Pharmacies />} />
            <Route path="/catalog" element={<Catalog />} />
            <Route path="/payments" element={<Payments />} />
            <Route path="/healthcare/community" element={<CommunityAdmin/>}/>
            <Route path="/healthcare" element={<Healthcare />} />
            <Route path="/audit" element={<Audit />} />
            <Route path="/access" element={<Access account={account} />} />
            <Route path="/zones" element={<Zones account={account} />} />
            <Route path="/operations" element={<Operations />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
        <footer className="workspace-footer">
          <span>
            Amicure Pharma <span className="footer-dot">·</span> Operations
            workspace
          </span>
          <NavLink to="/operations">
            System readiness <ArrowUpRight size={13} />
          </NavLink>
        </footer>
      </div>
    </div>
  );
}
