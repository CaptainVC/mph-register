// Overhauled Excel import UX: grouped errors/warnings, attention vs auto-handled split, search/expand,
// bill table quick filters, relink grouped notes, and full Hinglish translations.
const assert = require("node:assert/strict");
const { chromium } = require("playwright-core");

const BASE = process.env.MPH_BASE_URL || "http://127.0.0.1:5152";
const FILE = "INWARD REG.-OCT.-26-27.xlsm";

const inwardErrorReport = {
  imported: false, fileName: FILE, registerMonth: "2026-10", entries: 0, dispatches: 0, carriedOver: 0,
  than: 0, tp: 0, nag: 0, nettThan: 0, twoPart: 0, dispatched: 0, mergedCarryovers: 0,
  addedParties: [], addedFinishes: [], warnings: [],
  errors: [
    { row: 12, message: "DATE is not a valid date (abc)." },
    { row: 15, message: "DATE is not a valid date ()." },
    { row: 21, message: "THAN is not a whole number (12.5)." },
    { row: 30, message: "Row has data (THAN, FINISH) but no party." },
  ],
  savedEntries: 0, updatedEntries: 0, unchangedEntries: 0, removedEntries: 0, upToDate: false,
  changes: [], kept: [], notInWorkbook: [], added: [], otherMonthUpdates: 0,
};

const inwardMixedReport = {
  imported: false, fileName: FILE, registerMonth: "2026-10", entries: 2, dispatches: 3, carriedOver: 2,
  than: 120, tp: 5, nag: 125, nettThan: 120, twoPart: 0, dispatched: 80, mergedCarryovers: 1,
  addedParties: ["NEW MILL"], addedFinishes: [],
  warnings: [
    { row: 18, message: "Dispatched (25) is more than NAG + TWO PART (20)." },
    { row: 22, message: 'DATE 1 "32.10.26" is not a real date; kept as text. Fix it in the Register.' },
    { row: 22, message: "Dispatch 1 has no gate pass number." },
    { row: 4, message: 'Party "NEW MILL" was not in the party list; it will be added as inactive.' },
    { row: 40, message: "Entry after blank rows treated as a carryover (INW. NO. 5)." },
    { row: 40, message: "INW. NO. 5 of 2026-09-12 matches the 2026-09 entry; nothing new." },
    { row: 41, message: "Dispatch 2 is an empty placeholder (JAWAK NAG 0); skipped." },
  ],
  errors: [],
  savedEntries: 10, updatedEntries: 1, unchangedEntries: 8, removedEntries: 1, upToDate: false,
  changes: [
    { row: 5, message: "INW. NO. 2 of 2026-10-02 (TEST MILL): THAN 10 → 12; LOT N. filled in (L9)." },
  ],
  kept: [
    { row: 8, message: "INW. NO. 4 of 2026-10-04 (TEST MILL): THAN 15 (workbook: 14)." },
  ],
  notInWorkbook: [
    { row: 0, message: "INW. NO. 9 of 2026-10-09 (TEST MILL) will be removed." },
    { row: 0, message: "INW. NO. 10 of 2026-10-10 (TEST MILL) was entered in the app; it stays." },
  ],
  added: [
    { row: 4, message: "INW. NO. 11 of 2026-10-11 (NEW MILL): D.N. D11, THAN 30, FINISH S2G, 1 dispatch." },
    { row: 6, message: "INW. NO. 12 of 2026-10-12 (TEST MILL): THAN 20, FINISH S2G." },
  ],
  otherMonthUpdates: 0,
};

