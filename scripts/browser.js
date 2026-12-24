import { chromium } from "playwright-core";
export const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
export const page = await browser.newPage({
  viewport: { width: 1280, height: 890 },
});
page.on("pageerror", (e) => console.error(e.message));
await page.goto("http://127.0.0.1:" + (process.env.PORT || 8080));
await page.waitForTimeout(650);
