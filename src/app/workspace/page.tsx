import { connection } from "next/server";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { identity } from "@/server/auth";
import { admin } from "@/server/security";
import { Workspace } from "@/components/workspace/layout";
async function Protected() {
  await connection();
  const session = await identity().catch(() => null);
  if (!session) redirect("/auth");
  return (
    <Workspace
      key={session.id}
      userId={session.id}
      isAdmin={admin(session.id)}
      email={session.profile.email}
      avatarUrl={session.profile.avatarUrl}
    />
  );
}
export default function Page() {
  return (
    <Suspense fallback={<p className="auth-note">Checking session…</p>}>
      <Protected />
    </Suspense>
  );
}
