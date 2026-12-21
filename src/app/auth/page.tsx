"use client";
import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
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
    params.has("error")
      ? "This link is invalid or expired. Try signing in again."
      : "",
  );
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(action: string, fields?: FormData) {
    if (busy) return;
    setBusy(true);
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
      } else setMessage(result.message || result.error || "Please try again.");
    } catch {
      setMessage("Unable to reach sign-in. Check your connection.");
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
