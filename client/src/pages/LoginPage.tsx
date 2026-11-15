/**
 * Login Page — V1-105
 *
 * Phone number input → OTP verification flow.
 * Features:
 * - Immersive aura background (green gradient orbs, motion-safe, film grain)
 * - Glass card with sheen, brand logo spotlight and trust footer
 * - Auto-advancing 6-digit OTP boxes with paste support + dev autofill
 * - 60s resend countdown, lockout message, inline validation errors
 * - All auth calls go through `apiClient`, which never crashes on empty bodies
 * - Accessible (aria-live, 44px targets, focus rings)
 */

import { useState, useRef, useCallback, useEffect } from "react";
import type { KeyboardEvent, ClipboardEvent } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  KeyRound,
  Lock,
  Phone,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { useAuthStore } from "@/store/auth.store";
import type { AuthUser } from "@/store/auth.store";
import { apiClient, tokenStorage } from "@/api/client";
import { STRINGS } from "@/constants/strings";
import { cn, getErrorMessage } from "@/lib/utils";
import { getRoleDashboard } from "@/components/RoleGuard";

// ─── API helpers ─────────────────────────────────────────────────────────────

interface RequestOtpResponse {
  success: boolean;
  devOtp?: string;
}

interface VerifyOtpResponse {
  success: boolean;
  accessToken: string;
  user: AuthUser;
  devOtp?: string;
}

async function requestOtp(phone: string): Promise<RequestOtpResponse> {
  return apiClient.post<RequestOtpResponse>(
    "/api/v1/auth/request-otp",
    { phone: `+91${phone}` },
    { skipAuth: true },
  );
}

async function verifyOtp(
  phone: string,
  otp: string,
): Promise<VerifyOtpResponse> {
  return apiClient.post<VerifyOtpResponse>(
    "/api/v1/auth/verify-otp",
    { phone: `+91${phone}`, otp },
    { skipAuth: true },
  );
}

// ─── Aura Background ─────────────────────────────────────────────────────────

function AuraBackground() {
  return (
    <div
      className="absolute inset-0 overflow-hidden pointer-events-none"
      aria-hidden="true"
    >
      {/* Deep immersive gradient base */}
      <div className="login-aura-base absolute inset-0" />

      {/* Floating Aura Blobs — large and soft */}
      <motion.div
        animate={{
          scale: [1, 1.1, 1],
          x: [0, 20, 0],
          y: [0, -20, 0],
        }}
        transition={{
          duration: 15,
          repeat: Infinity,
          ease: "easeInOut",
        }}
        className="absolute -top-[10%] -left-[10%] w-[60vw] h-[60vw] max-w-[600px] rounded-full opacity-40 blur-[100px]"
        style={{
          background:
            "radial-gradient(circle, hsl(152, 54%, 23%) 0%, transparent 70%)",
        }}
      />

      <motion.div
        animate={{
          scale: [1, 1.2, 1],
          x: [0, -30, 0],
          y: [0, 30, 0],
        }}
        transition={{
          duration: 18,
          repeat: Infinity,
          ease: "easeInOut",
          delay: 2,
        }}
        className="absolute bottom-[5%] -right-[5%] w-[50vw] h-[50vw] max-w-[500px] rounded-full opacity-30 blur-[80px]"
        style={{
          background:
            "radial-gradient(circle, hsl(123, 33%, 40%) 0%, transparent 70%)",
        }}
      />

      <motion.div
        animate={{
          scale: [1, 1.15, 1],
          x: [0, 40, 0],
          y: [0, 40, 0],
        }}
        transition={{
          duration: 20,
          repeat: Infinity,
          ease: "easeInOut",
          delay: 4,
        }}
        className="absolute top-[30%] left-[20%] w-[40vw] h-[40vw] max-w-[400px] rounded-full opacity-20 blur-[120px]"
        style={{
          background:
            "radial-gradient(circle, hsl(133, 26%, 35%) 0%, transparent 70%)",
        }}
      />

      {/* Film grain noise overlay */}
      <div className="hero-noise absolute inset-0 opacity-[0.05]" />
    </div>
  );
}

// ─── OTP Input ────────────────────────────────────────────────────────────────

interface OtpInputProps {
  value: string[];
  onChange: (value: string[]) => void;
  hasError?: boolean;
  disabled?: boolean;
}

