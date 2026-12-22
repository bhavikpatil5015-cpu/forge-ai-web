"use client";
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, CheckCircle2, Eye, EyeOff, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";

function GoogleLogo() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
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
  const [isError, setIsError] = useState(params.has("error"));
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);

  async function submit(action: string, fields?: FormData) {
    if (busy) return;
    setBusy(true);
    if (action === "google") setOauthBusy(true);
    setMessage("");
    setIsError(false);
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
        const text = result.message || result.error || "Please try again.";
        setMessage(text);
        setIsError(!response.ok || Boolean(result.error));
        setOauthBusy(false);
      }
    } catch {
      setMessage("Unable to reach sign-in. Check your connection.");
      setIsError(true);
      setOauthBusy(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <aside className="auth-panel">
        <Link href="/" className="logo" style={{ color: "#f4f4f5" }}>
          <span className="mark mark-accent" aria-hidden="true">
            F
          </span>
          Forge AI
        </Link>

        <div>
          <span className="eyebrow">Focused intelligence</span>
          <h1>Your calm workspace for thinking and planning.</h1>
          <p>
            One secure place for Assistant conversations, Agent planning, Dev
            Team briefs, and private research notes.
          </p>
          <div className="auth-panel-list">
            <div>
              <CheckCircle2 size={15} style={{ color: "#ff6b2b" }} />
              <span>Supabase SSR session security with PKCE</span>
            </div>
            <div>
              <CheckCircle2 size={15} style={{ color: "#ff6b2b" }} />
              <span>Per-user row-level isolation across all records</span>
            </div>
            <div>
              <CheckCircle2 size={15} style={{ color: "#ff6b2b" }} />
              <span>Export or delete your account anytime</span>
            </div>
          </div>
        </div>

        <small style={{ color: "#71717a", fontSize: 12 }}>
          © 2026 Forge AI · Verified access only
        </small>
      </aside>

      <main className="auth-main">
        <div className="auth-box">
          <Link href="/" className="logo" style={{ marginBottom: 28 }}>
            <span className="mark mark-accent" aria-hidden="true">
              F
            </span>
            Forge AI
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
          <p className="muted" style={{ margin: "0 0 6px", fontSize: 13.5 }}>
            {mode === "forgot"
              ? "Enter your verified email to request a recovery link."
              : mode === "reset"
                ? "Use at least 8 characters for your new password."
                : "Sign in to access your synced Forge AI workspace."}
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
            style={{ marginTop: mode === "forgot" || mode === "reset" ? 20 : 0 }}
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
                    onClick={() => setShowPassword((v) => !v)}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </span>
              </label>
            )}

            {mode === "login" && (
              <button
                type="button"
                className="btn-ghost"
                style={{
                  justifySelf: "end",
                  border: 0,
                  background: "transparent",
                  fontSize: 12.5,
                  color: "var(--accent)",
                  padding: 0,
                }}
                onClick={() => {
                  setMode("forgot");
                  setMessage("");
                  setIsError(false);
                }}
              >
                Forgot password?
              </button>
            )}

            <Button disabled={busy} variant="accent" type="submit">
              {busy && !oauthBusy
                ? "Please wait…"
                : mode === "reset"
                  ? "Save password"
                  : mode === "register"
                    ? "Create account"
                    : mode === "forgot"
                      ? "Send reset link"
                      : "Sign in"}
              <ArrowRight size={15} />
            </Button>
          </form>

          {message && (
            <p
              role={isError ? "alert" : "status"}
              className={`auth-status ${isError ? "is-error" : ""}`}
            >
              {message}
            </p>
          )}

          <p style={{ fontSize: 13, marginTop: 20 }} className="muted">
            {mode === "register"
              ? "Already have an account? "
              : mode === "forgot"
                ? "Remember your password? "
                : "New to Forge AI? "}
            <button
              type="button"
              style={{
                border: 0,
                background: "transparent",
                color: "var(--accent)",
                fontWeight: 500,
                padding: 0,
              }}
              onClick={() => {
                setShowPassword(false);
                setMode(mode === "login" ? "register" : "login");
                setMessage("");
                setIsError(false);
              }}
            >
              {mode === "login" ? "Create account" : "Sign in"}
            </button>
          </p>

          <p
            className="auth-note"
            style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 14 }}
          >
            <Lock size={12} aria-hidden="true" />
            <span>Only use verification and recovery links you requested.</span>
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
