// Exercises Settings → Data & backup (download, clear all data keeping metadata/bill numbers, and restore)
// plus default feature visibility against a fresh test data folder.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { chromium } = require("playwright-core");

const BASE = process.env.MPH_BASE_URL || "http://127.0.0.1:5152";

async function call(path, method = "GET", body) {
  const response = await fetch(BASE + path, {
    method,
    headers: { "X-MPH-Request": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.ok(response.ok, `${method} ${path}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function seed() {
  await call("/api/settings", "PUT", {
    firm: { name: "DATA TEST FIRM", homeStateCode: "08", homeStateName: "Rajasthan" },
  });
  await call("/api/masters/group", "POST", { name: "DT GROUP", active: true });
  await call("/api/masters/finish", "POST", { name: "DT FIN", active: true, group: "DT GROUP", color: "black" });
  await call("/api/masters/party", "POST", {
    name: "DATA TEST PARTY", active: true, discount: 5, billingStyle: "Standard", color: "black",
  });
  await call("/api/masters/party/rate", "PUT", { party: "DATA TEST PARTY", finish: "DT FIN", rate: 80 });
  const entry = await call("/api/entries", "POST", {
    registerMonth: "2026-10", inwardNo: 1, entryDate: "2026-10-05",
    party: "DATA TEST PARTY", designNo: "D1", lotNo: "L1", than: 10, finish: "DT FIN",
    dispatches: [{ qty: 10, gatePass: "GP1", date: "2026-10-06" }],
  });
  const bills = await call("/api/billing/build", "POST", {
    party: "DATA TEST PARTY", month: "2026-10", entryIds: [entry.id],
    billDate: "2026-10-31", periodFrom: "2026-10-01", periodTo: "2026-10-31",
  });
  await call("/api/billing/save", "POST", { invoices: bills });
}

(async () => {
  await seed();
  const browser = await chromium.launch({ channel: process.env.MPH_BROWSER_CHANNEL || "msedge", headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true, colorScheme: "dark" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto(BASE);
    await page.waitForFunction(() => document.documentElement.classList.contains("ready"));

    assert.ok(await page.locator("#view-register").isVisible());
    assert.deepEqual(await page.locator(".tab:visible").allTextContents(), ["Inward", "Bills", "Masters", "Import"]);
    assert.equal(await page.locator('.tab[data-view="aawak"]').isVisible(), false, "Aawak hidden by default");
    assert.equal(await page.locator('.tab[data-view="dashboard"]').isVisible(), false, "Dashboard hidden by default");
    assert.equal(await page.locator('.tab[data-view="bills"]').isVisible(), true, "Bills visible by default");
    assert.deepEqual(await page.locator("#inwardTabs button:visible").allTextContents(), ["Register", "Party-wise"]);
    assert.equal(await page.locator('.tab[data-view="import"]').isVisible(), true, "Import Excel visible by default");

    // Theme choices default to light, save across reloads, and restore the last choice on an error.
    await page.locator("#menuToggle").click();
    assert.equal(await page.locator("#workspaceSwitch, #quickThemeToggle").count(), 0);
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    assert.equal(await page.locator("#themeLight").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#themeDark").getAttribute("aria-pressed"), "false");
    await page.locator("#themeDark").click();
    await page.locator("#themeDark:enabled").waitFor();
    assert.equal(await page.locator("#themeLight").getAttribute("aria-pressed"), "false");
    assert.equal(await page.locator("#themeDark").getAttribute("aria-pressed"), "true");
    assert.equal((await call("/api/settings")).display.theme, "dark");
    await page.reload();
    await page.locator("html.ready").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await page.evaluate(() => localStorage.removeItem("mph-theme"));
    await page.reload();
    await page.locator("html.ready").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    await page.locator("#menuToggle").click();
    assert.equal(await page.locator("#themeDark").getAttribute("aria-pressed"), "true");
    await page.route("**/api/settings", async (route) => {
      if (route.request().method() === "PUT") await route.fulfill({ status: 500, body: "Save failed" });
      else await route.continue();
    });
    await page.locator("#themeLight").click();
    await page.locator("#themeLight:enabled").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
    assert.equal(await page.locator("#themeDark").getAttribute("aria-pressed"), "true");
    assert.equal(await page.locator("#themeLight").getAttribute("aria-pressed"), "false");
    assert.ok((await page.locator("#toasts").textContent()).includes("Could not save the dark mode choice"));
    await page.unroute("**/api/settings");
    await page.locator("#themeLight").focus();
    await page.locator("#themeLight").press("Space");
    await page.locator("#themeLight:enabled").waitFor();
    assert.equal(await page.locator("html").getAttribute("data-theme"), "light");
    assert.equal((await call("/api/settings")).display.theme, "light");
    for (const [button, lang] of [["#langHi", "hi"], ["#langEn", "en"]]) {
      await Promise.all([
        page.waitForResponse((response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT"),
        page.locator(button).click(),
      ]);
      if (lang === "hi") assert.equal(await page.locator("#themeLight").textContent(), "☀ लाइट");
    }

    // Open Settings → Data & backup.
    await page.locator("#menuSettings").click();
    await page.locator('#settingsNav a[href="#set-data-file"]').click();
    await page.locator("#set-data-file").waitFor();
    assert.equal(await page.locator("#display-theme").count(), 0);
    const cardText = await page.locator("#set-data-file").textContent();
    assert.ok(cardText.includes("Inward entries: 1"), cardText);
    assert.ok(cardText.includes("Bills: 1"), cardText);

    // Download a standalone backup copy.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#data-download").click(),
    ]);
    const backupFile = await download.path();
    assert.ok(download.suggestedFilename().endsWith(".db"), download.suggestedFilename());
    const savedCopy = `${backupFile}.db`;
    fs.copyFileSync(backupFile, savedCopy);

    // Clear all data via the confirmation drawer (requires typing CLEAR).
    await page.locator("#data-clear-open").click();
    await page.locator("#clearDataDrawer[open]").waitFor();
    assert.equal(await page.locator("#clearConfirmRun").isDisabled(), true, "cannot clear before typing CLEAR");
    assert.equal(await page.locator("#clearDownloadFirst").isChecked(), true, "download-first is checked by default");
    await page.locator("#clearDownloadFirst").uncheck();
    await page.locator("#clearConfirmInput").fill("CLEAR");
    assert.equal(await page.locator("#clearConfirmRun").isEnabled(), true);
    await page.locator("#clearConfirmRun").click();
    await page.waitForFunction(() => !document.querySelector("#clearDataDrawer").open);
    await page.locator("#data-empty-note").waitFor();
    assert.equal(await page.locator("#data-clear-open").isDisabled(), true);

    // Config & next bill number stayed intact after clearing.
    assert.equal(await page.locator("#firm-name").inputValue(), "DATA TEST FIRM");
    assert.equal(await page.locator("#firm-next").inputValue(), "2");
    assert.ok((await page.locator("#appInfo").textContent()).includes("0 entries"));

    // Restore from the downloaded .db file: preview first, then commit.
    await page.locator("#data-restore-file").setInputFiles(savedCopy);
    await page.locator("#data-restore-run").waitFor();
    const previewText = await page.locator("#data-restore-preview").textContent();
    assert.ok(previewText.includes("Inward entries: 1"), previewText);
    assert.ok(previewText.includes("Bills: 1"), previewText);
    await page.locator("#data-restore-run").click();
    await page.waitForFunction(() => document.getElementById("appInfo").textContent.includes("1 entries"));
    assert.ok((await page.locator("#set-data-file").textContent()).includes("Bills: 1"));

    fs.unlinkSync(savedCopy);
    assert.deepEqual(errors, []);
    console.log("PASS: default feature visibility, download backup, clear all data keeping metadata/bill numbers, and restore data file.");
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