function OtpInput({ value, onChange, hasError, disabled }: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);

  const focusAt = (index: number) => {
    refs.current[index]?.focus();
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !value[index] && index > 0) {
      focusAt(index - 1);
    }
    if (e.key === "ArrowLeft" && index > 0) focusAt(index - 1);
    if (e.key === "ArrowRight" && index < 5) focusAt(index + 1);
  };

  const handleChange = (index: number, raw: string) => {
    // Accept only digits
    const digit = raw.replace(/\D/g, "").slice(-1);
    const next = [...value];
    next[index] = digit;
    onChange(next);
    if (digit && index < 5) {
      focusAt(index + 1);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (text.length === 0) return;
    const next: string[] = ["", "", "", "", "", ""];
    text.split("").forEach((c, i) => {
      next[i] = c;
    });
    onChange(next);
    // Focus the last filled digit or position 5
    const lastIndex = Math.min(text.length, 5);
    setTimeout(() => focusAt(lastIndex), 10);
  };

  return (
    <div
      className="flex justify-center gap-1.5 sm:gap-2"
      role="group"
      aria-label="One-time password input"
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          id={`otp-digit-${i}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={1}
          value={value[i] ?? ""}
          disabled={disabled}
          aria-label={`Digit ${i + 1} of 6`}
          autoComplete={i === 0 ? "one-time-code" : "off"}
          className={cn(
            "otp-digit",
            value[i] ? "filled" : "",
            hasError ? "error" : "",
          )}
          onKeyDown={(e) => handleKeyDown(i, e)}
          onChange={(e) => handleChange(i, e.target.value)}
          onPaste={handlePaste}
          onFocus={(e) => e.target.select()}
        />
      ))}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

type Step = "phone" | "otp";

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setAuth } = useAuthStore();

  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [otpDigits, setOtpDigits] = useState<string[]>(Array(6).fill(""));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devOtp, setDevOtp] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [resendCountdown, setResendCountdown] = useState(0);
  const phoneInputRef = useRef<HTMLInputElement>(null);

  // Start resend countdown
  const startCountdown = useCallback(() => {
    setResendCountdown(60);
    const interval = setInterval(() => {
      setResendCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  // Auto-focus phone on mount
  useEffect(() => {
    phoneInputRef.current?.focus();
  }, []);

  // Handle phone submission
  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!phone || phone.length < 10) {
      setError("Please enter a valid 10-digit mobile number");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const result = await requestOtp(phone);
      setDevOtp(result.devOtp ?? null);
      setStep("otp");
      startCountdown();
    } catch (err) {
      const msg = getErrorMessage(err);
      if (
        msg.toLowerCase().includes("rate") ||
        msg.toLowerCase().includes("too many request")
      ) {
        setError(STRINGS.AUTH_RATE_LIMITED);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Handle OTP verification
  const handleVerifyOtp = async (digits?: string[]) => {
    const otp = (digits ?? otpDigits).join("");
    if (otp.length < 6) return;

    setLoading(true);
    setError(null);

    try {
      const result = await verifyOtp(phone, otp);
      tokenStorage.setToken(result.accessToken);
      setAuth(result.user, result.accessToken);

      // Navigate to intended destination or role dashboard
      const state = location.state as { from?: { pathname?: string } } | null;
      const from = state?.from?.pathname;
      const destination = from ?? getRoleDashboard(result.user.role);
      navigate(destination, { replace: true });
    } catch (err) {
      const msg = getErrorMessage(err);
      setOtpDigits(Array(6).fill(""));

      if (msg.toLowerCase().includes("lock")) {
        setError("Too many attempts. Try again in 15 minutes.");
      } else if (msg.toLowerCase().includes("expired")) {
        setError(STRINGS.AUTH_EXPIRED_OTP);
      } else if (msg.toLowerCase().includes("incorrect")) {
        setError(STRINGS.AUTH_INVALID_OTP);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  // Auto-submit when all 6 digits entered
  const handleOtpChange = (digits: string[]) => {
    setOtpDigits(digits);
    setError(null);
    if (digits.every(Boolean) && digits.join("").length === 6) {
      void handleVerifyOtp(digits);
    }
  };

  const handleResend = async () => {
    if (resendCountdown > 0) return;
    setOtpDigits(Array(6).fill(""));
    setError(null);
    setLoading(true);
    try {
      const result = await requestOtp(phone);
      setDevOtp(result.devOtp ?? null);
      startCountdown();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyDevOtp = async () => {
    if (!devOtp) return;
    try {
      await navigator.clipboard.writeText(devOtp);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setError("Clipboard access is unavailable. Select the code to copy it.");
    }
  };

  const handleAutofillDevOtp = () => {
    if (!devOtp) return;
    const digits = devOtp.slice(0, 6).split("");
    setOtpDigits(digits);
    void handleVerifyOtp(digits);
  };

  const phoneValid = /^[6-9]\d{9}$/.test(phone);

  return (
    <div className="login-shell relative flex min-h-[100dvh] items-center justify-center overflow-hidden bg-background px-4 py-8 sm:py-12">
      <AuraBackground />

      <div className="relative z-10 w-full max-w-lg">
        <motion.div
          layout
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="login-panel glass-card relative overflow-hidden p-7 sm:p-12"
          style={{ backdropFilter: "blur(32px) saturate(140%)" }}
        >
          {/* Subtle sheen animation */}
          <motion.div
            animate={{
              x: ["-100%", "200%"],
            }}
            transition={{
              duration: 3,
              repeat: Infinity,
              ease: "linear",
              repeatDelay: 4,
            }}
            className="absolute top-0 left-0 w-1/2 h-full bg-gradient-to-r from-transparent via-white/5 to-transparent skew-x-[-20deg] pointer-events-none"
          />

          {/* Header Spotlight */}
          <div className="mb-8 flex flex-col items-center">
            <div className="relative mb-3">
              <div className="absolute inset-0 blur-2xl bg-primary/30 rounded-full scale-150" />
              <BrandLogo
                size="xl"
                variant="full"
                glow
                className="relative z-10"
              />
            </div>
            <p className="text-xs font-medium tracking-wide text-muted-foreground">
              Trusted care, delivered locally
            </p>
          </div>

          <AnimatePresence mode="wait">
            {step === "phone" ? (
              <motion.div
                key="phone-step"
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                transition={{ duration: 0.3 }}
              >
                <div className="text-center mb-8">
                  <h1 className="font-heading text-3xl font-bold text-white mb-2 tracking-tight">
                    {STRINGS.AUTH_LOGIN_TITLE}
                  </h1>
                  <p className="text-sm text-white/50 leading-relaxed">
                    {STRINGS.AUTH_LOGIN_SUBTITLE}
                  </p>
                </div>

                <form onSubmit={handleSendOtp} noValidate className="space-y-6">
                  <div>
                    <label
                      htmlFor="login-phone"
                      className="block text-xs font-semibold uppercase tracking-wider text-white/60 mb-3"
                    >
                      {STRINGS.AUTH_PHONE_LABEL}
                    </label>
                    <div className="flex items-center gap-3">
                      <div className="flex items-center gap-2 px-4 py-3.5 rounded-2xl border border-white/10 bg-white/5 text-white text-sm font-bold shadow-inner">
                        <span role="img" aria-label="India flag">
                          🇮🇳
                        </span>
                        <span className="text-white/80">+91</span>
                      </div>
                      <div className="relative flex-1">
                        <input
                          ref={phoneInputRef}
                          id="login-phone"
                          type="tel"
                          inputMode="numeric"
                          pattern="[6-9][0-9]{9}"
                          maxLength={10}
                          value={phone}
                          onChange={(e) => {
                            setPhone(
                              e.target.value.replace(/\D/g, "").slice(0, 10),
                            );
                            setError(null);
                          }}
                          placeholder={STRINGS.AUTH_PHONE_PLACEHOLDER}
                          className={cn(
                            "w-full px-5 py-3.5 rounded-2xl text-base font-medium transition-all duration-300",
                            "bg-white/5 border border-white/10 text-white placeholder:text-white/20",
                            "focus:outline-none focus:border-primary/50 focus:ring-4 focus:ring-primary/10",
                            error ? "border-red-500/50 bg-red-500/5" : "",
                          )}
                        />
                        <Phone className="absolute right-4 top-1/2 -translate-y-1/2 h-4 w-4 text-white/20" />
                      </div>
                    </div>
                  </div>

                  {error && (
                    <motion.p
                      initial={{ opacity: 0, y: -10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="text-xs text-red-400 flex items-center gap-2 px-2"
                    >
                      <AlertCircle className="h-3 w-3" />
                      {error}
                    </motion.p>
                  )}

                  <button
                    type="submit"
                    disabled={loading || !phoneValid}
                    className={cn(
                      "group relative w-full py-4 rounded-2xl font-bold text-sm overflow-hidden transition-all duration-300",
                      "bg-primary text-primary-foreground shadow-[0_8px_20px_-6px_rgba(27,94,59,0.5)]",
                      "hover:shadow-[0_12px_24px_-8px_rgba(27,94,59,0.6)] hover:-translate-y-0.5",
                      "active:translate-y-0 active:scale-[0.98]",
                      "disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none",
                    )}
                  >
                    <div className="relative z-10 flex items-center justify-center gap-2">
                      {loading ? (
                        <>
                          <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          <span>{STRINGS.AUTH_SENDING}</span>
                        </>
                      ) : (
                        <>
                          <span>{STRINGS.AUTH_SEND_OTP}</span>
                          <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                        </>
                      )}
                    </div>
                  </button>
                </form>
              </motion.div>
            ) : (
              <motion.div
                key="otp-step"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.3 }}
              >
                <div className="text-center mb-8">
                  <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-primary/20 text-primary mb-4">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <h1 className="font-heading text-3xl font-bold text-white mb-2 tracking-tight">
                    Verify Identity
                  </h1>
                  <p className="text-sm text-white/50 leading-relaxed">
                    {STRINGS.AUTH_OTP_SUBTITLE(phone)}
                  </p>
                </div>

                {devOtp && import.meta.env.DEV && (
                  <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-center">
                    <p className="text-[10px] uppercase tracking-widest text-amber-500/60 font-bold mb-1">
                      Developer Bypass
                    </p>
                    <code className="text-lg text-amber-400 font-mono tracking-[0.3em] font-bold">
                      {devOtp}
                    </code>
                    <div className="mt-3 flex justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyDevOtp()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/20 px-3 py-1.5 text-xs text-amber-300 hover:bg-amber-500/10"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copied ? "Copied" : "Copy code"}
                      </button>
                      <button
                        type="button"
                        onClick={handleAutofillDevOtp}
                        disabled={loading}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/20 px-3 py-1.5 text-xs text-amber-300 hover:bg-amber-500/10 disabled:opacity-50"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Verify code
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-8">
                  <OtpInput
                    value={otpDigits}
                    onChange={handleOtpChange}
                    hasError={!!error}
                    disabled={loading}
                  />

                  {error && (
                    <p className="text-xs text-red-400 text-center flex items-center justify-center gap-2">
                      <AlertCircle className="h-3 w-3" />
                      {error}
                    </p>
                  )}

                  <div className="flex flex-col gap-4 pt-2">
                    <button
                      onClick={() => handleVerifyOtp()}
                      disabled={loading || otpDigits.join("").length < 6}
                      className={cn(
                        "w-full py-4 rounded-2xl font-bold text-sm transition-all duration-300",
                        "bg-primary text-primary-foreground shadow-lg",
                        "hover:shadow-primary/20 hover:-translate-y-0.5 active:scale-[0.98]",
                        "disabled:opacity-50 disabled:transform-none",
                      )}
                    >
                      {loading ? (
                        <div className="flex items-center justify-center gap-2">
                          <div className="h-4 w-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          <span>{STRINGS.AUTH_VERIFYING}</span>
                        </div>
                      ) : (
                        STRINGS.AUTH_VERIFY_OTP
                      )}
                    </button>

                    <div className="flex items-center justify-between px-2">
                      <button
                        onClick={handleResend}
                        disabled={resendCountdown > 0 || loading}
                        className={cn(
                          "flex items-center gap-2 text-xs font-bold transition-colors",
                          resendCountdown > 0 || loading
                            ? "text-white/20 cursor-not-allowed"
                            : "text-primary hover:text-primary/80",
                        )}
                      >
                        <Timer className="h-3.5 w-3.5" />
                        {resendCountdown > 0
                          ? `Resend in ${resendCountdown}s`
                          : STRINGS.AUTH_RESEND_OTP}
                      </button>

                      <button
                        onClick={() => setStep("phone")}
                        className="flex items-center gap-1.5 text-xs font-bold text-white/40 hover:text-white/70 transition-colors"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        {STRINGS.AUTH_CHANGE_NUMBER}
                      </button>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>

        {/* Footer Clinical Safety Badges */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.8 }}
          className="mt-8 flex justify-center items-center gap-6"
        >
          <div
            className="flex items-center gap-2 opacity-40 grayscale hover:opacity-100 hover:grayscale-0 transition-all duration-300 cursor-help"
            title="Licensed pharmacy partners"
          >
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <span className="text-[10px] font-bold text-white uppercase tracking-widest">
              Verified
            </span>
          </div>
          <div className="w-px h-3 bg-white/10" />
          <div
            className="flex items-center gap-2 opacity-40 grayscale hover:opacity-100 hover:grayscale-0 transition-all duration-300 cursor-help"
            title="Encrypted Sessions"
          >
            <Lock className="h-4 w-4 text-emerald-400" />
            <span className="text-[10px] font-bold text-white uppercase tracking-widest">
              Secure
            </span>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
