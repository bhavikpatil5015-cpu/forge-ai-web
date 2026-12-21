"use client";
import { createClient } from "@supabase/supabase-js";

// Auth is owned by the SSR routes. The browser keeps only the current user's
// temporary Realtime access token in memory, never a refresh token.
export function browserClient(accessToken: () => Promise<string | null>) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Supabase is not configured.");
  return createClient(url, key, { accessToken });
}
