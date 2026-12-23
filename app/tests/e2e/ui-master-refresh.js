// Run against fresh test data; all names and entries in this scenario are synthetic.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");
const { chooseDropdown } = require("./dropdown-helpers");

const BASE = process.env.MPH_BASE_URL || "http://127.0.0.1:5152";
const PARTY = "REFRESH TEST PARTY";
const FINISH = "REFRESH FINISH";
const OTHER = "REFRESH OTHER";
const LEGACY = "LOT, same lot on one line (15+28), sorted by number";

async function call(path, method = "GET", body) {
  const response = await fetch(BASE + path, {
    method, headers: { "X-MPH-Request": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json();
  assert.ok(response.ok, `${method} ${path}: ${JSON.stringify(json)}`);
  return json;
}

async function seed() {
  await call("/api/masters/group", "POST", { name: "REFRESH GROUP", active: true });
  await call("/api/masters/style", "POST", {
    name: LEGACY, gpnColumn: "blank", dnColumn: "blank", lotColumn: "lotNo", lines: "sameLot",
    order: "reference", showQuantityBreakdown: true, combineSmallEntries: true,
  });
  await call("/api/masters/style", "POST", {
    name: "D.N., sorted by number", gpnColumn: "blank", dnColumn: "designNo", lotColumn: "blank",
    lines: "onePerEntry", order: "reference", combineSmallEntries: true,
  });
  await call("/api/masters/style", "POST", {
    name: "LOT, same lot on one line (15+28)", gpnColumn: "blank", dnColumn: "blank", lotColumn: "lotNo",
    lines: "sameLot", order: "inward", showQuantityBreakdown: true, combineSmallEntries: true,
  });
  for (const name of [FINISH, OTHER]) await call("/api/masters/finish", "POST", { name, active: true, group: "REFRESH GROUP", color: "black" });
  await call("/api/masters/style", "POST", {
    name: "REFRESH STYLE", gpnColumn: "gatePass", dnColumn: "designNo", lotColumn: "lotNo",
    lines: "onePerEntry", order: "inward", combineSmallEntries: false,
  });
  for (const name of ["LIST TEST STYLE", "LIST EMPTY STYLE"]) await call("/api/masters/style", "POST", {
    name, gpnColumn: "gatePass", dnColumn: "designNo", lotColumn: "lotNo",
    lines: "onePerEntry", order: "inward", combineSmallEntries: false,
  });
  for (let i = 34; i >= 0; i--) await call("/api/masters/party", "POST", {
    name: `LIST TEST PARTY ${String(i).padStart(2, "0")}`, active: i !== 34, discount: 0, billingStyle: "LIST TEST STYLE", color: "black",
  });
  await call("/api/masters/party", "POST", { name: PARTY, active: true, discount: 0, billingStyle: "REFRESH STYLE", color: "black", rates: { [FINISH]: 100 } });
  for (const inwardNo of [9701, 9702, 9703]) await call("/api/entries", "POST", {
    registerMonth: "2026-11", inwardNo, entryDate: "2026-11-02", party: PARTY, designNo: `D${inwardNo}`, lotNo: `L${inwardNo}`,
    than: 10, finish: FINISH, dispatches: inwardNo === 9703 ? [] : [{ qty: 10, gatePass: `G${inwardNo}`, date: "2026-11-03" }],
  });
}

(async () => {
  await seed();
  const browser = await chromium.launch({ channel: process.env.MPH_BROWSER_CHANNEL || "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await page.clock.install({ time: new Date("2026-11-21T12:00:00") });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await require("./with-new-entry")(page, BASE);
    await page.waitForFunction(() => document.documentElement.classList.contains("ready"));
    await page.locator('[data-view="bills"]').click();
    await page.locator("#toBillList .party-choice", { hasText: PARTY }).click();
    await page.waitForFunction(() => document.querySelectorAll("#candidateTable .cand").length === 3);
    await page.locator("#candidateTable .cand").first().uncheck();
    await page.locator("#makeBills").click();
    await page.locator("#draftArea .draft").first().waitFor();

    await page.locator('[data-view="masters"]').click();
    await page.locator("#partyMasterTable tr", { hasText: PARTY }).waitFor();
    await page.locator('[data-view="bills"]').click();
    assert.equal(await page.locator("#draftArea .draft").count(), 1, "unchanged navigation keeps the draft");
    assert.equal(await page.locator("#candidateTable .cand:checked").count(), 1);

    await page.locator('[data-view="masters"]').click();
    await page.locator("#partyMasterTable tr", { hasText: PARTY }).click();
    await page.locator("#pf-discount").fill("12");
    await page.locator("#pf-before-dispatch").check();
    await page.locator("#rateTable .rate-value").first().fill("175");
    await page.locator("#addRate").click();
    await chooseDropdown(page.locator("#rateTable .rate-finish").last(), OTHER);
    await page.locator("#rateTable .rate-value").last().fill("80");
    assert.equal(await page.locator("#partyForm button[type=submit]").count(), 1);
    assert.equal(await page.locator("#rateTable button", { hasText: "Save" }).count(), 0);
    let party = (await call("/api/masters/full")).parties.find((p) => p.name === PARTY);
    assert.equal(party.discount, 0);
    assert.deepEqual(party.rates, { [FINISH]: 100 }, "editing is not saved until the party is saved");
    await page.locator("#rateTable .rate-value").last().fill("999999999");
    const [rejected] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/masters/party") && response.request().method() === "POST"),
      page.locator("#pf-save").click(),
    ]);
    assert.equal(rejected.status(), 400);
    await page.waitForFunction(() => document.querySelector("#partyForm .form-message").classList.contains("err"));
    party = (await call("/api/masters/full")).parties.find((p) => p.name === PARTY);
    assert.equal(party.discount, 0, "an invalid rate does not partially save the party");
    assert.deepEqual(party.rates, { [FINISH]: 100 });
    await page.locator("#rateTable .rate-value").last().fill("80");
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/masters/party") && response.request().method() === "POST" && response.ok()),
      page.locator("#pf-save").click(),
    ]);
    await page.waitForFunction(() => document.querySelector("#partyForm").dataset.dirty === "");
    party = (await call("/api/masters/full")).parties.find((p) => p.name === PARTY);
    assert.equal(party.discount, 12);
    assert.deepEqual(party.rates, { [FINISH]: 175, [OTHER]: 80 });
    await page.locator("#partyDrawer .drawer-head button").click();
    await page.locator('[data-view="bills"]').click();
    await page.waitForFunction(() => document.querySelector("#candidateTable tbody tr")?.cells[8].textContent === "175");
    assert.equal(await page.locator("#candidateHead .bill-discount, #candidateHead .bill-party-details").count(), 0);
    assert.equal(await page.locator("#candidateTable .cand:checked").count(), 2, "manual selection survives and the new default is applied");
    assert.equal(await page.locator("#draftArea .draft").count(), 0, "stale drafts are removed");
    assert.match(await page.locator("#billMessage").textContent(), /Make the bills again/);
    assert.deepEqual(await page.locator("#candidateTable tbody tr").evaluateAll((rows) => rows.map((row) => row.cells[8].textContent)), ["175", "175", "175"]);
    await page.locator("#makeBills").click();
    assert.equal(await page.locator("#billDiscount0").inputValue(), "12", "drafts still use the party's updated discount");
    await page.locator("#discardBills").click();

    // Saving settings also refreshes the already-selected party, without losing the selection.
    let candidatesRequested = 0;
    page.on("request", (request) => { if (request.url().includes("/api/billing/candidates?")) candidatesRequested++; });
    await page.locator("#menuToggle").click();
    await page.locator("#menuSettings").click();
    await page.locator("#firm-name").fill("REFRESH TEST FIRM");
    await page.locator("#firm-homeStateCode").fill("08");
    await page.locator('#settingsNav a[href="#set-rules"]').click();
    await page.locator("#rule-rowsPerBill").fill("10");
    await page.locator('#settingsNav a[href="#set-features"]').click();
    await page.locator("#feature-billing-styles").check();
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/settings") && response.request().method() === "PUT" && response.ok()),
      page.locator("#firm-save").click(),
    ]);
    await page.locator('[data-view="bills"]').click();
    await page.waitForFunction(() => document.querySelectorAll("#candidateTable .cand").length === 3);
    assert.ok(candidatesRequested > 0, "returning from settings reloads the selected party");
    assert.equal(await page.locator("#candidateTable .cand:checked").count(), 2);

    // Discarding a rate removal leaves the saved party and its rates untouched.
    await page.locator('[data-view="masters"]').click();
    await page.locator("#partyMasterTable tr", { hasText: PARTY }).click();
    await page.locator("#rateTable .rate-delete").first().click();
    await page.locator("#partyDrawer .drawer-head button").click();
    await page.locator("#appDialogConfirm").click();
    party = (await call("/api/masters/full")).parties.find((p) => p.name === PARTY);
    assert.deepEqual(party.rates, { [FINISH]: 175, [OTHER]: 80 });

    // A new party and its rates are saved in one operation; duplicate finishes are rejected.
    await page.locator("#addParty").click();
    await page.locator("#pf-name").fill("REFRESH NEW PARTY");
    await page.locator("#pf-active").uncheck();
    assert.equal(await page.locator("#pf-name").inputValue(), "REFRESH NEW PARTY", "changing Active does not submit the form");
    await chooseDropdown(page.locator("#pf-style"), "D.N., sorted by number");
    assert.equal(await page.locator("#pf-style").textContent(), "Design · Sort: LOT → D.N. → G.P.N.");
    await chooseDropdown(page.locator("#pf-style"), "LOT, same lot on one line (15+28)");
    assert.equal(await page.locator("#pf-style").textContent(), "Lot totals · THAN breakdown");
    await chooseDropdown(page.locator("#pf-style"), LEGACY);
    assert.equal(await page.locator("#pf-style").textContent(), "Lot totals · THAN breakdown · Sort: LOT → D.N. → G.P.N.");
    await page.locator(".party-shortcuts button", { hasText: "Rates" }).click();
    assert.equal(await page.locator("#pf-rates h3").evaluate((h) => h === document.activeElement), true);
    for (let i = 0; i < 2; i++) {
      await page.locator("#addRate").click();
      await chooseDropdown(page.locator("#rateTable .rate-finish").last(), FINISH);
      await page.locator("#rateTable .rate-value").last().fill("50");
    }
    await page.locator("#pf-save").click();
    assert.match(await page.locator("#partyForm .form-message").textContent(), /Choose each finish only once/);
    assert.equal((await call("/api/masters/full")).parties.some((p) => p.name === "REFRESH NEW PARTY"), false);
    await page.locator("#rateTable .rate-delete").last().click();
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/masters/party") && response.request().method() === "POST" && response.ok()),
      page.locator("#pf-save").click(),
    ]);
    await page.waitForFunction(() => document.querySelector("#partyForm").dataset.dirty === "");
    const newParty = (await call("/api/masters/full")).parties.find((p) => p.name === "REFRESH NEW PARTY");
    assert.deepEqual(newParty.rates, { [FINISH]: 50 });
    assert.equal(newParty.active, false);
    assert.equal(newParty.billingStyle, LEGACY, "friendly names do not rename the shared style");
    await page.locator("#partyDrawer .drawer-head button").click();

    // A changed configuration invalidates the register's cached entry display too.
    await page.locator('[data-view="inward"]').click();
    await page.locator("#registerSearch").fill("9701");
    await page.locator("#registerTable tbody tr").first().waitFor();
    assert.doesNotMatch(await page.locator("#registerTable tbody tr").first().textContent(), /No bill needed/);
    await page.locator('[data-view="masters"]').click();
    await page.locator("#partyMasterTable tr", { hasText: PARTY }).click();
    await page.locator("#pf-no-bill").check();
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/masters/party") && response.request().method() === "POST" && response.ok()),
      page.locator("#pf-save").click(),
    ]);
    await page.waitForFunction(() => document.querySelector("#partyForm").dataset.dirty === "");
    await page.locator("#partyDrawer .drawer-head button").click();
    await page.locator('[data-view="inward"]').click();
    await page.waitForFunction(() => document.querySelector("#registerTable tbody tr")?.textContent.includes("No bill needed"));
    await page.locator('[data-view="bills"]').click();
    await page.waitForFunction(() => document.querySelector("#candidateHead .bill-party-alert")?.textContent.includes("No bill needed"));
    assert.equal(await page.locator("#makeBills").isDisabled(), true);

    await page.locator('[data-view="masters"]').click();
    await page.locator('.subtab[data-sub="styles"]').click();
    const legacyRow = page.locator("#styleTable tr").filter({ hasText: "Lot totals · THAN breakdown · Sort: LOT → D.N. → G.P.N." });
    await legacyRow.click();
    assert.equal(await page.locator("#sf-order").textContent(), "Sort by first non-empty column: LOT, D.N., then G.P.N.");
    await page.locator("#styleForm button", { hasText: "Use suggested name" }).click();
    assert.equal(await page.locator("#sf-name").inputValue(), "Lot totals · THAN breakdown · Sort: LOT → D.N. → G.P.N.");
    await page.locator("#styleDrawer .drawer-head button").click();
    await page.locator("#appDialogConfirm").click();
    assert.ok((await call("/api/masters/full")).styles.some((style) => style.name === LEGACY), "discarding the suggestion keeps the saved style name");
    await page.locator("#menuToggle").click();
    await page.locator("#langHi").click();
    await page.locator("#sideMenuClose").click();
    const designRow = page.locator('#styleTable tr[data-style="D.N., sorted by number"]');
    await page.waitForFunction(() => document.documentElement.dataset.lang === "hi");
    assert.match(await designRow.textContent(), /हर Inward Entry के लिए एक Line/);
    assert.doesNotMatch(await designRow.textContent(), /आवक/);
    await page.locator("#menuToggle").click();
    await page.locator("#langEn").click();
    await page.locator("#sideMenuClose").click();
    await page.locator("#styleSearch").fill("LIST TEST PARTY 34");
    await page.locator('#styleTable tr[data-style="LIST TEST STYLE"]').waitFor();
    assert.equal(await page.locator("#styleTable tbody tr").count(), 1);
    assert.equal(await page.locator("#styleTable tbody td:first-child").textContent(), "LIST TEST STYLE");
    await page.locator("#styleSearch").fill("");
    await page.locator('#styleTable tr[data-style="LIST TEST STYLE"]').click();
    const list = page.locator("#styleForm .style-party-list");
    const search = page.locator("#style-party-search");
    const names = await list.locator("li").allTextContents();
    assert.equal(names.length, 35, "all parties are listed, including inactive ones");
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
    assert.equal(await list.evaluate((node) => node.scrollHeight > node.clientHeight), true, "long lists scroll");
    await search.fill("party 34");
    assert.deepEqual(await list.locator("li:visible").allTextContents(), ["LIST TEST PARTY 34"]);
    assert.equal(await page.locator("#styleForm").getAttribute("data-dirty"), "", "searching is not an edit");
    await search.press("Enter");
    assert.equal(await page.locator("#styleDrawer").isVisible(), true);
    await search.fill("nothing matches");
    assert.equal(await list.isVisible(), false);
    assert.equal(await page.locator("#styleForm", { hasText: "No parties match your search." }).count(), 1);
    await search.fill("");
    assert.equal(await list.locator("li:visible").count(), 35);
    await page.locator("#styleDrawer .drawer-head button").click();
    assert.equal(await page.locator("#appDialog").isVisible(), false, "closing after searching does not prompt to discard");
    await page.locator('#styleTable tr[data-style="LIST EMPTY STYLE"]').click();
    assert.equal(await page.locator("#style-party-search").count(), 0, "unused styles have no party list");
    await page.locator("#styleDrawer .drawer-head button").click();
    assert.deepEqual(errors, []);
    console.log("PASS: master changes refresh selected billing and register data; party and rates save together.");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