const billMixedReport = {
  imported: false, fileName: "MPH BILL--OCT.-26-27.xlsm", invoices: 3, total: 15000, linkedEntries: 5,
  addedParties: [],
  bills: [
    { invoiceNo: "MPH/26-27/0001", party: "ALPHA MILLS", billDate: "2026-10-31", cell: "A1", lines: 2, matched: 2, unmatched: 0, sheetTotal: 5000, appTotal: 5000, problems: [] },
    { invoiceNo: "MPH/26-27/0002", party: "BETA MILLS", billDate: "2026-10-31", cell: "H1", lines: 3, matched: 2, unmatched: 1, sheetTotal: 6000, appTotal: 6000, problems: [] },
    { invoiceNo: "MPH/26-27/0003", party: "GAMMA MILLS", billDate: "2026-10-31", cell: "O1", lines: 2, matched: 1, unmatched: 1, sheetTotal: 4000, appTotal: 4100, problems: ["Gross: sheet 3800, app 3900", "Total: sheet 4000, app 4100"] },
  ],
  unmatchedLines: [
    { invoiceNo: "MPH/26-27/0002", row: 2, party: "BETA MILLS", gpn: "101", dn: "D2", lot: "L2", finish: "S2G", qty: 10 },
  ],
  leftovers: [],
  errors: [
    "MPH/26-27/0003: the app works out a total of 4100 but the sheet shows 4000.",
  ],
  warnings: [
    "1 bill line(s) could not be matched to inward entries. The bills still import; tick the left-over entries that were billed and mark them.",
    "MPH/26-27/0001 row 2: 344 as 354 read as a typing slip (the THAN agree exactly).",
  ],
  suggestions: [],
  alreadyInApp: 0,
};

