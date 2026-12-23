import assert from "node:assert/strict";
import test from "node:test";
import { createProject } from "../src/lib/dev-workspace.ts";
import {
  applyPatchTool,
  createCheckpointTool,
  createFileTool,
  deleteFileTool,
  exportProjectArchiveTool,
  importProjectArchiveTool,
  isSensitivePath,
  readFileTool,
  renameFileTool,
  restoreCheckpointTool,
  searchProjectTool,
} from "../src/lib/dev-tools.ts";
import {
  cancelDevAgentRun,
  classifyTaskKind,
  rollbackDevAgentRun,
  runDevAgentWorkflow,
} from "../src/lib/dev-agent.ts";
import { codingRoute } from "../src/server/providers.ts";

test("Phase 3: secure workspace tools enforce path safety, sensitive files, and destructive confirmations", async () => {
  let project = createProject("Security Check", "web");

  assert.equal(isSensitivePath(".env"), true);
  assert.equal(isSensitivePath(".env.local"), true);
  assert.equal(isSensitivePath("wrangler.jsonc"), true);
  assert.equal(isSensitivePath("src/app.js"), false);

  const traversal = createFileTool(project, "../secret.txt", "bad");
  assert.equal(traversal.ok, false);

  const envWrite = createFileTool(project, ".env", "KEY=123");
  assert.equal(envWrite.ok, false);
  assert.equal(envWrite.confirmation?.action, "sensitive_write");

  const created = createFileTool(project, "notes.txt", "hello world");
  assert.equal(created.ok, true);
  project = created.project;

  const delUnconfirmed = deleteFileTool(project, "notes.txt");
  assert.equal(delUnconfirmed.ok, false);
  assert.equal(delUnconfirmed.confirmation?.action, "delete");

  const delConfirmed = deleteFileTool(project, "notes.txt", { confirmed: true });
  assert.equal(delConfirmed.ok, true);
  project = delConfirmed.project;
  assert.equal(readFileTool(project, "notes.txt").ok, false);

  // Rename & Search
  const added = createFileTool(project, "src/util.js", "export const answer = 42;\n");
  assert.equal(added.ok, true);
  project = added.project;
  const renamed = renameFileTool(project, "src/util.js", "src/math-util.js");
  assert.equal(renamed.ok, true);
  project = renamed.project;
  const found = searchProjectTool(project, "answer");
  assert.equal(found.matches.length >= 1, true);

  // Export & Import archive round-trip
  const zipBlob = exportProjectArchiveTool(project);
  const bytes = new Uint8Array(await zipBlob.arrayBuffer());
  const imported = await importProjectArchiveTool(createProject("Empty", "blank"), bytes);
  assert.equal(imported.ok, true);
  assert.equal(imported.project.files.some((f) => f.path === "src/math-util.js"), true);
});

test("Phase 3: creates a multi-file website, validates preview & QuickJS, and rolls back cleanly", async () => {
  const initial = createProject("Portfolio", "blank");
  const jsCalls = [];

  const result = await runDevAgentWorkflow(
    "user-1",
    initial,
    "Create a multi-file website for Studio Portfolio",
    {
      runJs: async (file) => {
        jsCalls.push(file.path);
        return {
          exitCode: 0,
          stdout: `${file.path} ok\n`,
          stderr: "",
          durationMs: 4,
          truncated: false,
        };
      },
    },
  );

  assert.equal(result.run.stage, "complete");
  assert.deepEqual(result.run.rolesInvoked, ["Architect", "Developer", "Tester", "Reviewer"]);
  assert.equal(result.project.files.some((f) => f.path === "index.html"), true);
  assert.equal(result.project.files.some((f) => f.path === "styles.css"), true);
  assert.equal(result.project.files.some((f) => f.path === "app.js"), true);
  assert.equal(result.project.files.some((f) => f.path === "README.md"), true);
  assert.deepEqual(jsCalls, ["app.js"]);
  assert.equal(result.run.validation.some((v) => v.kind === "preview" && v.ok), true);
  assert.match(result.run.providerNotice, /coding-runtime.*unavailable/i);

  // Rollback to pre-run checkpoint restores initial blank project
  const rolled = rollbackDevAgentRun("user-1", result.project, result.run);
  assert.equal(rolled.ok, true);
  assert.equal(rolled.project.files.length, initial.files.length);
});

