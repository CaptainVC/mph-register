// Settings sections show one card at a time without losing edits between sections.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const BASE = process.env.MPH_BASE_URL || "http://127.0.0.1:5152";

async function settings(method = "GET", body) {
  const response = await fetch(`${BASE}/api/settings`, {
    method, headers: { "X-MPH-Request": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, `${method} settings: ${await response.clone().text()}`);
  return response.json();
}

(async () => {
  const original = await settings();
  if (!original.firm.name || !/^\d{2}$/.test(original.firm.homeStateCode)) {
    await settings("PUT", { firm: { ...original.firm, name: "SETTINGS TEST FIRM", homeStateCode: "08" } });
  }
  const before = await settings();
  const browser = await chromium.launch({ channel: process.env.MPH_BROWSER_CHANNEL || "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(BASE);
    await page.locator("html.ready").waitFor();
    await page.locator("#menuToggle").click();
    await page.locator("#menuSettings").click();
    const links = page.locator("#settingsNav a");
    await links.first().waitFor();
    assert.equal(await links.count(), 10);
    assert.deepEqual(await page.locator("#firmForm > .card:visible").evaluateAll((cards) => cards.map((card) => card.id)), ["set-firm"]);

    await page.locator("#firm-name").fill("SETTINGS SECTION TEST");
    for (const link of await links.all()) {
      const id = (await link.getAttribute("href")).slice(1);
      await link.click();
      assert.deepEqual(await page.locator("#firmForm > .card:visible").evaluateAll((cards) => cards.map((card) => card.id)), [id]);
      assert.equal(await link.getAttribute("aria-current"), "page");
    }

    const rules = page.locator('#settingsNav a[href="#set-rules"]');
    await rules.focus();
    await rules.press("Enter");
    await page.locator("#rule-rowsPerBill").fill("9");
    await page.locator('#settingsNav a[href="#set-firm"]').click();
    assert.equal(await page.locator("#firm-name").inputValue(), "SETTINGS SECTION TEST");
    await rules.click();
    await page.locator("#firm-save").click();
    await page.waitForFunction(() => document.getElementById("toasts").textContent.includes("Settings saved"));
    assert.equal(await rules.getAttribute("aria-current"), "page");
    assert.equal(await page.locator("#set-rules").isVisible(), true);
    const saved = await settings();
    assert.equal(saved.firm.name, "SETTINGS SECTION TEST");
    assert.equal(saved.billRules.rowsPerBill, 9);

    await page.locator('#settingsNav a[href="#set-numbers"]').click();
    const nextYear = saved.fy === "25-26" ? "24-25" : "25-26";
    const oldYear = await page.locator("#firm-fy").elementHandle();
    await page.locator("#firm-fy").fill(nextYear);
    await page.locator("#firm-fy").dispatchEvent("change");
    await page.waitForFunction((element) => !element.isConnected, oldYear);
    await page.waitForFunction((fy) => document.querySelector("#firm-fy")?.value === fy, nextYear);
    assert.equal(await page.locator("#set-numbers").isVisible(), true);
    await page.locator('#settingsNav a[href="#config-file"]').click();
    await page.locator("#config-reload").click();
    await page.waitForFunction(() => document.getElementById("toasts").textContent.includes("Config file read again"));
    assert.equal(await page.locator("#config-file").isVisible(), true);
    assert.deepEqual(errors, []);
    console.log("PASS: one section visible, keyboard navigation, pending edits, save and section retention.");
  } finally {
    await browser.close();
    await settings("PUT", { firm: before.firm, billRules: before.billRules });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
