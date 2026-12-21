import { connection } from "next/server";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { identity } from "@/server/auth";
import { admin } from "@/server/security";
import { Dashboard } from "./dashboard";
async function Authorized() {
  await connection();
  const session = await identity().catch(() => null);
  if (!session || !admin(session.id)) notFound();
  return <Dashboard user={session.id} />;
}
export default function Page() {
  return (
    <Suspense>
      <Authorized />
    </Suspense>
  );
}