test("Phase 3: modifies existing project with targeted patch and fixes intentional code errors", async () => {
  let project = createProject("BuggyApp", "blank");
  project = createFileTool(project, "config.json", '{ "name": "demo", }').project;
  project = createFileTool(project, "main.js", 'consol.log("broken");\n').project;

  // Targeted patch on existing README.md
  const patched = applyPatchTool(project, {
    path: "README.md",
    search: "# BuggyApp",
    replace: "# BuggyApp Pro",
    expectedUpdatedAt: project.updatedAt,
  });
  assert.equal(patched.ok, true);
  project = patched.project;

  // Debugger workflow fixes both trailing comma in JSON and consol.log typo in JS
  let fixedJs = false;
  const debugRes = await runDevAgentWorkflow(
    "user-2",
    project,
    "Fix the error in config.json and main.js",
    {
      runJs: async (file) => {
        if (file.content.includes("consol.log")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "ReferenceError: 'consol' is not defined",
            durationMs: 2,
            truncated: false,
          };
        }
        fixedJs = true;
        return {
          exitCode: 0,
          stdout: "broken\n",
          stderr: "",
          durationMs: 2,
          truncated: false,
        };
      },
    },
  );

  assert.equal(debugRes.run.stage, "complete");
  assert.equal(debugRes.run.rolesInvoked.includes("Debugger"), true);
  assert.equal(fixedJs, true);
  assert.doesNotThrow(() =>
    JSON.parse(readFileTool(debugRes.project, "config.json").data.file.content),
  );
  assert.match(
    readFileTool(debugRes.project, "main.js").data.file.content,
    /console\.log/,
  );
});

test("Phase 3: review-only skips Developer, blocks secret leaks, and enforces cancel/resume + retry bounds", async () => {
  assert.equal(classifyTaskKind("Review this project for issues"), "review");
  let project = createProject("SecretProject", "web");
  const reviewRes = await runDevAgentWorkflow(
    "user-3",
    project,
    "Review this project for issues",
  );
  assert.equal(reviewRes.run.stage, "complete");
  assert.equal(reviewRes.run.rolesInvoked.includes("Developer"), false);

  // Secret leak blocks Reviewer completion
  project = createFileTool(project, "leak.js", 'const k = "kado_live_1234567890abcdef";\n').project;
  const blocked = await runDevAgentWorkflow(
    "user-3",
    project,
    "Review this project",
  );
  assert.equal(blocked.run.stage, "failed");
  assert.match(blocked.run.error ?? "", /secret/i);

  // Cancel and resume + retry limit check
  const cp = createCheckpointTool(project, "Manual").project;
  const restoreBlocked = restoreCheckpointTool(cp, cp.checkpoints[0].id);
  assert.equal(restoreBlocked.ok, false);
  assert.equal(restoreBlocked.confirmation?.action, "restore_checkpoint");

  // Cancellation during run & resume attempt limit
  const cancelledRun = {
    id: "r1",
    projectId: project.id,
    projectName: project.name,
    request: "Review this project",
    taskKind: "review",
    stage: "cancelled",
    activeRole: "Architect",
    rolesInvoked: ["Architect"],
    stepIndex: 1,
    attempt: 3,
    maxAttempts: 3,
    heartbeat: Date.now(),
    providerNotice: "notice",
    changes: [],
    validation: [],
    history: [],
    errorHashes: [],
  };
  const limitRes = await runDevAgentWorkflow(
    "user-3",
    project,
    "Review this project",
    {},
    cancelledRun,
  );
  assert.equal(limitRes.run.stage, "failed");
  assert.match(limitRes.run.error ?? "", /retry limit/i);

  // Confirm codingRoute remains null when no authorized coding-runtime is configured
  assert.equal(codingRoute(1024), null);
  cancelDevAgentRun("user-3");
});
