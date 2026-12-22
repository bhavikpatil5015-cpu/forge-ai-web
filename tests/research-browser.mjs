import assert from "node:assert/strict";
import { inspectPage } from "../src/server/browser.ts";

export async function verifyBrowser(browser) {
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body:
          route.request().url() === "https://react.dev/"
            ? '<main>Hello <a href="/docs">Docs</a></main>'
            : '<main style="height:2200px">Read the docs</main>',
      }),
    );
    // Adapt Playwright's binary screenshot API to Puppeteer's base64 option.
    const adapter = {
      url: () => page.url(),
      goto: page.goto.bind(page),
      evaluate: page.evaluate.bind(page),
      waitForNavigation: page.waitForNavigation.bind(page),
      click: page.click.bind(page),
      screenshot: async ({ type, quality }) =>
        (await page.screenshot({ type, quality })).toString("base64"),
    };
    const frames = [];
    const evidence = await inspectPage(
      adapter,
      "https://react.dev/",
      { click: "Docs", capture: true, scroll: true },
      (event) => {
        if (event.image) frames.push(event);
      },
      new AbortController().signal,
    );
    assert.equal(evidence[1].text, "Read the docs");
    assert.equal(frames.length, 3);
    assert.equal(frames[2].site, "https://react.dev/docs");
    assert.ok(frames.every((frame) => frame.image.startsWith("/9j/")));
    assert.notEqual(frames[1].image, frames[2].image);
    assert.ok(await page.evaluate(() => scrollY > 0));
    console.log(
      "Verified rendered Chromium navigation, click, scroll and JPEGs",
    );
    return frames;
  } finally {
    await context.close();
  }
}
