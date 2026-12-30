import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";

test("guest catalog, category, responsive layout and keyboard sign-in", async (t) => {
  const browser = await chromium.launch({ channel: "chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.name));
  await page.goto(process.env.E2E_URL ?? "http://localhost:3004/");
  const signIn = page.getByRole("banner").getByRole("button", { name: "Sign in to lend or borrow" });
  const heroSignIn = page.locator("#main .hero").getByRole("button", { name: "Sign in to lend or borrow" });
  await signIn.waitFor();
  await heroSignIn.waitFor();
  await page.getByRole("heading", { name: "Share tools with your neighbors." }).waitFor();
  const filter = page.getByLabel("Filter by category");
  await filter.selectOption("Garden");
  await page.locator("article,.empty").first().waitFor();
  assert.equal(await filter.inputValue(), "Garden");
  assert.equal(await page.locator("article p,article button,article .meta").count(), 0);
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 810 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok((await signIn.boundingBox()).height >= 44);
    assert.ok((await heroSignIn.boundingBox()).height >= 44);
  }
  await signIn.focus();
  await page.keyboard.press("Enter");
  await page.locator("[role=dialog],.cl-modalContent").first().waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".cl-modalContent").first().waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
});
