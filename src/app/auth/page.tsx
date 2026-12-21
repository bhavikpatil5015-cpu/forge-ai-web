"use client";
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
function errorMessage(code: string | null) {
  if (code === "cancelled")
    return "Google sign-in was cancelled. You can try again or use email.";
  if (code === "oauth")
    return "Google sign-in could not be completed. Please try again.";
  return "This link is invalid or expired. Try signing in again.";
}
function AuthContent() {
  const params = useSearchParams();
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(
    params.get("mode") === "reset"
      ? "reset"
      : params.get("mode") === "register"
        ? "register"
        : "login",
  );
  const [message, setMessage] = useState(
    params.has("error") ? errorMessage(params.get("error")) : "",
  );
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  async function submit(action: string, fields?: FormData) {
    if (busy) return;
    setBusy(true);
    if (action === "google") setOauthBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ...(fields ? Object.fromEntries(fields) : {}),
        }),
      });
      const result = await response.json();
      if (result.url) {
        if (
          result.url === "/workspace" &&
          typeof BroadcastChannel !== "undefined"
        ) {
          const channel = new BroadcastChannel("forge-web-auth");
          channel.postMessage("changed");
          channel.close();
        }
        window.location.assign(result.url);
      } else {
        setMessage(result.message || result.error || "Please try again.");
        setOauthBusy(false);
      }
    } catch {
      setMessage("Unable to reach sign-in. Check your connection.");
      setOauthBusy(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-wrap">
      <aside className="auth-panel">
        <Link href="/" className="logo">
          <span className="mark">✦</span>Forge AI
        </Link>
        <div>
          <span className="eyebrow">A space for what&apos;s next</span>
          <h1>Bring your best thinking together.</h1>
          <p style={{ color: "#bcb7c4", lineHeight: 1.7 }}>
            One place to explore ideas, shape plans, and move meaningful work
            forward.
          </p>
        </div>
        <small>© 2026 Forge AI</small>
      </aside>
      <main className="auth-main">
        <div className="auth-box">
          <Link href="/" className="logo" style={{ marginBottom: 40 }}>
            <span className="mark">✦</span>Forge AI
          </Link>
          <h2>
            {mode === "register"
              ? "Create your account"
              : mode === "reset"
                ? "Choose a new password"
                : mode === "forgot"
                  ? "Reset your password"
                  : "Welcome back"}
          </h2>
          <p className="muted">
            {mode === "forgot"
              ? "Enter your email to request a recovery link."
              : "Your workspace is ready when you are."}
          </p>
          {(mode === "login" || mode === "register") && (
            <>
              <Button
                type="button"
                variant="outline"
                className="google-btn"
                disabled={busy || oauthBusy}
                onClick={() => void submit("google")}
              >
                <GoogleLogo />
                {oauthBusy ? "Redirecting to Google…" : "Continue with Google"}
              </Button>
              <div className="divider">or continue with email</div>
            </>
          )}
          <form
            key={mode}
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(mode, new FormData(e.currentTarget));
            }}
          >
            {mode === "register" && (
              <label>
                Full name
                <input
                  className="field"
                  name="name"
                  placeholder="Your full name"
                  autoComplete="name"
                  maxLength={100}
                  required
                />
              </label>
            )}
            {mode !== "reset" && (
              <label>
                Email address
                <input
                  name="email"
                  autoComplete="email"
                  type="email"
                  className="field"
                  placeholder="you@example.com"
                  required
                />
              </label>
            )}
            {mode !== "forgot" && (
              <label>
                Password
                <span className="password-field">
                  <input
                    name="password"
                    autoComplete={
                      mode === "login" ? "current-password" : "new-password"
                    }
                    maxLength={256}
                    type={showPassword ? "text" : "password"}
                    className="field"
                    minLength={8}
                    placeholder="At least 8 characters"
                    required
                  />
                  <button
                    type="button"
                    className="iconbtn password-toggle"
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </span>
              </label>
            )}
            {mode === "login" && (
              <button
                type="button"
                className="iconbtn"
                style={{
                  justifySelf: "end",
                  fontSize: 12,
                  color: "var(--purple)",
                }}
                onClick={() => {
                  setMode("forgot");
                  setMessage("");
                }}
              >
                Forgot password?
              </button>
            )}
            <Button disabled={busy} type="submit">
              {mode === "reset"
                ? "Save password"
                : mode === "register"
                  ? "Create account"
                  : mode === "forgot"
                    ? "Send reset link"
                    : "Sign in"}
              <ArrowRight size={16} />
            </Button>
          </form>
          {message && (
            <p
              role="status"
              className="auth-note"
              style={{
                background: "var(--soft)",
                padding: 12,
                borderRadius: 8,
              }}
            >
              {message}
            </p>
          )}
          <p style={{ fontSize: 13, marginTop: 23 }}>
            {mode === "register"
              ? "Already have an account? "
              : mode === "forgot"
                ? "Remember your password? "
                : "New to Forge AI? "}
            <button
              className="iconbtn"
              style={{ color: "var(--purple)", padding: 0 }}
              onClick={() => {
                setShowPassword(false);
                setMode(mode === "login" ? "register" : "login");
                setMessage("");
              }}
            >
              {mode === "login" ? "Create account" : "Sign in"}
            </button>
          </p>
          <p className="auth-note">
            Only use recovery and verification links you requested.
          </p>
        </div>
      </main>
    </div>
  );
}
export default function AuthPage() {
  return (
    <Suspense>
      <AuthContent />
    </Suspense>
  );
}
