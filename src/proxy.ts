import { serverConfig } from "@/server/supabase-config";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const settings = serverConfig();
  if (settings) {
    const client = createServerClient(settings.url, settings.key, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(items, headers) {
          for (const { name, value } of items) request.cookies.set(name, value);
          const previousHeaders = new Headers(response.headers);
          const previousCookies = response.cookies.getAll();
          response = NextResponse.next({ request });
          for (const [key, value] of previousHeaders.entries()) {
            if (key.toLowerCase() !== "set-cookie") {
              response.headers.set(key, value);
            }
          }
          for (const existing of previousCookies) {
            response.cookies.set(existing);
          }
          for (const { name, value, options } of items)
            response.cookies.set(name, value, {
              ...options,
              path: options?.path ?? "/",
              httpOnly: true,
              sameSite: "lax",
              secure: Boolean(process.env.APP_ORIGIN?.startsWith("https:")),
            });
          for (const [key, value] of Object.entries(headers))
            response.headers.set(key, value);
        },
      },
    });
    try {
      await client.auth.getClaims();
    } catch {
      /* Preserve existing cookies on transient refresh failures; page handles retry. */
    }
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export const config = {
  matcher: ["/workspace/:path*", "/admin/:path*", "/auth"],
};
