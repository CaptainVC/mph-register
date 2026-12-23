// Font fallback selections must keep their CSS priority and survive a settings save.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const BASE = process.env.MPH_BASE_URL || "http://127.0.0.1:5152";
const defaults = {
  Calibri: "Calibri, Carlito, \"Segoe UI\", Arial, sans-serif",
  "Arial Narrow": "\"Arial Narrow\", \"Liberation Sans Narrow\", \"Helvetica Neue Condensed\", Arial, sans-serif",
  Algerian: "Algerian, Castellar, \"Times New Roman\", serif",
};

async function call(method, body) {
  const response = await fetch(`${BASE}/api/settings`, {
    method, headers: { "X-MPH-Request": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, `${method} settings: ${await response.clone().text()}`);
  return response.json();
}

(async () => {
  const original = await call("GET");
  const browser = await chromium.launch({ channel: process.env.MPH_BROWSER_CHANNEL || "msedge", headless: true });
  try {
    await call("PUT", { print: { ...original.print, fontFallbacks: defaults } });
    if (!original.firm.name || !/^\d{2}$/.test(original.firm.homeStateCode)) {
      await call("PUT", { firm: { ...original.firm, name: "FONT TEST FIRM", homeStateCode: "08" } });
    }
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    await page.goto(BASE);
    await page.waitForFunction(() => document.documentElement.classList.contains("ready"));
    await page.locator("#menuToggle").click();
    await page.locator("#menuSettings").click();
    await page.locator('#settingsNav a[href="#set-print"]').click();
    const control = page.locator("#print-font-calibri");
    await control.waitFor();
    for (const [id, names] of [
      ["calibri", ["Calibri", "Carlito", "Segoe UI", "Arial", "sans-serif"]],
      ["arial-narrow", ["Arial Narrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Arial", "sans-serif"]],
      ["algerian", ["Algerian", "Castellar", "Times New Roman", "serif"]],
    ]) {
      const dropdown = page.locator(`#print-font-${id}`);
      assert.deepEqual(await dropdown.locator("..").locator(".font-order li span").allTextContents(), names);
      await dropdown.click();
      const list = page.locator(`#${await dropdown.getAttribute("aria-controls")}`);
      assert.equal(await list.getAttribute("aria-multiselectable"), "true");
      assert.deepEqual(await list.locator('[aria-selected="true"]').allTextContents(), names);
      await dropdown.press("Escape");
    }

    const save = async () => {
      const oldControl = await control.elementHandle();
      await page.locator("#firm-save").click();
      await page.waitForFunction((element) => !element.isConnected, oldControl);
    };
    await save();
    assert.deepEqual((await call("GET")).print.fontFallbacks, defaults);

    const picker = control.locator("..");
    await picker.locator(".font-order li span").first().click();
    assert.equal(await control.getAttribute("aria-expanded"), "true");
    await control.press("Escape");
    const removeCalibri = picker.getByRole("button", { name: "Remove font Calibri" });
    await removeCalibri.focus();
    await removeCalibri.press("Enter");
    assert.equal(await control.evaluate((element) => document.activeElement === element), true);
    await control.press("Enter");
    const list = page.locator(`#${await control.getAttribute("aria-controls")}`);
    await list.getByText("Carlito", { exact: true }).click();
    await list.getByText("Times New Roman", { exact: true }).click();
    await list.getByText("Calibri", { exact: true }).click();
    await control.press("Escape");
    assert.deepEqual(await picker.locator(".font-order li span").allTextContents(),
      ["Segoe UI", "Arial", "sans-serif", "Times New Roman", "Calibri"]);
    await save();
    assert.equal((await call("GET")).print.fontFallbacks.Calibri, "\"Segoe UI\", Arial, sans-serif, \"Times New Roman\", Calibri");
    assert.deepEqual(await picker.locator(".font-order li span").allTextContents(),
      ["Segoe UI", "Arial", "sans-serif", "Times New Roman", "Calibri"]);

    await page.setViewportSize({ width: 650, height: 900 });
    assert.equal(await picker.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return [...element.querySelectorAll(".font-order li")].every((chip) => {
        const rect = chip.getBoundingClientRect();
        return rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      });
    }), true);

    await call("PUT", { print: { ...original.print, fontFallbacks: { ...defaults, Calibri: "\"Custom, Font\", Calibri, serif" } } });
    await page.reload();
    await page.locator("#menuToggle").click();
    await page.locator("#menuSettings").click();
    await page.locator('#settingsNav a[href="#set-print"]').click();
    await control.waitFor();
    assert.deepEqual(await control.locator("..").locator(".font-order li span").allTextContents(), ["Custom, Font", "Calibri", "serif"]);
    await save();
    assert.equal((await call("GET")).print.fontFallbacks.Calibri, "\"Custom, Font\", Calibri, serif");

    for (const name of ["Custom, Font", "Calibri", "serif"]) await picker.getByRole("button", { name: `Remove font ${name}` }).click();
    assert.equal(await control.textContent(), "Choose fonts");
    await page.locator('#settingsNav a[href="#set-rules"]').click();
    await page.locator("#firm-save").click();
    assert.equal(await page.locator("#set-print").isVisible(), true);
    assert.equal(await control.evaluate((element) => element === document.activeElement), true);
    assert.match(await page.locator("#firmForm .form-message").textContent(), /Choose at least one font/);
    assert.equal((await call("GET")).print.fontFallbacks.Calibri, "\"Custom, Font\", Calibri, serif");
    console.log("PASS: ordered chips, keyboard removal, reselection priority, narrow layout, custom font, save/reload and empty-list validation.");
  } finally {
    await browser.close();
    await call("PUT", { print: original.print });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
