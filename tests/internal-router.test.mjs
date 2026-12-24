import test from "node:test";
import assert from "node:assert/strict";
import { routeInternalCapabilities } from "../src/lib/internal-router.ts";

test("Simple conversation activates zero unnecessary tools, roles, or skills", () => {
  const plan = routeInternalCapabilities("Hi, how are you today?");
  assert.equal(plan.kind, "simple");
  assert.deepEqual(plan.capabilities, []);
  assert.deepEqual(plan.roles, []);
  assert.deepEqual(plan.skills, []);
  assert.deepEqual(plan.statuses, []);
});

test("Bug fix activates only Developer, Debugger, and Tester", () => {
  const plan = routeInternalCapabilities("Fix the login crash error in auth.ts");
  assert.equal(plan.kind, "bug_fix");
  assert.deepEqual(plan.roles, ["Developer", "Debugger", "Tester"]);
  assert.ok(plan.capabilities.includes("self_healing"));
  assert.ok(plan.capabilities.includes("codegraph"));
  assert.ok(plan.skills.some((s) => s.id === "debugging"));
  assert.equal(plan.skills.some((s) => s.id === "research"), false);
});

test("UI redesign activates UI/UX Designer, Developer, and Code Reviewer", () => {
  const plan = routeInternalCapabilities("Redesign the responsive mobile sidebar layout");
  assert.equal(plan.kind, "ui_design");
  assert.deepEqual(plan.roles, ["UI/UX Designer", "Developer", "Code Reviewer"]);
  assert.ok(plan.skills.some((s) => s.id === "ui_ux"));
});

test("Research request activates Research Engine and compact Research skill", () => {
  const plan = routeInternalCapabilities("Search the web for current React 19 documentation");
  assert.equal(plan.kind, "research");
  assert.deepEqual(plan.capabilities, ["research_engine", "skills_engine"]);
  assert.deepEqual(plan.roles, []);
  assert.deepEqual(plan.skills.map((s) => s.id), ["research"]);
  assert.ok(plan.statuses.includes("Researching documentation"));
});

test("Full app build activates sequential team workflow", () => {
  const plan = routeInternalCapabilities("Build a complete task manager web application");
  assert.equal(plan.kind, "build_app");
  assert.ok(plan.roles.includes("Team Leader"));
  assert.ok(plan.roles.includes("Architect"));
  assert.ok(plan.roles.includes("Developer"));
  assert.ok(plan.roles.includes("Tester"));
  assert.ok(plan.roles.includes("Code Reviewer"));
  assert.ok(plan.capabilities.includes("workflow_automation"));
  assert.ok(plan.capabilities.includes("code_studio"));
});

test("Code review activates only Code Reviewer role and skill", () => {
  const plan = routeInternalCapabilities("Review this project for security bugs");
  assert.equal(plan.kind, "review");
  assert.deepEqual(plan.roles, ["Code Reviewer"]);
  assert.deepEqual(plan.skills.map((s) => s.id), ["code_review"]);
});

test("Sensitive workflow automation marks requiresApproval = true", () => {
  const plan = routeInternalCapabilities("Automate a workflow to deploy and drop table logs");
  assert.equal(plan.kind, "workflow");
  assert.equal(plan.requiresApproval, true);
});
