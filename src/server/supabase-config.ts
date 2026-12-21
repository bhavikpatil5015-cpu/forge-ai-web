// Keep the server client and the public browser client bound to the same
// independent web project. Only explicit loopback endpoints can override it
// for a local Supabase environment. Never forward a web secret to another host.
export function serverConfig() {
  const local = process.env.SUPABASE_URL;
  const localKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (
    local &&
    localKey &&
    /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(local) &&
    /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(process.env.APP_ORIGIN ?? "")
  ) {
    return { url: local, key: localKey, local: true };
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (
    url !== "https://xmcbdyslpsnjkkqphpvx.supabase.co" ||
    !key?.startsWith("sb_publishable_")
  )
    return null;
  return { url, key, local: false };
}
