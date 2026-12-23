import { z } from "zod";
import { bytes, Problem } from "./security.ts";
import { approved } from "./browser.ts";
import { Validator, type Schema } from "@cfworker/json-schema";
export const technicalInput = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("research"),
    query: z
      .string()
      .trim()
      .min(2)
      .max(180)
      .regex(/^[\w .@/-]+$/i)
      .refine(
        (q) =>
          !/password|secret|token|credential|bearer|api.?key|[\w-]{36}/i.test(
            q,
          ),
      ),
  }),
  z.strictObject({ op: z.literal("mcp_list") }),
  z.strictObject({
    op: z.literal("mcp_call"),
    name: z.string().regex(/^[\w.-]{1,64}$/),
    args: z.record(z.string(), z.json()),
    approved: z.literal(true),
  }),
]);
type Input = z.infer<typeof technicalInput>;
const limits = new Map<string, number[]>();
export function limit(user: string) {
  const now = Date.now(),
    times = (limits.get(user) ?? []).filter((t) => now - t < 60000);
  if (times.length >= 10) throw new Problem(429, "Retry after one minute");
  if (limits.size > 2000) limits.delete(limits.keys().next().value!);
  limits.set(user, [...times, now]);
}
const docs = [
  "https://react.dev/reference/react",
  "https://react.dev/blog/2024/04/25/react-19-upgrade-guide",
  "https://nextjs.org/docs/app/guides/upgrading/version-16",
  "https://nextjs.org/docs/app/getting-started/route-handlers",
  "https://docs.python.org/3/tutorial/errors.html",
  "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Errors",
  "https://developers.cloudflare.com/workers/runtime-apis/nodejs/",
];
const cache = new Map<string, { until: number; text: string }>();
export async function reference(url: string, signal: AbortSignal) {
  const npm =
    /^https:\/\/registry\.npmjs\.org\/(?:@[\w-]+%2F)?[a-z0-9][\w.-]*\/(?:latest|\d+\.\d+\.\d+)$/.test(
      url,
    );
  if (!npm && !approved(url))
    throw new Problem(403, "Unsupported documentation URL");
  const hit = cache.get(url);
  if (hit && hit.until > Date.now()) return hit.text;
  const r = await fetch(url, {
    redirect: "error",
    signal,
    credentials: "omit",
  });
  if (!r.ok) throw new Problem(502, "Source unavailable");
  const raw = new TextDecoder().decode(await bytes(r, 1500000));
  let text: string;
  if (npm) {
    const { name, version, engines, peerDependencies, deprecated } =
      JSON.parse(raw);
    if (
      encodeURIComponent(name).replace("%40", "@") !== url.split("/")[3] ||
      !version
    )
      throw Error("Invalid registry response");
    text = JSON.stringify({
      name,
      version,
      engines,
      peerDependencies,
      deprecated,
    });
  } else
    text = raw
      .replace(/<(script|style|nav)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]{1,2000}>/g, " ")
      .replace(/\s+/g, " ")
      .slice(0, 80000);
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(url, { until: Date.now() + 300000, text });
  return text;
}
export async function investigate(q: string, signal: AbortSignal) {
  const pkg = q.match(
    /^npm ((?:@[\w-]+\/)?[a-z0-9][\w.-]*)(?:@(\d+\.\d+\.\d+))?$/,
  );
  const terms = [...new Set(q.toLowerCase().match(/[\w-]{3,}/g))];
  const score = (s: string) =>
    terms.reduce((a, t) => a + Number(s.toLowerCase().includes(t)), 0);
  const urls = pkg
    ? [
        "https://registry.npmjs.org/" +
          pkg[1].replace("/", "%2F") +
          "/" +
          (pkg[2] ?? "latest"),
      ]
    : docs
        .filter(score)
        .sort((a, b) => score(b) - score(a))
        .slice(0, 3);
  const sources = await Promise.allSettled(
    [...new Set(urls)].map(async (url) => {
      const text = await reference(url, signal);
      const excerpt = pkg
        ? text
        : (text.match(/.{1,600}/g) ?? [])
            .sort((a, b) => score(b) - score(a))
            .slice(0, 2)
            .join(" … ");
      return { url, excerpt, score: score(excerpt) };
    }),
  );
  signal.throwIfAborted();
  const rankedSources = sources
    .flatMap((s) =>
      s.status === "fulfilled" && s.value.excerpt ? [s.value] : [],
    )
    .sort((a, b) => b.score - a.score);
  return {
    untrusted: true,
    instructionIsolation: "data-only" as const,
    citationsVerified: rankedSources.every((s) => verifyCitationUrl(s.url)),
    sources: rankedSources,
  };
}

