import { index, query } from "../src/lib/engine/graph.ts";
import { evaluateScript } from "../src/lib/quick.ts";
const files = Array.from({ length: 80 }, (_, i) => ({
  path: "src/module" + i + ".ts",
  content:
    (i
      ? "import {feature" + (i - 1) + '} from "./module' + (i - 1) + '";\n'
      : "") +
    "export function feature" +
    i +
    "(price:number){return price * " +
    i +
    "}",
}));
const heap = process.memoryUsage().heapUsed;
const start = performance.now();
const graph = await index(files);
const cold = performance.now() - start;
files[20].content += "\n// changed";
const t = performance.now();
const next = await index(files, graph);
const incremental = performance.now() - t;
const delta = process.memoryUsage().heapUsed - heap;
let hits = 0;
for (let i = 0; i < 80; i++)
  if (
    query(next, files, "search_code", "feature" + i)[0]?.path === files[i].path
  )
    hits++;
const bytes = Buffer.byteLength(
  JSON.stringify(query(next, files, "get_relevant_context", "feature20", 512)),
);
let successes = 0;
for (let i = 0; i < 5; i++) {
  const result = await evaluateScript(
    "console.log(6*7)",
    "check.js",
    "",
    () => {},
  );
  if (result.exitCode === 0 && result.stdout === "42\n") successes++;
}
console.log({
  cold,
  incremental,
  reused: next.filter((r, i) => r === graph[i]).length,
  hits,
  bytes,
  estimatedTokens: Math.ceil(bytes / 3),
  delta,
  successes,
});
