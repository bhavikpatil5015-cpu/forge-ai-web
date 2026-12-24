import { verifyBrowser } from "./research-browser.mjs";
import { BRAND } from "../src/lib/brand.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { startFixture } from "./fixture.mjs";
const { baseURL, stop, accounts } = await startFixture();
const android = process.platform === "android";
// Playwright's registry doesn't recognize Termux. Launch the system Chromium binary.
if (android) Object.defineProperty(process, "platform", { value: "linux" });
const { chromium } = await import("playwright-core");
const path =
  process.env.CHROMIUM_PATH ??
  (android ? process.env.PREFIX + "/bin/chromium-browser" : undefined);
if (path)
  assert.ok(existsSync(path), "Set CHROMIUM_PATH to the Chromium executable");
const browser = await chromium.launch({
  executablePath: path,
  args: android ? ["--disable-gpu", "--no-sandbox"] : [],
});

const errors = [];
const input = (p) => p.getByLabel("Message", { exact: true });
const button = (p, label) =>
  p.getByRole("button", { name: label, exact: true });
async function nav(p, title) {
  if (await p.locator(".mobile-menu").isVisible())
    await p.locator(".mobile-menu").click();
  await p.getByTitle(title, { exact: true }).click();
}
async function check(p) {
  const metrics = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        ".app-content,.auth-main,.composer,.app-top",
      ),
    ].map((e) => [e.className, e.scrollWidth - e.clientWidth]),
  );
  assert.ok(
    metrics.every(([, w]) => w <= 1),
    p.url() + " overflow " + JSON.stringify(metrics),
  );
}
async function send(p, text) {
  await input(p).fill(text);
  await button(p, "Send message").click();
}
const waitForSync = (p) =>
  p.waitForResponse(
    (r) =>
      r.url().includes("/api/workspace") &&
      r.request().method() === "PUT" &&
      r.ok(),
  );
