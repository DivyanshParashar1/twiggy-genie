import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { createApp } from "./server.js";
import { once } from "node:events";
process.env.LLM_DISABLED = "1";
const app = createApp(":memory:"),
  server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:" + server.address().port);
  const click = (name) =>
    page
      .getByRole("button", { name, exact: typeof name === "string" })
      .first()
      .click();
  const send = async (text) => {
    await page.locator("textarea").fill(text);
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/chat")),
      page.locator("textarea").press("Enter"),
    ]);
  };
  const nav = async (name) => {
    await click("Open navigation");
    await click(name);
  };
  const checkWidth = async () =>
    assert(
      await page
        .locator(".drawer")
        .evaluate((x) => x.scrollWidth <= x.clientWidth),
    );
  await send("I don't want dairy in my food");
  await page.getByText(/rest of this chat/).waitFor();
  await page.reload();
  await send("Show me paneer");
  const latest = page.locator("article").last();
  await latest
    .getByRole("button", { name: /^Add 1 ×/ })
    .first()
    .waitFor();
  await send("Which would you pick?");
  const comparison = page.locator("article").nth(1);
  await comparison
    .getByRole("button", { name: /^Add 1 ×/ })
    .first()
    .click();
  await page.getByText("Review order", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await click("Clear basket");
  await page.getByText(/Your cart is empty/).waitFor();
  await click("Close");
  await nav("New chat");
  await page.locator(".home").waitFor();
  assert.equal(await page.locator("article").count(), 0);
  await click("Plan a party");
  await page.getByLabel("Party size").fill("12");
  await page.getByLabel(/favourite dishes/).fill("Chinese");
  await page.getByLabel(/Total budget/).fill("1");
  await click("Plan my party");
  await page.getByText(/over budget/).waitFor();
  await page.getByLabel(/Total budget/).fill("5000");
  await page.getByLabel(/Include a dessert/).check();
  await click("Plan my party");
  await page.getByText("Party menu for 12").waitFor();
  await checkWidth();
  await click("Edit party details");
  assert.equal(await page.getByLabel("Party size").inputValue(), "12");
  await click("Plan my party");
  await click(/Add basket/);
  await page.getByText("Review order", { exact: true }).waitFor();
  page.once("dialog", (dialog) => dialog.accept());
  await click("Clear basket");
  await page.getByText(/Your cart is empty/).waitFor();
  await click("Close");
  const optimization = page.getByRole("switch", { name: "Order optimization" });
  for (const enabled of [true, false]) {
    await click("Bengaluru");
    await optimization.waitFor();
    assert.equal(await optimization.isChecked(), enabled);
    await optimization.click();
    await checkWidth();
    await click("Save profile");
    await optimization.waitFor({ state: "hidden" });
    await page.reload();
  }
  await send("My friend Priya likes dosa");
  await send("Dinner for me and Priya under ₹500");
  await click("Open meal planner");
  await page
    .getByText(/Fewest restaurants/)
    .first()
    .waitFor();
  await checkWidth();
  await click(/Add basket/);
  await click("Swap dish");
  await click("Replace dish");
  await click("Review order");
  await click(/Yes, place order/);
  await page.getByText(/Live updates/).waitFor();
  await page.getByText(/Order timeline/).click();
  await click("Cancel order");
  await page
    .getByText(/CANCELLED/)
    .first()
    .waitFor();
  await click("Close");
  await nav("My assistant");
  await click("Save reminder");
  await page.getByText(/Reminder saved/).waitFor();
  await click("Learning on");
  await page.getByText("Learning off").waitFor();
  await checkWidth();
  await click("Close");
  await nav("Agent activity");
  await click("Evaluation");
  await page.getByText("All cases", { exact: true }).waitFor();
  await checkWidth();
  await click("Close");
  await send("Suggest a chocolate brownie");
  await page
    .locator("article")
    .filter({ hasText: /Chocolate Brownie/ })
    .locator(".add")
    .click();
  await page
    .locator(".drawer")
    .getByText(/1 restaurant\b/)
    .waitFor();
  await click("Close");
  await send("Suggest gulab jamun");
  const picks = page.locator("article").filter({ hasText: /Gulab Jamun/ });
  await picks.getByText("Restaurant in your cart", { exact: true }).waitFor();
  assert.equal(await picks.locator(".add").count(), 2);
  assert.deepEqual(errors, []);
  console.log(
    "Order optimization, group chat, planner, substitutions, checkout, live tracking, reminders, privacy and evaluation passed in mobile Chrome.",
  );
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
  app.locals.db.close();
}
