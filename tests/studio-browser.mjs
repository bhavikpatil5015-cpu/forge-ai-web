import { BRAND } from "../src/lib/brand.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { startFixture } from "./fixture.mjs";
const { baseURL, stop, accounts } = await startFixture(3457);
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
try {
  for (const width of [390, 768, 1440]) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 900 },
    });
    const p = await context.newPage();
    p.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    p.setDefaultTimeout(12000);
    const email = "studio" + width + "@example.com";
    await p.goto("/auth");
    await p.locator('[name="email"]').fill(email);
    await p.locator('[name="password"]').fill("fixture-only");
    await button(p, "Sign in").click();
    await input(p).waitFor();
    const user = accounts.get(email).id;
    await nav(p, BRAND.products.studio);
    await button(p, "Create project").click();
    await p.getByPlaceholder("Project name…").fill("Browser project");
    await button(p, "Create").click();
    await p.getByLabel("Edit index.html").waitFor();
    await p
      .getByText(/CodeGraph [1-9]\d* indexed/)
      .first()
      .waitFor();
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await p.getByRole("tab", { name: "Preview" }).click();
    await p
      .frameLocator('iframe[title="Project preview"]')
      .locator("h1")
      .waitFor();
    assert.equal(await p.locator("iframe").getAttribute("sandbox"), "allow-scripts");
    await p.getByText(/Browser project ready/).waitFor();
    if (width <= 768) {
      await p.getByRole("button", { name: "Show explorer" }).click();
    }
    await p.getByTitle("app.js", { exact: true }).click();
    if (width <= 768) {
      const hideBtn = p.getByRole("button", { name: "Hide explorer" });
      if (await hideBtn.count()) await hideBtn.click();
    }
    const editor = p.getByLabel("Edit app.js");
    await editor.click();
    await p.keyboard.press("Control+a");
    await p.keyboard.insertText('console.log("browser check")');
    await p.getByText("Autosaved app.js").waitFor();
    const run = p.getByRole("tab", { name: "Run & debug" });
    await run.click();
    await p
      .getByLabel("Review focus or requirement")
      .fill("Fix website and improve mobile layout");
    await p.getByText(/Project memory ·/).click();
    await p
      .getByLabel("Remember project note")
      .selectOption({ label: "Keep data local" });
    await button(p, "Prepare local plan").click();
    await p
      .locator("pre")
      .filter({ hasText: "Apply project constraint · Keep data local" })
      .waitFor();
    await button(p, "Forget project notes").click();
    await button(p, "Run JS").click();
    const state = async (s) =>
      p.waitForFunction(
        ({ key, s }) =>
          JSON.parse(localStorage.getItem(key) || "null")?.state === s,
        { key: "forge:studio-task:" + user, s },
      );
    await state("completed");
    await nav(p, BRAND.products.agent);
    await p.locator(".agent-tools-disclosure > summary").click();
    await p
      .locator(".task-console")
      .getByText(/app.js · exit 0/)
      .first()
      .waitFor();
    await p.reload();
    await p.locator(".agent-tools-disclosure > summary").click();
    await p
      .locator(".task-console")
      .getByText(/browser check/)
      .first()
      .waitFor();
    if (width === 1440) {
      p.on("dialog", (dialog) => dialog.accept());
      const dev = p.getByLabel("Development task", { exact: true });
      const tool = async (command, expected) => {
        await dev.fill(command);
        await dev.press("Enter");
        await p
          .locator('section[aria-label="Development Agent"] pre')
          .filter({ hasText: expected })
          .first()
          .waitFor({ timeout: 25000 });
      };
      await tool("/search_code browser", "app.js");
      await tool(
        '/create_file {"path":"check.ts","content":"const num:number=42;console.log(num)"}',
        "check.ts",
      );
      await tool('/run_script {"path":"check.ts"}', '"exitCode": 0');
      await tool("/git_init", "main");
      await tool("/git_commit browser", /[a-f0-9]{40}/);
      await tool("/git_log", "browser");
      await nav(p, BRAND.products.studio);
      if (width <= 768) {
      await p.getByRole("button", { name: "Show explorer" }).click();
    }
    await p.getByTitle("app.js", { exact: true }).click();
    if (width <= 768) {
      const hideBtn = p.getByRole("button", { name: "Hide explorer" });
      if (await hideBtn.count()) await hideBtn.click();
    }
      await editor.click();
      await p.keyboard.press("Control+a");
      await p.keyboard.insertText("while(true){}");
      await run.click();
      await button(p, "Run JS").click();
      await button(p, "Stop task").click();
      await state("cancelled");
    }
    console.log("Studio passed", width);
    await context.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await stop();
}