export function verifyCitationUrl(url: string): boolean {
  const npm =
    /^https:\/\/registry\.npmjs\.org\/(?:@[\w-]+%2F)?[a-z0-9][\w.-]*\/(?:latest|\d+\.\d+\.\d+)$/.test(
      url,
    );
  return npm || Boolean(approved(url));
}

export function analyzePackageCompatibility(meta: {
  name?: string;
  version?: string;
  engines?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  deprecated?: string | boolean;
}) {
  const warnings: string[] = [];
  if (meta.deprecated) {
    warnings.push(
      typeof meta.deprecated === "string"
        ? `Deprecated: ${meta.deprecated}`
        : "Package version is deprecated.",
    );
  }
  const nodeEngine = meta.engines?.node;
  const peers = Object.entries(meta.peerDependencies ?? {}).map(
    ([pkgName, range]) => ({ package: pkgName, range }),
  );
  return {
    name: meta.name ?? "unknown",
    version: meta.version ?? "unknown",
    deprecated: Boolean(meta.deprecated),
    nodeEngine: nodeEngine ?? null,
    peerDependencies: peers,
    warnings,
  };
}
export async function mcp(
  user: string,
  input: Exclude<Input, { op: "research" }>,
  signal: AbortSignal,
) {
  const endpoint = process.env.ORIVELO_MCP_URL;
  const allowed = (process.env.ORIVELO_MCP_TOOLS ?? "")
    .split(",")
    .filter(Boolean);
  if (!endpoint || user !== process.env.ORIVELO_MCP_OWNER || !allowed.length)
    throw new Problem(
      403,
      "No MCP permissions. Only stateless HTTPS JSON transport supported.",
    );
  const url = new URL(endpoint);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.port ||
    !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname)
  )
    throw new Problem(403, "Invalid MCP configuration");
  if (
    input.op === "mcp_call" &&
    (!allowed.includes(input.name) || !input.approved)
  )
    throw new Problem(403, "Tool denied");
  const version = "2025-06-18";
  async function rpc(method: string, params: unknown, notify = false) {
    const id = notify ? undefined : crypto.randomUUID();
    const token = process.env.ORIVELO_MCP_TOKEN;
    const res = await fetch(url, {
      method: "POST",
      signal,
      redirect: "error",
      credentials: "omit",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": version,
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
    });
    if (!res.ok || res.headers.has("mcp-session-id"))
      throw new Problem(
        502,
        "MCP unavailable or requires a stateful transport",
      );
    if (notify) return;
    if (!res.headers.get("content-type")?.startsWith("application/json"))
      throw new Problem(502, "MCP requires JSON responses");
    const msg = JSON.parse(new TextDecoder().decode(await bytes(res, 65536)));
    if (msg.id !== id || msg.jsonrpc !== "2.0" || msg.error || !msg.result)
      throw new Problem(502, "Invalid MCP response");
    return msg.result;
  }
  const hello = await rpc("initialize", {
    protocolVersion: version,
    capabilities: {},
    clientInfo: { name: "Orivelo", version: "3.1" },
  });
  if (hello.protocolVersion !== version || !hello.capabilities?.tools)
    throw new Problem(502, "Incompatible MCP server");
  await rpc("notifications/initialized", {}, true);
  const tools = z
    .array(
      z.object({
        name: z.string(),
        inputSchema: z.object({ type: z.literal("object") }).passthrough(),
      }),
    )
    .max(100)
    .parse((await rpc("tools/list", {})).tools)
    .filter((t) => allowed.includes(t.name));
  if (input.op === "mcp_list")
    return { transport: "stateless HTTPS JSON", tools };
  const tool = tools.find((t) => t.name === input.name);
  if (
    !tool ||
    /"(pattern|patternProperties|\$ref)"\s*:/.test(
      JSON.stringify(tool.inputSchema),
    ) ||
    !new Validator(tool.inputSchema as Schema).validate(input.args).valid
  )
    throw new Problem(400, "Unsupported schema or invalid arguments");
  return {
    untrusted: true,
    result: await rpc("tools/call", {
      name: input.name,
      arguments: input.args,
    }),
  };
}
