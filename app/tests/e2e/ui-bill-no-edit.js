// Run against a fresh test data directory; this scenario creates entries and saves bills.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const BASE = process.env.MPH_BASE_URL || "http://127.0.0.1:5152";
const FIRST = "BILL NO EDIT FIRST";
const SECOND = "BILL NO EDIT SECOND";

async function call(path, method = "GET", body) {
  const response = await fetch(BASE + path, {
    method, headers: { "X-MPH-Request": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(json)}`);
  return json;
}

const serialOf = (invoiceNo) => Number(/(\d+)$/.exec(invoiceNo)[1]);

async function seed() {
  await call("/api/masters/group", "POST", { name: "BILL NO EDIT GROUP", active: true });
  await call("/api/masters/finish", "POST", { name: "BILL NO EDIT FINISH", active: true, group: "BILL NO EDIT GROUP", color: "black" });
  await call("/api/masters/style", "POST", {
    name: "BILL NO EDIT STYLE", gpnColumn: "gatePass", dnColumn: "designNo", lotColumn: "lotNo",
    lines: "onePerEntry", order: "inward", combineSmallEntries: false,
  });
  const entries = {};
  for (const [index, party] of [FIRST, SECOND].entries()) {
    await call("/api/masters/party", "POST", { name: party, active: true, discount: 0, billingStyle: "BILL NO EDIT STYLE", color: "black" });
    await call("/api/masters/party/rate", "PUT", { party, finish: "BILL NO EDIT FINISH", rate: 100 });
    entries[party] = await call("/api/entries", "POST", {
      registerMonth: "2026-11", inwardNo: 8900 + index, entryDate: "2026-11-02", party,
      designNo: `NUM${index}`, lotNo: `L${index}`, than: 10, finish: "BILL NO EDIT FINISH",
      dispatches: [{ qty: 10, gatePass: `GN${index}`, date: "2026-11-03" }],
    });
  }
  const drafts = await call("/api/billing/build", "POST", {
    party: FIRST, month: "2026-11", entryIds: [entries[FIRST].id], billDate: "2026-11-20", periodFrom: "2026-11-01", periodTo: "2026-11-30",
  });
  const [bill] = await call("/api/billing/save", "POST", { invoices: drafts });
  return serialOf(bill.invoiceNo);
}

(async () => {
  const taken = await seed();
  const browser = await chromium.launch({ channel: process.env.MPH_BROWSER_CHANNEL || "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1268, height: 900 } });
    await page.clock.install({ time: new Date("2026-11-21T12:00:00") });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(BASE);
    await page.waitForFunction(() => document.documentElement.classList.contains("ready"));
    await page.locator('[data-view="bills"]').click();
    await page.locator("#toBillList button").filter({ hasText: SECOND }).click();
    await page.waitForFunction(() => !document.querySelector("#makeBills").disabled);
    await page.locator("#makeBills").click();

    const input = page.locator("#billNo0");
    await input.waitFor();
    await page.waitForFunction(() => document.querySelector("#billNo0").value !== "");
    assert.equal(await input.inputValue(), String(taken + 1), "the next free number is shown before saving");
    assert.equal(await page.locator(".bill-no-problem").textContent(), "");

    const discount = page.locator("#billDiscount0");
    assert.equal(await discount.inputValue(), "0", "the party discount is the initial value");
    await discount.fill("10");
    await page.waitForFunction(() => document.querySelector("#draftArea .bill-totals").textContent.includes("10%"));
    assert.match(await page.locator("#draftArea .bill-totals").textContent(), /₹100\.00/, "the discount amount is recalculated");

    // A number that a saved bill already has is refused on screen and nothing is saved.
    await input.fill(String(taken));
    await page.locator(".bill-no-problem").filter({ hasText: "already used" }).waitFor();
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    await page.locator("#saveBills").click();
    await page.locator("#billMessage").filter({ hasText: "already used" }).waitFor();
    assert.match(await page.locator("#billMessage").textContent(), /already used/);
    assert.equal((await call("/api/invoices?party=" + encodeURIComponent(SECOND))).length, 0);

    const billDate = page.locator("#draftBillDate0");
    const from = page.locator("#draftPeriodFrom0");
    const to = page.locator("#draftPeriodTo0");
    const iso = (locator) => locator.evaluate((element) => element.value);
    assert.deepEqual(await Promise.all([billDate, from, to].map(iso)), ["2026-11-30", "2026-11-01", "2026-11-30"]);

    await from.fill("");
    await page.locator("#saveBills").click();
    assert.equal(await from.evaluate((element) => element.validity.valueMissing), true);
    assert.equal((await call("/api/invoices?party=" + encodeURIComponent(SECOND))).length, 0);
    await from.fill("10/12/2026");
    await to.fill("01/12/2026");
    await page.locator("#saveBills").click();
    assert.match(await page.locator("#billMessage").textContent(), /before the 'from' date/);
    await from.fill("15/10/2026");
    await to.fill("10/12/2026");

    // A calculation started before a date edit must not put its older dates back.
    let releaseCalculation;
    let calculationStarted;
    const started = new Promise((resolve) => { calculationStarted = resolve; });
    const release = new Promise((resolve) => { releaseCalculation = resolve; });
    await page.route("**/api/billing/compute", async (route) => {
      const response = await route.fetch();
      calculationStarted();
      await release;
      await route.fulfill({ response });
    }, { times: 1 });
    await discount.fill("12");
    await started;
    await billDate.fill("04/04/2027");
    releaseCalculation();
    await page.waitForFunction(() => document.querySelector("#draftArea .bill-totals").textContent.includes("12%"));
    assert.equal(await iso(billDate), "2027-04-04");
    await page.waitForFunction(() => billsState.numbers[0]?.fy === "27-28" && document.querySelector("#billNo0").getAttribute("aria-invalid") === "false");
    assert.equal(await input.inputValue(), String(taken), "the same serial is available in the new financial year");

    // A free number is accepted and used for the saved bill.
    const chosen = taken + 25;
    await input.fill(String(chosen));
    await page.waitForFunction(() => document.querySelector("#billNo0").getAttribute("aria-invalid") === "false");
    await page.locator("#saveBills").click();
    await page.locator("#printSaved").waitFor();
    const [saved] = await call("/api/invoices?party=" + encodeURIComponent(SECOND));
    assert.equal(serialOf(saved.invoiceNo), chosen);
    assert.equal(saved.fy, "27-28", "the edited bill date determines the saved financial year");
    const savedBill = await call(`/api/invoices/${saved.id}`);
    assert.equal(savedBill.discountPct, 12, "the edited discount percentage is saved on the bill");
    assert.equal(savedBill.discount, 120, "the saved discount amount uses the edited percentage");
    assert.deepEqual([savedBill.billDate, savedBill.periodFrom, savedBill.periodTo], ["2027-04-04", "2026-10-15", "2026-12-10"]);
    assert.equal(savedBill.lines.flatMap((line) => line.entryIds || []).length, 1, "editing printed dates keeps the selected entry");
    assert.deepEqual(errors, []);
    console.log("PASS: draft dates, financial-year numbering, discount recalculation, validation, and saved entries.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
