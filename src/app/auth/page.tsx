import { connection } from "next/server";
import { redirect } from "next/navigation";
import { identity } from "@/server/auth";
import { AuthClient } from "./auth-client";

export default async function AuthPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  const isReset = params.mode === "reset";
  const hasError = params.error !== undefined;
  if (!isReset && !hasError) {
    const session = await identity().catch(() => null);
    if (session) redirect("/workspace");
  }
  return <AuthClient />;
}
