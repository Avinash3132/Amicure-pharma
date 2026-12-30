import {useCommunityStatus} from "./community/api";
import {CommunityQueue} from "./community/Queue";
import { useClinicalStatus } from "./clinical/api";
import { Clinical, clinicalTabs } from "./Clinical";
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
  FileCheck2,
  Package,
  Users,
  ScrollText,
  ShieldCheck,
  Settings2,
  LogOut,
  Menu,
  ChevronRight,
  Sun,
  Moon,
  Monitor,
  ArrowUpRight,
  Store,
  CheckCircle2,
} from "lucide-react";
import type { PharmacyIdentity } from "@amicure/shared";
import { api, verify, logout, refresh, setExpiryHandler, command } from "./api";
import { Field, Loading, ActionForm } from "./components";
import {
  Overview,
  Orders,
  Inventory,
  Team,
  History,
  Operations,
  Application,
} from "./pages";
const nav = [
  { path: "/", label: "Overview", icon: LayoutDashboard },
  { path: "/orders", label: "Order workspace", icon: ClipboardList },
  { path: "/prescriptions", label: "Prescription review", icon: FileCheck2 },
  { path: "/inventory", label: "Inventory", icon: Package },
  { path: "/team", label: "Store team", icon: Users },
  { path: "/history", label: "Activity log", icon: ScrollText },
  { path: "/operations", label: "Service readiness", icon: ShieldCheck },
  { path: "/application", label: "Store & credentials", icon: Settings2 },
];
export function Brand() {
  return (
    <div className="brand">
      <img src="/logo.png" alt="" />
      <div>
        <strong>
          amicure<span> pharma</span>
        </strong>
        <small>PHARMACY WORKSPACE</small>
      </div>
    </div>
  );
}
function SignIn({ signedIn }: { signedIn: (a: PharmacyIdentity) => void }) {
  const [mode, setMode] = useState<"login" | "apply" | "invite">(() =>
      location.hash.includes("invite=") ? "invite" : "login",
    ),
    [phone, setPhone] = useState(""),
    [challenge, setChallenge] = useState(""),
    [code, setCode] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null),
    [notice, setNotice] = useState("");
  const [token] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get("invite") ?? "",
  );
  useEffect(() => {
    if (token) history.replaceState(null, "", location.pathname);
  }, [token]);
  async function send() {
    setBusy(true);
    setError(null);
    try {
      const r = await api("/auth/request-otp", {
        method: "POST",
        body: JSON.stringify({
          phone,
          purpose: mode === "login" ? "login" : "application",
        }),
      });
      setChallenge(r.challengeId);
      setNotice(
        "If eligible, a verification code has been sent. It expires in five minutes.",
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") signedIn(await verify(challenge, code));
      else if (mode === "invite") {
        await command("/invitations/accept", {
          token,
          challengeId: challenge,
          code,
        });
        setNotice("Invitation accepted. Request a new code to sign in.");
        setMode("login");
        setChallenge("");
        setCode("");
      } else {
        const f = new FormData(e.currentTarget);
        await command("/applications", {
          challengeId: challenge,
          code,
          application: {
            phone,
            ownerName: f.get("ownerName"),
            name: f.get("name"),
            licenseNumber: f.get("licenseNumber"),
            pharmacistRegistration: f.get("registration"),
            address: {
              street: f.get("street"),
              city: f.get("city"),
              state: f.get("state"),
              zipCode: f.get("zipCode"),
            },
            latitude: Number(f.get("latitude")),
            longitude: Number(f.get("longitude")),
            consent: f.get("consent") === "on",
          },
        });
        setMode("login");
        setChallenge("");
        setCode("");
        setNotice(
          "Application submitted for independent approval. Sign in to upload verification evidence and view status.",
        );
      }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <aside className="login-story">
        <Brand />
        <div>
          <span className="eyebrow">YOUR COUNTER. CONNECTED.</span>
          <h1>
            Careful decisions.
            <br />
            Confident dispensing.
          </h1>
          <p>
            One focused workspace for your store, your team and the people
            relying on you.
          </p>
          <div className="story-points">
            <span>
              <CheckCircle2 />
              Stock you can account for
            </span>
            <span>
              <FileCheck2 />
              Reviews that stay with the pharmacist
            </span>
            <span>
              <ShieldCheck />
              Access scoped to your pharmacy
            </span>
          </div>
        </div>
        <small>Amicure Pharma · Partner pharmacy portal</small>
      </aside>
      <section className="login-content">
        <div className="login-card">
          <span className="eyebrow">PARTNER ACCESS</span>
          <h2>
            {mode === "login"
              ? "Welcome to your workspace."
              : mode === "invite"
                ? "Join your store team."
                : "Bring your pharmacy onboard."}
          </h2>
          <p>
            {mode === "apply"
              ? "Submit your store details. Approval is required before operations begin."
              : "Verify your registered mobile number to continue."}
          </p>
          <div className="login-tabs">
            <button
              aria-pressed={mode === "login"}
              onClick={() => {
                setMode("login");
                setChallenge("");
                setNotice("");
              }}
            >
              Sign in
            </button>
            <button
              aria-pressed={mode === "apply"}
              onClick={() => {
                setMode("apply");
                setChallenge("");
                setNotice("");
              }}
            >
              Apply as a partner
            </button>
          </div>
          {notice && (
            <div role="status" className="notice">
              {notice}
            </div>
          )}
          <Field label="Mobile number" hint="Indian number including +91.">
            <input
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setChallenge("");
              }}
              type="tel"
              autoComplete="tel"
              placeholder="+91…"
              pattern="\+91[6-9][0-9]{9}"
            />
          </Field>
          <button
            type="button"
            className="button"
            disabled={busy || !/^\+91[6-9]\d{9}$/.test(phone)}
            onClick={send}
          >
            {challenge
              ? "Resend code (after 60 seconds)"
              : "Send verification code"}
          </button>
          <ActionForm
            busy={busy}
            disabled={!challenge}
            error={error}
            onSubmit={submit}
            submit={
              mode === "login"
                ? "Verify & sign in"
                : mode === "invite"
                  ? "Accept invitation"
                  : "Submit application"
            }
          >
            <Field label="Verification code">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
              />
            </Field>
            {mode === "apply" && (
              <>
                <div className="form-grid">
                  <Field label="Store name">
                    <input name="name" minLength={2} maxLength={120} required />
                  </Field>
                  <Field label="Owner name">
                    <input
                      name="ownerName"
                      minLength={2}
                      maxLength={80}
                      required
                    />
                  </Field>
                  <Field label="Drug licence number">
                    <input
                      name="licenseNumber"
                      minLength={3}
                      maxLength={80}
                      required
                    />
                  </Field>
                  <Field label="Pharmacist registration (if applicable)">
                    <input name="registration" maxLength={100} />
                  </Field>
                </div>
                <Field label="Store street address">
                  <input name="street" minLength={5} maxLength={200} required />
                </Field>
                <div className="form-grid">
                  <Field label="City">
                    <input name="city" required />
                  </Field>
                  <Field label="State">
                    <input name="state" required />
                  </Field>
                  <Field label="PIN code">
                    <input name="zipCode" pattern="[0-9]{6}" required />
                  </Field>
                  <Field label="Latitude">
                    <input
                      name="latitude"
                      type="number"
                      min="-90"
                      max="90"
                      step="any"
                      required
                    />
                  </Field>
                  <Field label="Longitude">
                    <input
                      name="longitude"
                      type="number"
                      min="-180"
                      max="180"
                      step="any"
                      required
                    />
                  </Field>
                </div>
                <label className="checkbox">
                  <input name="consent" type="checkbox" required />I authorize
                  verification of these business details. This application does
                  not grant clinical permissions.
                </label>
              </>
            )}
          </ActionForm>
          <div className="login-footnote">
            <ShieldCheck size={18} />
            <span>
              Store staff and pharmacists have separate permissions. Clinical
              access requires independent credential approval.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
export function App() {
  const [account, setAccount] = useState<PharmacyIdentity | null>(null),
    [loading, setLoading] = useState(true),
    [menu, setMenu] = useState(false),
    [theme, setTheme] = useState(
      () => localStorage.getItem("amicure-pharmacy-theme") ?? "system",
    );
  const community=useCommunityStatus(account?.role==="pharmacist");
  const clinicalStatus = useClinicalStatus(
    account?.role === "pharmacist" && account.storeStatus === "active",
  );
  const navigation = clinicalStatus.data?.available
    ? [
        ...nav.slice(0, 3),
        {
          path: "/prescription-review",
          label: "Clinical workspace",
          icon: FileCheck2,
        },
        ...nav.slice(3),
      ]
    : nav;
  const location = useLocation();
  const pageName =
    clinicalTabs.find((t) => t.path === location.pathname)?.label ??
    nav.find((t) => t.path === location.pathname)?.label ??
    (location.pathname==="/community"?"Community queue":"Order detail");
  const client = useQueryClient();
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const set = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    set();
    localStorage.setItem("amicure-pharmacy-theme", theme);
    media.addEventListener("change", set);
    return () => media.removeEventListener("change", set);
  }, [theme]);
  useEffect(() => {
    setExpiryHandler(() => {
      setAccount(null);
      client.clear();
    });
    refresh()
      .then(setAccount)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [client]);
  useEffect(() => {
    setMenu(false);
    document.title = `${pageName} | Amicure Pharmacy`;
  }, [location.pathname, pageName]);
  async function signOut() {
    try {
      await logout();
    } finally {
      setAccount(null);
      client.clear();
    }
  }
  if (loading) return <Loading />;
  if (!account) return <SignIn signedIn={setAccount} />;
  const visible = [...navigation,...(community.data?.mode==="local_simulation"&&community.data.permissions.includes("community.review")?[{path:"/community",label:"Community queue",icon:ClipboardList}]:[])].filter(
    (n) =>
      (n.path !== "/team" || account.owner) &&
      (n.path !== "/prescriptions" || account.role === "pharmacist"),
  );
  return (
    <div className="shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <aside className={`sidebar ${menu ? "open" : ""}`}>
        <Brand />
        <div className="store-card">
          <span className="store-icon">
            <Store size={20} />
          </span>
          <div>
            <strong>{account.storeName}</strong>
            <small>
              {account.storeStatus === "active"
                ? "Approved partner"
                : "Approval pending"}
            </small>
          </div>
        </div>
        <span className="nav-label">DAILY OPERATIONS</span>
        <nav aria-label="Workspace navigation">
          {visible.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path} end={path === "/"}>
              <Icon size={19} />
              <span>{label}</span>
              {path === "/" && <ChevronRight size={15} />}
            </NavLink>
          ))}
        </nav>
        <div className="scope-note">
          <ShieldCheck size={20} />
          <strong>Your store. Your scope.</strong>
          <p>
            Clinical reviews stay with approved pharmacists. Delivery remains
            with the assigned partner.
          </p>
        </div>
        <div className="account-card">
          <span className="avatar">{account.name.slice(0, 1)}</span>
          <div>
            <strong>{account.name}</strong>
            <small>
              {account.role === "pharmacist"
                ? "Registered pharmacist"
                : "Store staff"}
            </small>
          </div>
          <button
            aria-label="Sign out"
            className="icon-button"
            onClick={signOut}
          >
            <LogOut size={18} />
          </button>
        </div>
      </aside>
      {menu && (
        <button
          className="shade"
          aria-label="Close navigation"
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
              <Menu />
            </button>
            <span>Pharmacy</span>
            <ChevronRight size={14} />
            <strong>{pageName}</strong>
          </div>
          <div>
            <span className="scope-chip">
              <span />
              Store-scoped access
            </span>
            <label className="theme-select">
              <span className="sr-only">Color theme</span>
              {theme === "dark" ? (
                <Moon size={16} />
              ) : theme === "light" ? (
                <Sun size={16} />
              ) : (
                <Monitor size={16} />
              )}
              <select
                aria-label="Color theme"
                value={theme}
                onChange={(e) => setTheme(e.target.value)}
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </div>
        </header>
        <main id="main">
          {account.storeStatus !== "active" ? (
            <Application account={account} />
          ) : (
            <Routes>
              <Route path="/" element={<Overview account={account} />} />
              <Route path="/community" element={<CommunityQueue/>}/>
              <Route path="/orders/*" element={<Orders account={account} />} />
              <Route
                path="/prescriptions/*"
                element={
                  account.role === "pharmacist" ? (
                    <Orders account={account} review />
                  ) : (
                    <Navigate to="/" replace />
                  )
                }
              />
              {clinicalTabs.map((t) => (
                <Route
                  key={t.path}
                  path={t.path}
                  element={
                    account.role === "pharmacist" ? (
                      <Clinical path={t.path} />
                    ) : (
                      <Navigate to="/" replace />
                    )
                  }
                />
              ))}
              <Route path="/inventory" element={<Inventory />} />
              <Route
                path="/team"
                element={account.owner ? <Team /> : <Navigate to="/" replace />}
              />
              <Route path="/history" element={<History />} />
              <Route path="/operations" element={<Operations />} />
              <Route
                path="/application"
                element={<Application account={account} />}
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </main>
        <footer>
          <span>Amicure Pharma · Pharmacy operations</span>
          <NavLink to="/operations">
            Connection & service readiness
            <ArrowUpRight size={13} />
          </NavLink>
        </footer>
      </div>
    </div>
  );
}
