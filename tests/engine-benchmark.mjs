import { index, query } from "../src/lib/engine/graph.ts";
import { evaluateScript } from "../src/lib/quick.ts";
import { classifyError } from "../src/lib/engine/self-heal.ts";

// 1. Phase 3.1 baseline fixture (80 sequential TS modules)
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
  updatedAt: i === 20 ? Date.now() : 1,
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

// 2. Phase 3.2 multi-file alias + cycle + PPR context pack benchmark
const aliasStart = performance.now();
const contextPack = query(next, files, "build_context_pack", "feature20", 512, {
  expand: 1,
  errorText: "Error at src/module20.ts:2:5",
  recentPaths: ["src/module20.ts"],
});
const pprMs = performance.now() - aliasStart;

const cycleStart = performance.now();
const cycles = query(next, files, "detect_cycles");
const cycleMs = performance.now() - cycleStart;

const healStart = performance.now();
for (let i = 0; i < 200; i++) {
  classifyError("SyntaxError: Unexpected token at src/module20.ts:2:5", "src/module20.ts");
}
const healAvgMs = (performance.now() - healStart) / 200;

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
  cold: Number(cold.toFixed(2)),
  incremental: Number(incremental.toFixed(2)),
  reused: next.filter((r, i) => r === graph[i]).length,
  hits,
  bytes,
  estimatedTokens: Math.ceil(bytes / 3),
  delta,
  successes,
  phase32: {
    pprContextPackMs: Number(pprMs.toFixed(3)),
    contextPackUsedBytes: contextPack.usedBytes,
    contextPackSelected: contextPack.selectedCount,
    cycleCheckMs: Number(cycleMs.toFixed(3)),
    cyclesFound: cycles.length,
    selfHealClassifyAvgMs: Number(healAvgMs.toFixed(4)),
  },
});
