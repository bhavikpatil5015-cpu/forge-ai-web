import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  consumePendingIdeOpen,
  getLocalProjectFileSummary,
  isDestructiveCommand,
  setPendingIdeOpen,
  syncCloudFilesToLocalProject,
} from "../src/lib/ide/sync-bridge.ts";

function installMockLocalStorage() {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return () => {
    globalThis.localStorage = prev;
  };
}

test("syncCloudFilesToLocalProject syncs files with exact projectId and protects unsaved edits", () => {
  const restore = installMockLocalStorage();
  try {
    const res1 = syncCloudFilesToLocalProject(
      "u-sync",
      "proj_demo",
      "Demo App",
      [
        { path: "index.html", content: "<h1>Hello</h1>" },
        { path: "src/app.js", content: "console.log('hi');" },
      ],
      { checkpointLabel: "Initial sync" },
    );
    assert.deepEqual(res1.synced.sort(), ["index.html", "src/app.js"]);
    assert.deepEqual(res1.skipped, []);

    const summary = getLocalProjectFileSummary("u-sync", "proj_demo");
    assert.equal(summary.count, 2);
    assert.equal(summary.projectName, "Demo App");

    // Unsaved IDE draft must never be overwritten.
    const res2 = syncCloudFilesToLocalProject(
      "u-sync",
      "proj_demo",
      "Demo App",
      [
        { path: "index.html", content: "<h1>Overwritten</h1>" },
        { path: "src/extra.js", content: "export const ok = true;" },
      ],
      { unsavedPaths: new Set(["index.html"]) },
    );
    assert.deepEqual(res2.synced, ["src/extra.js"]);
    assert.deepEqual(res2.skipped, ["index.html"]);
  } finally {
    restore();
  }
});

test("setPendingIdeOpen and consumePendingIdeOpen pass target cleanly once", () => {
  const restore = installMockLocalStorage();
  try {
    setPendingIdeOpen("u-open", "proj_abc", "src/index.ts");
    const first = consumePendingIdeOpen("u-open");
    assert.equal(first?.projectId, "proj_abc");
    assert.equal(first?.filePath, "src/index.ts");
    const second = consumePendingIdeOpen("u-open");
    assert.equal(second, null);
  } finally {
    restore();
  }
});

test("isDestructiveCommand flags dangerous commands and permits normal dev commands", () => {
  assert.equal(isDestructiveCommand("rm -rf /"), true);
  assert.equal(isDestructiveCommand("git reset --hard HEAD~1"), true);
  assert.equal(isDestructiveCommand("git push --force origin main"), true);
  assert.equal(isDestructiveCommand("DROP TABLE users;"), true);
  assert.equal(isDestructiveCommand("sudo apt install foo"), true);
  assert.equal(isDestructiveCommand("npm run build"), false);
  assert.equal(isDestructiveCommand("npm test"), false);
  assert.equal(isDestructiveCommand("ls -la src"), false);
});

test("Chat -> IDE UI wiring preserves optional Open in IDE and passes userId to AssistantWorkspace", () => {
  const layout = fs.readFileSync("src/components/workspace/layout.tsx", "utf8");
  const artifacts = fs.readFileSync("src/components/workspace/chat-artifacts.tsx", "utf8");
  const messages = fs.readFileSync("src/components/workspace/messages.tsx", "utf8");
  const ide = fs.readFileSync("src/components/workspace/ide/ide-workspace.tsx", "utf8");

  assert.match(layout, /<AssistantWorkspace[\s\S]*?userId=\{userId\}/);
  assert.match(layout, /setPendingIdeOpen\(userId, projectId, filePath\)/);
  assert.match(artifacts, /Open in IDE/);
  assert.match(messages, /onOpenIde=\{onOpenIde\}/);
  assert.match(ide, /consumePendingIdeOpen\(userId\)/);
  assert.doesNotMatch(artifacts, /e2b/i);
  assert.doesNotMatch(ide, /e2b/i);
});
