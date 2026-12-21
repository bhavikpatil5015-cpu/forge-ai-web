import { authClient } from "@/server/auth";
import { privateHeaders } from "@/server/security";
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams,
    code = params.get("code");
  let target = "/auth?error=link";
  try {
    if (
      code &&
      !(await (await authClient()).auth.exchangeCodeForSession(code)).error
    )
      target =
        params.get("recovery") === "1" ? "/auth?mode=reset" : "/workspace";
  } catch {}
  return new Response(null, {
    status: 303,
    headers: {
      ...privateHeaders,
      Location: target,
      "Referrer-Policy": "no-referrer",
    },
  });
}
