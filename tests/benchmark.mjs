import { inspect } from "../src/lib/cortex.ts";
import { understand, preparePlan } from "../src/lib/planning.ts";
import { verify } from "../src/server/verification.ts";
import { complete } from "../src/server/intelligence.ts";
const files = Array.from({ length: 100 }, (_, i) => ({
  path: "module" + i + ".ts",
  content:
    "export function calculate" + i + "(){}\n" + "// example\n".repeat(300),
  updatedAt: 1,
}));
function bench(count, fn) {
  const samples = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    fn(i);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return [0.5, 0.95].map((p) => +samples[Math.floor(count * p)].toFixed(4));
}
const query = "Fix API error in calculate42 and update database";
const info = inspect(files, query);
const plan = preparePlan(query, info);
const routing = bench(3000, (i) =>
  understand([query, "नमस्ते", "website banao"][i % 3]),
);
const indexing = bench(100, () => inspect(files, query));
const local = bench(100, () => preparePlan(query, inspect(files, query)));
let calls = 0;
Object.assign(process.env, {
  KADO_API_KEY: "",
  FORGE_AI_URL: "https://fixture.invalid",
  FORGE_AI_MODEL: "fixture",
  FORGE_AI_TOKEN: "fixture",
});
globalThis.fetch = async () => {
  calls++;
  return new Response(
    'data: {"choices":[{"delta":{"content":"Check API and database"}}]}\n\ndata: [DONE]\n\n',
  );
};
const log = console.info;
console.info = () => {};
const start = performance.now();
for (let i = 0; i < 100; i++)
  verify(
    (
      await complete(
        [{ role: "user", content: query }],
        new AbortController().signal,
        () => {},
      )
    ).text,
    false,
    plan,
  );
console.info = log;
console.log({
  routing,
  indexing,
  local,
  sourceBytes: Buffer.byteLength(files.map((f) => f.content).join("")),
  selectedBytes: Buffer.byteLength(JSON.stringify(info.snippets)),
  calls,
  meanFixtureMs: (performance.now() - start) / calls,
});
