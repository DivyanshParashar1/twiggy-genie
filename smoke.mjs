import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const b = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await b.newPage({ viewport: { width: 1366, height: 820 } });
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => console.error(e));
  await page.goto(process.env.APP_URL ?? "http://127.0.0.1:3000");
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  const send = async (text) => {
    await page.locator("textarea").fill(text);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/chat")),
      page.locator("textarea").press("Enter"),
    ]);
    await page.waitForTimeout(180);
  };
  await page.locator("textarea").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "/tmp/genie-home.png" });
  await send("My mom is vegetarian and loves dosa");
  await send("Find lunch for Mom");
  console.log(await page.locator("article").allTextContents());
  await page.locator("article .add").first().click();
  await click("Review order");
  await click(
    "Yes, place order · " +
      (await page.locator(".drawer h3").textContent()).split(" ")[1],
  );
  await page.getByText(/PLACED/).waitFor();
  await click("Close");
  await click("New chat");
  await page.reload();
  await click("My people");
  await page.locator(".drawer").getByText("Mom", { exact: true }).waitFor();
  await click("Close");
  await click("AI costs");
  await page.getByText("Routed vs single model").waitFor();
  if (
    (await page.request.get(new URL("/benchmark.json", page.url()).href)).ok()
  ) {
    await page.getByText(/Projected per 1,000 tasks/).waitFor();
    console.log(await page.locator(".notice").first().innerText());
  }
  await click("Close");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "/tmp/genie-mobile.png" });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  console.log("Smoke passed");
} finally {
  await b.close();
}
