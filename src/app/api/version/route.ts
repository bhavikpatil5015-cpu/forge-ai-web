import { NextResponse } from "next/server";
import { VERSION_HEADERS, versionPayload } from "@/lib/version";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const expected = new URL(req.url).searchParams.get("expect");
  return NextResponse.json(versionPayload(expected), {
    headers: VERSION_HEADERS,
  });
}
