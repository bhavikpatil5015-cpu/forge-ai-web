// Loopback-only fixture. The production app has no test bypass.
// Only Auth HTTP is stubbed. Workspace RPCs run against the migration.
import { PGlite } from "@electric-sql/pglite";
import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
export async function startFixture(port = 3456) {
  const db = new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
create schema auth;create schema storage;create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$select current_setting('test.uid',true)::uuid$$;
grant usage on schema auth to authenticated;
create table storage.buckets(id text,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
create table storage.objects(bucket_id text,name text);`);
  for (const file of readdirSync("supabase/migrations").sort())
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  const accounts = new Map(),
    tokens = new Map();
  const encode = (data) =>
    Buffer.from(JSON.stringify(data)).toString("base64url");
  const service = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    const send = (data, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const data = JSON.parse(Buffer.concat(chunks).toString() || "{}");
      const token = req.headers.authorization?.slice(7);
      if (path === "/auth/v1/token") {
        if (data.password !== "fixture-only")
          return send({ message: "Invalid login" }, 400);
        if (!accounts.has(data.email)) {
          const id = crypto.randomUUID();
          await db.query("insert into auth.users values($1)", [id]);
          accounts.set(data.email, {
            id,
            email: data.email,
            user_metadata: {},
            app_metadata: {},
            aud: "authenticated",
            role: "authenticated",
            email_confirmed_at: new Date().toISOString(),
            last_sign_in_at: new Date().toISOString(),
          });
        }
        const user = accounts.get(data.email);
        const access_token =
          encode({ alg: "HS256", typ: "JWT" }) +
          "." +
          encode({
            sub: user.id,
            exp: Math.floor(Date.now() / 1000) + 3600,
            role: "authenticated",
          }) +
          "." +
          encode("fixture");
        tokens.set(access_token, user);
        return send({
          user,
          access_token,
          token_type: "bearer",
          expires_in: 3600,
          refresh_token: crypto.randomUUID(),
        });
      }
      if (path === "/auth/v1/user")
        return tokens.has(token) ? send(tokens.get(token)) : send({}, 401);
      if (path === "/auth/v1/logout") {
        tokens.delete(token);
        return send({});
      }
      if (
        path === "/rest/v1/rpc/forge_read" ||
        path === "/rest/v1/rpc/forge_save_own"
      ) {
        const owner = tokens.get(token);
        if (!owner) return send({}, 401);
        const value = await db.transaction(async (tx) => {
          await tx.exec("set local role authenticated");
          await tx.query("select set_config('test.uid',$1,true)", [owner.id]);
          const result = path.endsWith("forge_read")
            ? await tx.query("select forge_read($1,$2) as value", [
                data.u,
                data.known,
              ])
            : await tx.query("select forge_save_own($1,$2,$3) as value", [
                data.expected,
                JSON.stringify(data.value),
                data.importing,
              ]);
          return result.rows[0].value;
        });
        return send(value);
      }
      if (path.startsWith("/rest/v1/rpc/"))
        return send({ message: "Unknown fixture RPC" }, 404);
      if (path.startsWith("/rest/v1/")) return send([]);
      return send({}, 404);
    } catch (err) {
      console.error(err.message);
      send({}, 500);
    }
  });
  service.listen(0, "127.0.0.1");
  await once(service, "listening");
  const baseURL = "http://127.0.0.1:" + port;
  const child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "start",
      "-p",
      String(port),
      "-H",
      "127.0.0.1",
    ],
    {
      env: {
        ...process.env,
        APP_ORIGIN: baseURL,
        SUPABASE_URL: "http://127.0.0.1:" + service.address().port,
        SUPABASE_SECRET_KEY: "test-only",
        SUPABASE_PUBLISHABLE_KEY: "test-public",
        FORGE_ADMIN_IDS: "",
        KADO_API_KEY: "",
        TAVILY_API_KEY: "",
        ORIVELO_BROWSER_FREE: "",
        FORGE_AI_URL: "",
        FORGE_AI_MODEL: "",
        FORGE_AI_TOKEN: "",
      },
      stdio: "inherit",
    },
  );
  const stop = async () => {
    child.kill();
    service.close();
    service.closeAllConnections();
    await db.close();
  };
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) break;
    if (
      await fetch(baseURL)
        .then((r) => r.ok)
        .catch(() => false)
    )
      return { baseURL, stop, accounts };
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  await stop();
  throw Error("Unable to start isolated Next test server");
}
