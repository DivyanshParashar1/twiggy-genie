import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { resolve } from "node:path";
if (!process.env.VOICE_FIXTURE)
  throw Error(
    'Provide VOICE_FIXTURE as a short WAV saying "Find a dosa for lunch"',
  );
const b = await chromium.launch({
  channel: "chrome",
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--use-file-for-fake-audio-capture=" +
      resolve(process.env.VOICE_FIXTURE) +
      "%noloop",
  ],
});
try {
  const page = await b.newPage();
  const calls = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/"))
      calls.push([new URL(r.url()).pathname, r.status()]);
  });
  page.on("pageerror", (err) => console.log(err.message));
  await page.goto(process.env.APP_URL || "http://127.0.0.1:3000");
  await page.getByRole("button", { name: "Voice mode" }).click();
  const finish = page.getByRole("button", { name: "Finish speaking" });
  await finish.waitFor({ timeout: 6000 });
  await page.waitForTimeout(2900);
  await finish.click();
  await Promise.race([
    page.getByText("Speaking", { exact: true }).waitFor({ timeout: 25000 }),
    page.locator(".toast").waitFor({ timeout: 25000 }),
  ]);
  console.log(calls, await page.locator(".bubble,.toast").allTextContents());
  assert(await page.getByText("Speaking", { exact: true }).isVisible());
  assert.match(await page.locator(".bubble").innerText(), /dosa/i);
  assert(
    calls.some(
      ([path, status]) => path === "/api/voice/speak" && status === 200,
    ),
  );
} finally {
  await b.close();
}