(async () => {
  const browser = await chromium.launch({ channel: process.env.MPH_BROWSER_CHANNEL || "msedge", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));

    let inwardPayload = inwardErrorReport;
    await page.route("**/api/import", (route) => route.fulfill({ json: inwardPayload }));
    await page.route("**/api/billing/import", (route) => route.fulfill({ json: billMixedReport }));
    await page.route("**/api/months", (route) => route.fulfill({ json: [{ month: "2026-10", entries: 10 }] }));

    await require("./with-new-entry")(page, BASE);
    await page.waitForFunction(() => document.activeElement.id === "party");
    await page.locator('[data-view="import"]').click();

    // 1. Inward error grouping
    await page.locator("#importFile").setInputFiles({ name: FILE, mimeType: "application/octet-stream", buffer: Buffer.from("wb") });
    await page.locator("#previewImport").click();
    await page.locator("#importErrorsBucket").waitFor();

    assert.equal(await page.locator("#importResult .ir-banner h2").textContent(), "Problems found — nothing imported");
    assert.deepEqual(
      await page.locator("#importErrorsBucket .ir-group-title").allTextContents(),
      ["Rows have data without a Party name", "Invalid or missing Date", "Invalid number in Excel"],
    );
    assert.equal(await page.locator("#importErrorsBucket details.ir-group").nth(1).locator(".ir-count").textContent(), "2", "two bad-date rows grouped together");
    assert.equal(await page.locator("#runImport").isDisabled(), true);

    // 2. Inward mixed warnings: attention warnings vs collapsed auto-handled notes, plus search/filter
    inwardPayload = inwardMixedReport;
    await page.locator("#previewImport").click();
    await page.locator("#importAttentionBucket").waitFor();

    assert.equal(await page.locator("#importResult .ir-banner").evaluate((el) => el.classList.contains("ir-warn")), true, "amber banner when attention warnings exist");
    assert.equal(await page.locator("#runImport").isDisabled(), false, "warnings do not block importing");
    assert.deepEqual(
      await page.locator("#importAttentionBucket .ir-group-title").allTextContents(),
      ["Sent more than received (Over-dispatched)", "Dispatch date missing or invalid", "Dispatch missing Gate Pass No."],
    );
    assert.equal(await page.locator("#importAutoSection").evaluate((d) => d.open), false, "auto-handled notes stay collapsed by default");
    assert.equal(await page.locator("#importAutoSection > summary .ir-count").textContent(), "4");

    // Search filters across all groups and auto-expands matching auto-handled notes
    const search = page.locator("#importResult .ir-toolbar input[type=search]");
    await search.fill("NEW MILL");
    assert.equal(await page.locator("#importAutoSection").evaluate((d) => d.open), true, "search opens matching auto-handled section");
    assert.equal(await page.locator("#importResult .ir-item:not(.hidden)").count(), 2, "only the 2 NEW MILL items remain visible");
    await page.locator("#importResult .ir-search-clear").click();
    assert.equal(await search.inputValue(), "");

    // Not-in-workbook clearly tags removed vs app-only safe entries
    assert.deepEqual(
      await page.locator("#importNotInWorkbookGroup .ir-badge-remove, #importNotInWorkbookGroup .ir-badge-safe").allTextContents(),
      ["Will be removed", "Entered in the app — stays safe"],
    );

    // No nested vertical scrollboxes inside #importResult
    const nestedScrolls = await page.locator("#importResult").evaluate((root) => [...root.querySelectorAll("*")]
      .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY)).map((el) => el.tagName));
    assert.deepEqual(nestedScrolls, []);

    // 3. Hinglish mode translates banners, group titles, hints, badges, and messages while keeping party & file names intact
    await page.evaluate(() => window.applyLanguage("hi"));
    await page.waitForFunction(() => document.querySelector("#importAttentionBucket h3").textContent === "Warnings — इन्हें Check करें");
    assert.equal(await page.locator("#importAutoSection > summary .ir-group-title").textContent(), "अपने आप संभाला गया — जानकारी के लिए");
    assert.equal(await page.locator("#importResult .ir-meta-pill b").first().textContent(), FILE, "file name stays in English");
    assert.equal(await page.locator("#importAddedList .ir-badge-party").first().textContent(), "NEW MILL", "party name stays untouched");
    const overMsg = await page.locator("#importAttentionBucket .ir-group").first().locator(".ir-msg").textContent();
    assert.equal(overMsg, "जावक (25), नग + टू पार्ट (20) से अधिक है।");

    // 4. Bills subtab: grouped errors/warnings + checked-bills quick filter pills + Hinglish check column
    await page.evaluate(() => window.applyLanguage("en"));
    await page.locator('.subtabs[data-group="import"] [data-sub="bills"]').click();
    await page.locator("#billImportFile").setInputFiles({ name: "MPH BILL--OCT.-26-27.xlsm", mimeType: "application/octet-stream", buffer: Buffer.from("wb") });
    await page.locator("#billImportCheck").click();
    await page.locator("#billErrorsBucket").waitFor();

    assert.equal(await page.locator("#billErrorsBucket .ir-group-title").textContent(), "Bill total does not match Excel");
    assert.equal(await page.locator("#billAttentionBucket .ir-group-title").textContent(), "Some bill lines could not be linked");
    assert.equal(await page.locator("#billAutoSection").evaluate((d) => d.open), false);

    // Quick filter pills on Every bill, checked
    assert.equal(await page.locator("#billCheckedSection tbody tr").count(), 3);
    await page.locator("#billCheckedSection .ir-pill", { hasText: "With problems (1)" }).click();
    assert.equal(await page.locator("#billCheckedSection tbody tr").evaluateAll((trs) => trs.filter((tr) => tr.style.display !== "none").length), 1);
    await page.locator("#billCheckedSection .ir-pill", { hasText: "Not fully linked (2)" }).click();
    assert.equal(await page.locator("#billCheckedSection tbody tr").evaluateAll((trs) => trs.filter((tr) => tr.style.display !== "none").length), 2);

    // Hinglish on bill report
    await page.evaluate(() => window.applyLanguage("hi"));
    await page.waitForFunction(() => document.querySelector("#billErrorsBucket .ir-group-title").textContent === "बिल का Total, Excel से नहीं मिल रहा");
    const checkCell = await page.locator("#billCheckedSection tbody tr").nth(2).locator("td").last().textContent();
    assert.equal(checkCell, "Gross: Sheet 3800, App 3900; Total: Sheet 4000, App 4100");
    await page.evaluate(() => window.applyLanguage("en"));

    // Cancel clears the workbook and report without affecting the other import.
    await page.locator("#billImportCancel").click();
    assert.equal(await page.locator("#billImportFile").inputValue(), "");
    assert.equal(await page.locator("#billImportResult").textContent(), "");
    assert.equal(await page.locator("#billImportRun").isDisabled(), true);
    assert.notEqual(await page.locator("#importResult").textContent(), "");

    const aawakReport = {
      imported: false, upToDate: false, fileName: "aawak.xlsx", aawakMonth: "2026-10",
      errors: [], warnings: [], changes: [], kept: [], notInWorkbook: [], groups: [],
      addedParties: [], addedTransporters: [], added: 1, updated: 0, unchanged: 0, rows: 1, nag: 1,
    };
    for (const [tab, file, check, run, cancel, result, endpoint, payload] of [
      ["bills", "#billImportFile", "#billImportCheck", "#billImportRun", "#billImportCancel", "#billImportResult", "**/api/billing/import", { ...billMixedReport, errors: [] }],
      ["aawak", "#aawakImportFile", "#aawakImportCheck", "#aawakImportRun", "#aawakImportCancel", "#aawakImportResult", "**/api/import/aawak", aawakReport],
    ]) {
      if (tab === "aawak") await page.locator('.subtabs[data-group="import"] [data-sub="aawak"]').evaluate((el) => el.classList.remove("hidden"));
      await page.locator(`.subtabs[data-group="import"] [data-sub="${tab}"]`).click();
      await page.locator(file).setInputFiles({ name: "test.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("wb") });

      let release;
      let started;
      const requestStarted = new Promise((resolve) => { started = resolve; });
      const responseReady = new Promise((resolve) => { release = resolve; });
      await page.route(endpoint, async (route) => {
        started();
        await responseReady;
        await route.fulfill({ json: payload });
      });
      await page.locator(check).click();
      await requestStarted;
      assert.equal(await page.locator(cancel).isDisabled(), true, `${tab}: cannot cancel an active check`);
      assert.equal(await page.locator(file).isDisabled(), true, `${tab}: cannot replace a workbook during a check`);
      if (tab === "aawak") {
        assert.equal(await page.locator("#aawakImportMonth").isDisabled(), true);
        assert.equal(await page.locator("#aawakImportGroups").isDisabled(), true);
      }
      release();
      await page.waitForFunction((selector) => !document.querySelector(selector).disabled, cancel);
      assert.equal(await page.locator(run).isDisabled(), false, `${tab}: successful check enables import`);
      assert.notEqual(await page.locator(result).textContent(), "");
      await page.locator(cancel).click();
      assert.equal(await page.locator(file).inputValue(), "");
      assert.equal(await page.locator(result).textContent(), "");
      assert.equal(await page.locator(run).isDisabled(), true);

      await page.locator(file).setInputFiles({ name: "test.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("wb") });
      assert.equal(await page.locator(run).isDisabled(), true, `${tab}: choosing a new file requires checking again`);
      await page.locator(check).click();
      await page.waitForFunction((selector) => !document.querySelector(selector).disabled, run);
      let releaseImport;
      let importStarted;
      const importing = new Promise((resolve) => { importStarted = resolve; });
      const importReady = new Promise((resolve) => { releaseImport = resolve; });
      await page.route(endpoint, async (route) => {
        importStarted();
        await importReady;
        await route.fulfill({ json: payload });
      });
      await page.locator(run).click();
      await importing;
      assert.equal(await page.locator(cancel).isDisabled(), true, `${tab}: cannot cancel an active import`);
      releaseImport();
      await page.waitForFunction((selector) => !document.querySelector(selector).disabled, cancel);
      await page.locator(cancel).click();
      assert.equal(await page.locator(result).textContent(), "", `${tab}: cancel clears an import result`);
    }

    // Request failures remain visible, and a failed commit never claims that nothing was saved.
    for (const [tab, file, check, run, result, endpoint, payload] of [
      ["inward", "#importFile", "#previewImport", "#runImport", "#importResult", "**/api/import", { ...inwardMixedReport, removedEntries: 0 }],
      ["bills", "#billImportFile", "#billImportCheck", "#billImportRun", "#billImportResult", "**/api/billing/import", { ...billMixedReport, errors: [] }],
      ["aawak", "#aawakImportFile", "#aawakImportCheck", "#aawakImportRun", "#aawakImportResult", "**/api/import/aawak", aawakReport],
    ]) {
      await page.unroute(endpoint);
      let fail = true;
      await page.route(endpoint, (route) => fail
        ? route.fulfill({ status: 400, json: { errors: ["First problem", "Second problem"] } })
        : route.fulfill({ json: payload }));
      await page.locator(`.subtabs[data-group="import"] [data-sub="${tab}"]`).click();
      await page.locator(file).setInputFiles({ name: "test.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("wb") });
      await page.locator(check).click();
      await page.locator(`${result} [role=alert]`).waitFor();
      assert.match(await page.locator(result).textContent(), /First problem/);
      assert.match(await page.locator(result).textContent(), /Second problem/);
      assert.equal(await page.locator(run).isDisabled(), true);
      await page.evaluate(() => window.applyLanguage("hi"));
      await page.waitForFunction((selector) => document.querySelector(`${selector} h2`).textContent === "File Check नहीं हो सकी", result);
      await page.evaluate(() => window.applyLanguage("en"));

      fail = false;
      await page.locator(check).click();
      await page.waitForFunction((selector) => !document.querySelector(selector).disabled, run);
      fail = true;
      await page.locator(run).click();
      await page.locator(`${result} [role=alert]`).waitFor();
      assert.equal(await page.locator(`${result} h2`).textContent(), "Import could not be confirmed");
      assert.match(await page.locator(result).textContent(), /may have been saved/);
      assert.equal(await page.locator(run).isDisabled(), true);
    }

    // A changed Aawak month or group option invalidates the check; group-only work is not called up to date.
    await page.unroute("**/api/import/aawak");
    const groupsOnly = { ...aawakReport, upToDate: true, warnings: [{ row: 1, message: "DATE is not in the Aawak month" }], groups: [{ party: "TEST", group: "A", currentGroup: "" }] };
    await page.route("**/api/import/aawak", (route) => route.fulfill({ json: groupsOnly }));
    await page.locator("#aawakImportCheck").click();
    assert.equal(await page.locator("#aawakImportRun").isDisabled(), true);
    await page.locator("#aawakImportGroups").check();
    assert.equal(await page.locator("#aawakImportResult").textContent(), "");
    await page.locator("#aawakImportCheck").click();
    await page.waitForFunction(() => !document.querySelector("#aawakImportRun").disabled);
    assert.match(await page.locator("#aawakImportResult h2").textContent(), /party groups are ready to save/);
    assert.match(await page.locator("#aawakImportResult").textContent(), /will be given on import/);
    assert.equal(await page.locator("#aawakImportResult .ir-banner").evaluate((el) => el.classList.contains("ir-warn")), true);
    await page.locator("#aawakImportMonth").fill("2026-11");
    await page.locator("#aawakImportCheck").focus();
    assert.equal(await page.locator("#aawakImportRun").isDisabled(), true);
    assert.equal(await page.locator("#aawakImportResult").textContent(), "");

    await page.unroute("**/api/billing/import");
    await page.route("**/api/billing/import", (route) => route.fulfill({ json: { ...billMixedReport, invoices: 0, bills: [], errors: [], warnings: [], alreadyInApp: 0 } }));
    await page.locator('.subtabs[data-group="import"] [data-sub="bills"]').click();
    await page.locator("#billImportCheck").click();
    await page.waitForFunction(() => document.querySelector("#billImportResult h2")?.textContent === "Nothing new to import");
    assert.equal(await page.locator("#billImportRun").isDisabled(), true);

    // A refresh failure after a confirmed save must not replace the successful report.
    await page.unroute("**/api/import");
    await page.route("**/api/import", (route) => route.fulfill({ json: { ...inwardMixedReport, removedEntries: 0, imported: route.request().postData().includes("true") } }));
    await page.locator('.subtabs[data-group="import"] [data-sub="inward"]').click();
    await page.locator("#previewImport").click();
    await page.waitForFunction(() => !document.querySelector("#runImport").disabled);
    await page.route("**/api/masters", (route) => route.fulfill({ status: 500, json: { errors: ["Refresh failed"] } }));
    await page.locator("#runImport").click();
    await page.locator("#importResult [role=alert]").waitFor();
    assert.equal(await page.locator("#importResult h2").textContent(), "Updated ✓");
    assert.match(await page.locator("#importResult [role=alert]").textContent(), /Saved, but the screen could not refresh: Refresh failed/);
    assert.equal(await page.locator("#runImport").isDisabled(), true);

    assert.deepEqual(errors, []);
    console.log("PASS ui-import-report: grouped issues, attention/auto split, search, bill filters, and Hinglish verified");
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
