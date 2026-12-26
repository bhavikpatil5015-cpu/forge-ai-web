import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeOrigin, sameOrigin } from "../src/server/security.ts";
import fs from "node:fs";
import path from "node:path";
import { api } from "../src/lib/cloud.ts";
import {
  initialState,
  isView,
  restoreSelection,
} from "../src/lib/workspace.ts";

test("sameOrigin normalizes trailing slashes and rejects foreign origins", () => {
  const req = new Request("https://orivelo.example/api/auth", {
    method: "POST",
    headers: { origin: "https://orivelo.example" },
  });
  assert.doesNotThrow(() => sameOrigin(req, "https://orivelo.example/"));
  assert.doesNotThrow(() => sameOrigin(req, "https://orivelo.example///"));
  assert.throws(() => sameOrigin(req, "https://other.example/"), /origin/);
});

test("domain migration: orivelo-ai-web origin accepted, old forge-ai-web and spoofed headers rejected", () => {
  const expected = "https://orivelo-ai-web.forgeai08.workers.dev";
  assert.equal(normalizeOrigin(expected + "/"), expected);
  assert.equal(normalizeOrigin("HTTPS://ORIVELO-AI-WEB.FORGEAI08.WORKERS.DEV/auth"), expected);
  assert.equal(normalizeOrigin("javascript:alert(1)"), null);
  assert.equal(normalizeOrigin("null"), null);
  assert.equal(normalizeOrigin("*"), null);

  // Valid new production origin
  const okReq = new Request(expected + "/api/auth", {
    method: "POST",
    headers: { origin: expected },
  });
  assert.doesNotThrow(() => sameOrigin(okReq, expected + "/"));

  // Old domain rejected strictly
  const oldReq = new Request(expected + "/api/auth", {
    method: "POST",
    headers: { origin: "https://forge-ai-web.forgeai08.workers.dev" },
  });
  assert.throws(() => sameOrigin(oldReq, expected), /Untrusted request origin/);

  // Mismatched Origin rejected even if Referer matches
  const spoofReq = new Request(expected + "/api/auth", {
    method: "POST",
    headers: {
      origin: "https://evil.example",
      referer: expected + "/auth",
    },
  });
  assert.throws(() => sameOrigin(spoofReq, expected), /Untrusted request origin/);

  // Origin: null rejected
  const nullReq = new Request(expected + "/api/auth", {
    method: "POST",
    headers: { origin: "null" },
  });
  assert.throws(() => sameOrigin(nullReq, expected), /Untrusted request origin/);

  // Missing Origin with matching Referer allowed (same-origin fallback)
  const refererOnlyOk = new Request(expected + "/api/auth", {
    method: "POST",
    headers: { referer: expected + "/auth" },
  });
  assert.doesNotThrow(() => sameOrigin(refererOnlyOk, expected));

  // Missing both Origin and Referer rejected
  const missingBoth = new Request(expected + "/api/auth", { method: "POST" });
  assert.throws(() => sameOrigin(missingBoth, expected), /Untrusted request origin/);

  // Wrangler config uses renamed Worker name and preserves preview browser binding
  const wrangler = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "wrangler.jsonc"), "utf8"),
  );
  assert.equal(wrangler.name, "orivelo-ai-web");
  assert.equal(wrangler.browser?.binding, "ORIVELO_BROWSER");
  assert.equal(wrangler.previews?.browser?.binding, wrangler.browser?.binding);
});

test("isView allows only known workspace views", () => {
  for (const view of [
    "assistant",
    "agent",
    "studio",
    "team",
    "lab",
    "operations",
    "skills",
    "settings",
    "profile",
  ]) {
    assert.equal(isView(view), true);
  }
  for (const bad of ["", "admin", "auth", "../etc", null, undefined, 123]) {
    assert.equal(isView(bad), false);
  }
});

test("restoreSelection prioritizes URL, then sessionStorage, then localStorage with account isolation", () => {
  const state = {
    ...initialState,
    conversations: [
      {
        id: "chat-a",
        title: "A",
        mode: "assistant",
        messages: [],
        updatedAt: 1,
      },
      {
        id: "chat-b",
        title: "B",
        mode: "agent",
        messages: [],
        updatedAt: 2,
      },
    ],
  };

  // URL params win (e.g., mobile <-> desktop mode reload)
  assert.deepEqual(
    restoreSelection(state, {
      urlView: "agent",
      urlChat: "chat-b",
      sessionView: "assistant",
      sessionChat: "chat-a",
      localView: "studio",
    }),
    { id: "chat-b", view: "agent" },
  );

  // Non-chat workspace view is preserved across reload / browser restart
  assert.deepEqual(
    restoreSelection(state, {
      urlView: "studio",
      localView: "assistant",
    }),
    { id: null, view: "studio" },
  );
  assert.deepEqual(
    restoreSelection(state, {
      localView: "team",
    }),
    { id: null, view: "team" },
  );

  // Settings/profile keep active chat context when valid
  assert.deepEqual(
    restoreSelection(state, {
      urlView: "settings",
      urlChat: "chat-a",
    }),
    { id: "chat-a", view: "settings" },
  );

  // Account isolation: unknown chat ID is dropped cleanly
  assert.deepEqual(
    restoreSelection(state, {
      urlView: "assistant",
      urlChat: "other-users-chat",
    }),
    { id: null, view: "assistant" },
  );

  // Invalid view falls back to assistant
  assert.deepEqual(
    restoreSelection(state, {
      urlView: "invalid-view",
    }),
    { id: null, view: "assistant" },
  );
});

test("api retries a transient 401 once before redirecting (concurrent token refresh)", async (t) => {
  const calls = [];
  const replaced = [];
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { replace: (url) => replaced.push(url) } },
  });
  t.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
    else delete globalThis.window;
  });

  t.mock.method(globalThis, "fetch", async () => {
    calls.push(calls.length + 1);
    if (calls.length === 1) {
      return Response.json({ error: "expired" }, { status: 401 });
    }
    return Response.json({ ok: true });
  });

  const data = await api("user-1", "workspace");
  assert.deepEqual(data, { ok: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(replaced, []);
});

test("api redirects after confirmed 401 but not when redirectOnAuthError is false", async (t) => {
  const replaced = [];
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { replace: (url) => replaced.push(url) } },
  });
  t.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
    else delete globalThis.window;
  });

  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: "Sign in" }, { status: 401 }),
  );

  // Background realtime fetch must NOT kick the user out of the workspace.
  await assert.rejects(
    api("user-1", "realtime", "POST", undefined, {}, {
      redirectOnAuthError: false,
    }),
    /Sign in/,
  );
  assert.deepEqual(replaced, []);

  // Interactive/workspace call redirects only after retry also returns 401.
  await assert.rejects(api("user-1", "workspace"), /Sign in/);
  assert.deepEqual(replaced, ["/auth"]);
});

test("api immediately redirects on 412 account mismatch", async (t) => {
  const replaced = [];
  let calls = 0;
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { replace: (url) => replaced.push(url) } },
  });
  t.after(() => {
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
    else delete globalThis.window;
  });

  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return Response.json({ error: "Account changed" }, { status: 412 });
  });

  await assert.rejects(api("user-1", "workspace"), /Account changed/);
  assert.equal(calls, 1);
  assert.deepEqual(replaced, ["/auth"]);
});
