import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  buildOriveloSystemPrompt,
  detectUserLanguage,
  formatCurrentTemporalContext,
  isCapabilityQuery,
  isDateOrTimeQuery,
  isSystemStatusQuery,
  resolveTimezone,
} from "../src/lib/system-context.ts";
import { classifyPrompt } from "../src/lib/route-engine.ts";
import { execute } from "../src/server/agent.ts";

test("resolveTimezone and formatCurrentTemporalContext produce accurate dynamic time and safe UTC fallback", () => {
  assert.equal(resolveTimezone("Asia/Kolkata"), "Asia/Kolkata");
  assert.equal(resolveTimezone("Not/A_Zone"), "UTC");
  assert.equal(resolveTimezone(""), "UTC");

  const fixed = new Date("2026-12-25T06:34:37Z");
  const ist = formatCurrentTemporalContext(fixed, "Asia/Kolkata");
  assert.equal(ist.timezone, "Asia/Kolkata");
  assert.equal(ist.weekday, "Friday");
  assert.equal(ist.isoDate, "2026-12-25");
  assert.match(ist.time, /12:04\s*PM/i);

  const utc = formatCurrentTemporalContext(fixed, "invalid");
  assert.equal(utc.timezone, "UTC");
  assert.equal(utc.isoDate, "2026-12-25");
});

test("detectUserLanguage handles English, Hindi, Hinglish, Gujarati, short messages, and typos", () => {
  assert.equal(detectUserLanguage("Aaj kya hai?"), "hinglish");
  assert.equal(detectUserLanguage("IDE connect hua?"), "hinglish");
  assert.equal(detectUserLanguage("Tum kya kar sakte ho?"), "hinglish");
  assert.equal(detectUserLanguage("Website bana do"), "hinglish");
  assert.equal(detectUserLanguage("tum ky kr skte ho"), "hinglish");
  assert.equal(detectUserLanguage("आज क्या है?"), "hindi");
  assert.equal(detectUserLanguage("वेबसाइट बनाओ"), "hindi");
  assert.equal(detectUserLanguage("આજે શું છે?"), "gujarati");
  assert.equal(detectUserLanguage("વેબસાઇટ બનાવો"), "gujarati");
  assert.equal(detectUserLanguage("kem cho"), "gujarati");
  assert.equal(detectUserLanguage("What day is today?"), "english");
});

test("status, capability, and date/time detectors match real prompts and spelling mistakes", () => {
  assert.equal(isDateOrTimeQuery("Aaj kya hai?"), true);
  assert.equal(isDateOrTimeQuery("aaj ky hai"), true);
  assert.equal(isDateOrTimeQuery("आज क्या है?"), true);
  assert.equal(isDateOrTimeQuery("આજે શું છે?"), true);
  assert.equal(isDateOrTimeQuery("What day is today?"), true);

  assert.equal(isSystemStatusQuery("IDE connect hua?"), true);
  assert.equal(isSystemStatusQuery("ide connet hua?"), true);
  assert.equal(isSystemStatusQuery("runtime online hai?"), true);
  assert.equal(isSystemStatusQuery("system status"), true);
  assert.equal(isSystemStatusQuery("आईडीई कनेक्ट हुआ?"), true);
  assert.equal(isSystemStatusQuery("આઈડીઈ કનેક્ટ થયું?"), true);

  assert.equal(isCapabilityQuery("Tum kya kar sakte ho?"), true);
  assert.equal(isCapabilityQuery("tum ky kr skte ho"), true);
  assert.equal(isCapabilityQuery("What can you do?"), true);
  assert.equal(isCapabilityQuery("तुम क्या कर सकते हो?"), true);
  assert.equal(isCapabilityQuery("તમે શું કરી શકો છો?"), true);
});

