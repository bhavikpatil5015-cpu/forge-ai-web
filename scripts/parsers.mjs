import { mkdirSync, copyFileSync } from "node:fs";
mkdirSync("public/parsers", { recursive: true });
for (const lang of [
  "javascript",
  "typescript",
  "tsx",
  "python",
  "css",
  "html",
  "json",
]) {
  const file = "tree-sitter-" + lang + ".wasm";
  copyFileSync(
    "node_modules/tree-sitter-wasms/out/" + file,
    "public/parsers/" + file,
  );
}
copyFileSync(
  "node_modules/web-tree-sitter/tree-sitter.wasm",
  "public/parsers/tree-sitter.wasm",
);
