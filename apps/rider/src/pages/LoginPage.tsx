import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Loader2, ShieldCheck } from "lucide-react";
import { BrandLogo } from "../components/BrandLogo";
import { apiRequest, ApiError } from "../lib/api";
import { useAuthStore, type RiderProfile } from "../store/auth.store";

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);

  const [step, setStep] = useState<"phone" | "otp">("phone");
  const [phone, setPhone] = useState("");
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^[6-9]\d{9}$/.test(phone)) {
      setError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setLoading(true);
    try {
      await apiRequest("/auth/request-otp", {
        method: "POST",
        body: JSON.stringify({ phone }),
      });
      setStep("otp");
      setTimeout(() => inputRefs.current[0]?.focus(), 50);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to send OTP.");
    } finally {
      setLoading(false);
    }
  };

  const handleDigitChange = (idx: number, val: string) => {
    const clean = val.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[idx] = clean;
    setDigits(next);
    if (clean && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const otp = digits.join("");
    if (otp.length !== 6) {
      setError("Enter the 6-digit OTP.");
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<{ accessToken: string; rider: RiderProfile }>(
        "/auth/verify-otp",
        {
          method: "POST",
          body: JSON.stringify({ phone, otp }),
        }
      );
      setSession(data.accessToken, data.rider);
      navigate(data.rider.applicationSubmittedAt ? "/" : "/onboarding", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Invalid OTP.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-md login-panel p-6 sm:p-8 space-y-6 animate-fade-in">
        <div className="flex flex-col items-center text-center space-y-3">
          <BrandLogo size="lg" />
          <div>
            <h1 className="text-xl font-bold text-foreground">Delivery Partner Sign In</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Sign in with your registered mobile number
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-button bg-danger/10 border border-danger/20 px-4 py-3 text-xs font-medium text-danger"
          >
            {error}
          </div>
        )}

        {step === "phone" ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="rider-phone" className="block text-sm font-medium text-foreground">
                Mobile number
              </label>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center rounded-input border border-input bg-muted/50 px-3 py-3 text-sm font-mono text-muted-foreground">
                  +91
                </span>
                <input
                  id="rider-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                  placeholder="9876543210"
                  className="input-base font-mono"
                  required
                />
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full">
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Sending OTP...
                </>
              ) : (
                <>
                  Continue
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-5">
            <div className="space-y-2">
              {import.meta.env.DEV && (
                <div className="rounded-button bg-info/10 border border-info/25 px-3 py-2 text-xs text-info font-mono text-center">
                  Dev OTP: <span className="font-bold">123456</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-foreground">Enter 6-digit OTP</span>
                <button
                  type="button"
                  onClick={() => {
                    setStep("phone");
                    setDigits(["", "", "", "", "", ""]);
                    setError(null);
                  }}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Change number
                </button>
              </div>
              <div className="flex justify-between gap-2">
                {digits.map((d, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={1}
                    aria-label={`OTP digit ${idx + 1}`}
                    value={d}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    className="otp-digit"
                  />
                ))}
              </div>
            </div>

            <button type="submit" disabled={loading} className="btn-primary w-full">
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Verifying...
                </>
              ) : (
                "Verify & Sign In"
              )}
            </button>
          </form>
        )}

        <div className="flex items-center justify-center gap-2 pt-2 border-t border-border text-xs text-muted-foreground">
          <ShieldCheck className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
          <span>Isolated Delivery Partner session · Amicure Pharma</span>
        </div>
      </div>
    </div>
  );
};
