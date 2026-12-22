import type { Page, BrowserWorker } from "@cloudflare/puppeteer";
import { Problem } from "./security.ts";

export type Activity = (event: {
  stage: string;
  site?: string;
  image?: string;
}) => void;
export type Evidence = { url: string; text: string; title?: string };

// Only reviewed public documentation hosts. Never accept an origin from a tool response.
export const hosts = new Set([
  "developer.mozilla.org",
  "nextjs.org",
  "react.dev",
  "developers.cloudflare.com",
  "docs.python.org",
  "example.com",
  "en.wikipedia.org",
]);
export function publicLink(value: string) {
  try {
    const u = new URL(value);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      u.href.length > 500 ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) ||
      /\.(local|internal|localhost|home|lan)$/i.test(u.hostname)
    )
      return;
    u.hash = "";
    return u.href;
  } catch {
    return;
  }
}
export function approved(value: string) {
  const link = publicLink(value);
  return link &&
    !new URL(link).search &&
    hosts.has(new URL(link).hostname) &&
    !/[%\\]|\b(login|logout|auth|delete|unsubscribe|token|reset|admin|api)\b/i.test(
      new URL(link).pathname,
    )
    ? link
    : undefined;
}
export type Actions = { click?: string; scroll: boolean; capture: boolean };
export async function inspectPage(
  page: Page,
  start: string,
  actions: Actions,
  send: Activity,
  signal: AbortSignal,
) {
  let site = start;
  const results: Evidence[] = [];
  const snapshot = async () => {
    signal.throwIfAborted();
    if (page.url() !== site)
      throw new Problem(422, "Unexpected browser destination.");
    const text = await page.evaluate(() => {
      const section =
        document.querySelector<HTMLElement>("main, article, [role=main]") ??
        document.body;
      return section.innerText.replace(/\s+/g, " ").trim().slice(0, 6000);
    });
    if (!text) throw new Problem(422, "No readable rendered text.");
    results.push({ url: site, text });
    if (actions.capture) {
      const image = await page.screenshot({
        type: "jpeg",
        quality: 48,
        encoding: "base64",
      });
      if (image.length > 210000)
        throw new Problem(422, "Browser capture exceeded the frame limit.");
      send({ stage: "Captured rendered page", site, image });
    }
  };
  signal.throwIfAborted();
  if (!approved(site))
    throw new Problem(
      403,
      "Browser access is limited to approved public documentation sites.",
    );
  send({ stage: "Opening page", site });
  const response = await page.goto(site, {
    waitUntil: "domcontentloaded",
    timeout: 10000,
  });
  if (!response?.ok())
    throw new Problem(502, "The website did not return a readable page.");
  await snapshot();
  if (actions.click) {
    signal.throwIfAborted();
    const link = await page.evaluate((label) => {
      const anchor = Array.from(document.links).find(
        (a) => a.innerText.trim().toLowerCase() === label.toLowerCase(),
      );
      if (!anchor || anchor.hasAttribute("download")) return null;
      document
        .querySelectorAll("[data-orivelo-link]")
        .forEach((node) => node.removeAttribute("data-orivelo-link"));
      anchor.removeAttribute("ping");
      anchor.target = "_self";
      anchor.setAttribute("data-orivelo-link", "selected");
      return anchor.href;
    }, actions.click);
    const destination = link && approved(link);
    if (
      !destination ||
      destination === site ||
      new URL(destination).origin !== new URL(site).origin
    )
      throw new Problem(422, "No matching approved same-site link.");
    site = destination;
    send({ stage: "Following link", site });
    await Promise.all([
      page.waitForNavigation({ timeout: 8000, waitUntil: "domcontentloaded" }),
      page.click('a[data-orivelo-link="selected"]'),
    ]).then(([r]) => {
      if (!r?.ok()) throw new Problem(502, "Link navigation failed.");
    });
    await snapshot();
  }
  if (actions.scroll) {
    signal.throwIfAborted();
    send({ stage: "Scrolling", site });
    await page.evaluate(() =>
      window.scrollBy({ top: window.innerHeight * 0.8, behavior: "instant" }),
    );
    results.pop();
    await snapshot();
  }
  return results;
}

export async function browseMany(
  sites: string[],
  actions: Actions,
  send: Activity,
  signal: AbortSignal,
) {
  const validSites = sites.filter((s) => approved(s));
  if (!validSites.length || validSites.length !== sites.length)
    throw new Problem(403, "Unapproved browser destination.");
  if (process.env.ORIVELO_BROWSER_FREE !== "1")
    throw new Problem(
      503,
      "Browser unavailable. Free Browser Run is not enabled.",
    );
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const binding = (
    getCloudflareContext().env as { ORIVELO_BROWSER?: BrowserWorker }
  ).ORIVELO_BROWSER;
  if (!binding) throw new Problem(503, "Browser binding unavailable.");
  const { launch } = await import("@cloudflare/puppeteer");
  signal.throwIfAborted();
  const allowedDomains = [
    ...new Set(validSites.map((s) => new URL(s).hostname)),
  ];
  const browser = await launch(binding, {
    guardrails: { allowedDomains },
  });
  const close = () => {
    void browser.close().catch(() => {});
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    const collected: Evidence[] = [];
    for (const site of validSites) {
      signal.throwIfAborted();
      const page = await browser.newPage();
      try {
        await page.setViewport({ width: 960, height: 620 });
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        let requests = 0;
        const origin = new URL(site).origin;
        page.on("request", (req) => {
          const link = approved(req.url());
          const allowed =
            ++requests <= 32 &&
            link &&
            new URL(link).origin === origin &&
            req.method() === "GET" &&
            !req.redirectChain().length &&
            req.frame() === page.mainFrame() &&
            ["document", "stylesheet", "image", "font"].includes(
              req.resourceType(),
            );
          void (allowed ? req.continue() : req.abort()).catch(() => {});
        });
        collected.push(...(await inspectPage(page, site, actions, send, signal)));
      } finally {
        await page.close().catch(() => {});
      }
    }
    return collected;
  } finally {
    signal.removeEventListener("abort", close);
    await browser.close().catch(() => {});
  }
}

export async function browse(
  site: string,
  actions: Actions,
  send: Activity,
  signal: AbortSignal,
) {
  return browseMany([site], actions, send, signal);
}