async function login(p, email) {
  await p.goto("/auth");
  await p.locator('[name="email"]').fill(email);
  await p.locator('[name="password"]').fill("fixture-only");
  await button(p, "Sign in").click();
  await input(p).waitFor();
}
try {
  const frames = await verifyBrowser(browser);
  for (const width of [390, 768, 1440]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: width === 390 ? 844 : 960 },
    });
    context.setDefaultTimeout(10000);
    const p = await context.newPage();
    p.on("pageerror", (err) => errors.push(err.message));
    await p.goto("/");
    await check(p);
    const animation = () =>
      p
        .locator(".hero-copy.hero-enter")
        .evaluate((e) => [
          getComputedStyle(e).animationName,
          parseFloat(getComputedStyle(e).animationDuration),
        ]);
    assert.deepEqual(await animation(), ["orivelo-enter", 0.42]);
    await p.emulateMedia({ reducedMotion: "reduce" });
    assert.deepEqual(await animation(), ["orivelo-enter", 0.00001]);
    if (width < 1024) {
      await p.locator(".landing-menu-button").click();
      await p.locator(".landing-mobile-nav").waitFor();
      await check(p);
    }
    await p.goto("/workspace");
    await p.waitForURL("**/auth");
    await check(p);
    await p.goto("/auth?mode=register");
    await p.getByText("Create your account", { exact: true }).waitFor();
    await check(p);
    const email = "fixture" + width + "@example.com";
    await login(p, email);
    const user = accounts.get(email).id;
    assert.ok(
      (await context.cookies()).some(
        (c) => c.httpOnly && c.name.startsWith("sb-"),
      ),
    );
    assert.equal(
      (
        await context.request.get("/api/admin", {
          headers: { "x-forge-user": user },
        })
      ).status(),
      403,
    );
    assert.equal(
      (
        await context.request.get("/api/workspace", {
          headers: { "x-forge-user": crypto.randomUUID() },
        })
      ).status(),
      412,
    );
    await check(p);
    assert.equal(
      await button(p, "Send message").evaluate(
        (e) => getComputedStyle(e).width,
      ),
      "30px",
    );
    // Removed UI elements must stay absent from the main chat interface.
    assert.equal(await p.locator(".app-top .sync-pill").count(), 0);
    assert.equal(await p.locator(".composer-disclaimer").count(), 0);
    assert.equal(await p.locator(".prompts").count(), 0);
    assert.equal(await p.locator(".empty-sub").count(), 0);
    assert.equal(
      await p.getByRole("button", { name: "Toggle theme" }).count(),
      0,
    );
    assert.equal(
      await p.getByRole("button", { name: "Toggle activity panel" }).count(),
      0,
    );
    // Appearance & sync status live in Settings.
    const dark = await p
      .locator("html")
      .evaluate((e) => e.classList.contains("dark"));
    await nav(p, "Settings");
    if (width <= 768) {
      await button(p, "General").click();
    }
    await p.locator(".sync-pill.synced").waitFor();
    const themeSync = waitForSync(p);
    await button(p, dark ? "Light mode" : "Dark mode").click();
    await p.locator(dark ? "html:not(.dark)" : "html.dark").waitFor();
    await themeSync;
    await nav(p, BRAND.products.agent);
    const firstPlanSync = waitForSync(p);
    await send(p, "First plan");
    await p.getByText(/authorized AI runtime/).waitFor();
    const layout = await p.locator(".message-stream").evaluate((stream) => ({
      gap: getComputedStyle(stream).rowGap,
      margins: [...stream.querySelectorAll(":scope > .message")].map(
        (row) =>
          getComputedStyle(row).marginBlockStart +
          "/" +
          getComputedStyle(row).marginBlockEnd,
      ),
    }));
    assert.ok(layout.margins.length > 0);
    assert.ok(layout.margins.every((margin) => margin === "0px/0px"));
    assert.equal(layout.gap, width <= 600 ? "12px" : "18px");
    await firstPlanSync;
    await p.reload();
    await input(p).waitFor();
    assert.match(
      await input(p).getAttribute("placeholder"),
      /Ask anything/,
    );
    await p.locator(dark ? "html:not(.dark)" : "html.dark").waitFor();
    await input(p).fill("draft A");
    await p.locator("input[type=file]").setInputFiles({
      name: "note.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("local"),
    });
    await nav(p, BRAND.products.chat);
    assert.equal(await input(p).inputValue(), "");
    assert.equal(await p.locator(".attachment").count(), 0);
    await nav(p, "First plan");
    assert.equal(await input(p).inputValue(), "draft A");
    assert.equal(await p.locator(".attachment").textContent(), "note.txt");
    await check(p);
    await nav(p, "Dev Team");
    await check(p);
    await nav(p, BRAND.products.labs);
    await check(p);
    await nav(p, "Automations");
    await check(p);
    if (width === 1440) {
      const q = await context.newPage();
      await q.goto("/workspace");
      await q.getByTitle(BRAND.products.chat, { exact: true }).waitFor();
      await nav(p, "Dev Team");
      const teamSync = waitForSync(p);
      await p.locator('input[type="checkbox"]').first().click();
      await teamSync;
      await nav(q, BRAND.products.chat);
      await send(q, "From tab B");
      await q.getByText(/authorized AI runtime/).waitFor();
      await p.evaluate(() => window.dispatchEvent(new Event("focus")));
      await p.getByTitle("From tab B", { exact: true }).waitFor();
      await nav(q, "Dev Team");
      assert.equal(
        await q.locator('input[type="checkbox"]').first().isChecked(),
        false,
      );
      await p.locator(".rail-avatar-btn").click();
      await button(p, "Sign out").click();
      await p.waitForURL("**/auth");
      assert.equal(
        (
          await context.request.get("/api/workspace", {
            headers: { "x-forge-user": user },
          })
        ).status(),
        401,
      );
      await login(p, "other@example.com");
      await send(p, "Take a screenshot of https://react.dev/");
      await p
        .getByText(/Browser unavailable/)
        .first()
        .waitFor();

      assert.equal(await p.locator(".browser-frame img").count(), 0);
      // Replay the real local Chromium captures through the conversation UI.
      await p.route("**/api/run", (route) =>
        route.fulfill({
          contentType: "text/event-stream",
          body: [...frames, { delta: "Read the docs" }, { done: true }]
            .map((event) => "data: " + JSON.stringify(event) + "\n\n")
            .join(""),
        }),
      );
      await send(p, "Take a screenshot of https://react.dev/docs");
      await p
        .locator(".stream-card")
        .getByText("Completed", { exact: true })
        .waitFor();
      await p.locator(".browser-frame summary").click();
      assert.ok(
        await p
          .locator(".browser-frame img")
          .evaluate((img) => img.naturalWidth > 0),
      );
      await check(p);
      assert.equal(
        await p.getByTitle("First plan", { exact: true }).count(),
        0,
      );
      console.log(
        "PASS mocked Auth, session cookies, logout, admin denial, account isolation and two-tab SQL sync",
      );
    }
    await context.close();
    console.log("PASS production browser with local fixture", width);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await stop();
}
