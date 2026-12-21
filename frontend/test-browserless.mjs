
import { chromium } from "playwright-core";

const token = process.env.BROWSERLESS_TOKEN;

if (!token) {
  throw new Error("BROWSERLESS_TOKEN is missing");
}

let browser;

try {
  console.log("Connecting to Browserless...");

  browser = await chromium.connectOverCDP(
    `wss://production-sfo.browserless.io?token=${token}`
  );

  const context = browser.contexts()[0];
  const page = await context.newPage();

  console.log("Opening test website...");

  await page.goto("https://example.com", {
    waitUntil: "domcontentloaded",
    timeout: 30000
  });

  console.log("Browserless connection successful!");
  console.log("Page title:", await page.title());

  await page.close();

} catch (error) {
  // Playwright errors can echo the connection URL, so never print the token.
  console.error("Browserless connection failed:", String(error.message).split(token).join("[redacted]").replace(/token=[^&\s]+/gi, "token=[redacted]"));
  process.exitCode = 1;

} finally {
  if (browser) {
    await browser.close();
  }
}