test("route-engine routes real prompts accurately across languages and typos", () => {
  const dateRoute = classifyPrompt({ prompt: "Aaj kya hai?" });
  assert.equal(dateRoute.pipeline, "assistant");

  const statusRoute = classifyPrompt({ prompt: "IDE connect hua?" });
  assert.equal(statusRoute.pipeline, "assistant");

  const capRoute = classifyPrompt({ prompt: "Tum kya kar sakte ho?" });
  assert.equal(capRoute.pipeline, "assistant");

  const webHi = classifyPrompt({ prompt: "Website bana do" });
  assert.equal(webHi.pipeline, "agent");
  assert.equal(webHi.category, "software_development");

  const webTypo = classifyPrompt({ prompt: "webiste bnao" });
  assert.equal(webTypo.pipeline, "agent");
  assert.equal(webTypo.category, "software_development");

  const webGu = classifyPrompt({ prompt: "વેબસાઇટ બનાવો" });
  assert.equal(webGu.pipeline, "agent");
  assert.equal(webGu.category, "software_development");
});

test("buildOriveloSystemPrompt injects accurate identity, temporal context, language, and verified tool status", () => {
  const fixed = new Date("2026-12-25T06:34:37Z");
  const prompt = buildOriveloSystemPrompt({
    mode: "assistant",
    prompt: "IDE connect hua?",
    timezone: "Asia/Kolkata",
    now: fixed,
    tools: {
      tavilyConfigured: false,
      browserEnabled: false,
      supabaseConfigured: true,
      ideAvailable: true,
      activeProjectName: "Orivelo Demo",
      activeProjectFileCount: 5,
    },
    textOnlyTurn: true,
  });

  assert.match(prompt, /Orivelo AI/);
  assert.match(prompt, /Kado/);
  assert.match(prompt, /Friday, December 25, 2026/);
  assert.match(prompt, /Asia\/Kolkata/);
  assert.match(prompt, /Hinglish/);
  assert.match(prompt, /Orivelo Linux Engine/);
  assert.doesNotMatch(prompt, /daytona/i);
  assert.match(prompt, /web_search=unavailable/);
  assert.match(prompt, /Orivelo Demo \(5 files\)/);
  assert.doesNotMatch(prompt, /E2B/i);
  assert.doesNotMatch(prompt, /You have no tools/i);
});

test("agent.execute injects unified system context consistently without claiming no tools", async () => {
  let capturedSystem = "";
  await execute(
    {
      request: "00000000-0000-4000-8000-000000000001",
      kind: "assistant",
      prompt: "Tum kya kar sakte ho?",
      files: [],
      steps: [],
      approved: false,
      structured: false,
      clientContext: { timezone: "Asia/Kolkata" },
    },
    [],
    [],
    "",
    new AbortController().signal,
    async (_label, messages) => {
      capturedSystem = messages[0]?.content ?? "";
      return "Main Orivelo AI hoon.";
    },
    true,
    undefined,
    undefined,
    {
      tavilyConfigured: true,
      browserEnabled: false,
      ideAvailable: true,
    },
  );

  assert.match(capturedSystem, /Orivelo AI/);
  assert.match(capturedSystem, /Asia\/Kolkata/);
  assert.match(capturedSystem, /Hinglish/);
  assert.match(capturedSystem, /Orivelo Linux Engine/);
  assert.doesNotMatch(capturedSystem, /daytona/i);
  assert.match(capturedSystem, /web_search=available/);
  assert.doesNotMatch(capturedSystem, /E2B/i);
  assert.doesNotMatch(capturedSystem, /You have no tools/i);
});

test("runtime route injects unified system awareness without E2B references", () => {
  const runtimeRoute = fs.readFileSync("src/app/api/runtime/route.ts", "utf8");
  const runRoute = fs.readFileSync("src/app/api/run/route.ts", "utf8");
  assert.match(runtimeRoute, /buildOriveloSystemPrompt/);
  assert.match(runtimeRoute, /mode:\s*"cloud-agent"/);
  assert.doesNotMatch(runtimeRoute, /e2b/i);
  assert.doesNotMatch(runRoute, /e2b/i);
});
