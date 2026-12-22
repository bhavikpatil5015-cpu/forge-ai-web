import test from "node:test";
import assert from "node:assert/strict";
import { routeIntent } from "../src/lib/router.ts";

test("Auto router handles English greetings and simple Q&A as assistant", () => {
  const hi = routeIntent("Hello!");
  assert.equal(hi.intent, "assistant");
  assert.equal(hi.executionMode, "assistant");
  assert.equal(hi.suggestStudio, false);

  const qa = routeIntent("What is server-side rendering?");
  assert.equal(qa.intent, "assistant");
  assert.equal(qa.executionMode, "assistant");
});

test("Auto router classifies multi-step planning and attachments as agent", () => {
  const plan = routeIntent("Create a step-by-step roadmap for beta launch");
  assert.equal(plan.intent, "agent");
  assert.equal(plan.executionMode, "agent");

  const withFile = routeIntent("Summarize this", { hasFiles: true });
  assert.equal(withFile.intent, "agent");
  assert.equal(withFile.executionMode, "agent");
});

test("Auto router routes development intent safely to bounded agent planning + suggests Code Studio", () => {
  const dev = routeIntent("Fix the TypeError bug in my Next.js API route");
  assert.equal(dev.intent, "development");
  assert.equal(dev.executionMode, "agent");
  assert.equal(dev.suggestStudio, true);

  const buildSite = routeIntent("Build a responsive landing page website in React");
  assert.equal(buildSite.intent, "development");
  assert.equal(buildSite.executionMode, "agent");
  assert.equal(buildSite.suggestStudio, true);
});

test("Auto router supports Hinglish and Hindi (Devanagari) requests", () => {
  const hinglishDev = routeIntent("Ek website banao React mein aur bug fix karo");
  assert.equal(hinglishDev.intent, "development");
  assert.equal(hinglishDev.suggestStudio, true);

  const hinglishPlan = routeIntent("Beta launch ke liye poora plan banao");
  assert.equal(hinglishPlan.intent, "agent");

  const hindiDev = routeIntent("मेरे लिए एक वेबसाइट बनाओ");
  assert.equal(hindiDev.intent, "development");
  assert.equal(hindiDev.suggestStudio, true);

  const hindiPlan = routeIntent("इस प्रोजेक्ट के लिए एक विस्तृत योजना बनाइए");
  assert.equal(hindiPlan.intent, "agent");
});

test("Auto router respects empty prompts and active project context", () => {
  const empty = routeIntent("   ");
  assert.equal(empty.intent, "assistant");
  assert.equal(empty.label, "Auto");

  const projEdit = routeIntent("Update the header", { hasActiveProject: true });
  assert.equal(projEdit.intent, "development");
  assert.equal(projEdit.suggestStudio, true);
});
