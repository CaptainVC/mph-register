"use strict";

// Importing an Excel bill workbook and linking its lines to inward entries.

// ---------- Import Excel bills ----------
async function sendBillImport(commit) {
  const file = $("billImportFile").files[0];
  if (!file) throw Object.assign(new Error("Choose the bill workbook first."), { errors: ["Choose the bill workbook first."] });
  const form = new FormData();
  form.append("file", file);
  form.append("commit", commit ? "true" : "false");
  return api("/api/billing/import", { method: "POST", body: form });
}

function billBannerInfo(report, ok, attentionCount) {
  if (report.imported) {
    return {
      tone: "done",
      title: `Imported ✓ ${num(report.invoices)} bills`,
      subtitle: "Bills are saved safely. Check the report for any lines that could not be linked. A backup was taken first.",
    };
  }
  if (!ok) {
    return {
      tone: "err",
      title: "Problems found — nothing imported",
      subtitle: "Fix the red items below in Excel (or in Masters → Parties), save, then click 1. Check file again.",
    };
  }
  if (report.invoices === 0 && report.alreadyInApp) {
    return {
      tone: "info",
      title: `Nothing new — all ${num(report.alreadyInApp)} bills are already in the app`,
      subtitle: "Every bill in this workbook is already saved in the app with the exact same details.",
    };
  }
  if (report.invoices === 0) {
    return {
      tone: "info",
      title: "Nothing new to import",
      subtitle: "No new bills were found in this workbook.",
    };
  }
  if (attentionCount > 0) {
    return {
      tone: "warn",
      title: `Check passed — ${num(report.invoices)} bills ready to import`,
      subtitle: "You can still import — review the yellow warnings below first, then click 2. Import (a backup is taken automatically).",
    };
  }
  return {
    tone: "ok",
    title: `Check passed — ${num(report.invoices)} bills ready to import`,
    subtitle: "Every bill total matches Excel. Nothing is saved yet — click 2. Import to save.",
  };
}

function checkedBillsSection(bills) {
  if (!bills.length) return "";
  const badCount = bills.filter((b) => b.sheetTotal !== b.appTotal || b.problems.length > 0).length;
  const unlinkedCount = bills.filter((b) => b.unmatched > 0).length;

  let mode = "all";
  const searchInput = el("input", { type: "search", class: "ir-table-search", placeholder: "Search bill no. or party…", "aria-label": "Search checked bills" });
  const rows = bills.map((b) => {
    const hasProblem = b.sheetTotal !== b.appTotal || b.problems.length > 0;
    const rowClass = hasProblem ? "ir-row-bad" : b.unmatched > 0 ? "ir-row-warn" : "";
    const tr = el("tr", { class: rowClass }, [
      el("td", { class: "inward", text: b.invoiceNo }),
      el("td", { class: "left party-name", text: b.party }),
      el("td", { class: "num", text: num(b.lines) }),
      el("td", { class: "num", text: num(b.matched) }),
      el("td", { class: b.unmatched ? "bad" : "num", text: num(b.unmatched) }),
      el("td", { class: "money", text: rupees(b.sheetTotal) }),
      el("td", { class: "money", text: rupees(b.appTotal) }),
      el("td", { class: !hasProblem ? "good" : "bad left", text: !hasProblem ? "✓ matches" : b.problems.join("; ") || "✓ matches" }),
    ]);
    return { tr, hasProblem, hasUnlinked: b.unmatched > 0, text: `${b.invoiceNo} ${b.party}`.toLowerCase() };
  });

  const pills = [];
  function makePill(key, label) {
    const btn = el("button", { type: "button", class: "ir-pill", "aria-pressed": key === "all" ? "true" : "false", text: label });
    btn.addEventListener("click", () => {
      mode = key;
      for (const p of pills) p.btn.setAttribute("aria-pressed", p.key === mode ? "true" : "false");
      apply();
    });
    pills.push({ key, btn });
    return btn;
  }

  const pillNodes = [makePill("all", `All bills (${num(bills.length)})`)];
  if (badCount > 0) pillNodes.push(makePill("bad", `With problems (${num(badCount)})`));
  if (unlinkedCount > 0) pillNodes.push(makePill("unlinked", `Not fully linked (${num(unlinkedCount)})`));

  const table = el("table", { class: "register" }, [
    el("thead", {}, [el("tr", {}, ["BILL NO.", "PARTY", "LINES", "LINKED", "NOT LINKED", "SHEET TOTAL", "APP TOTAL", "CHECK"].map((h) => el("th", { text: h })))]),
    el("tbody", {}, rows.map((r) => r.tr)),
  ]);

  function apply() {
    const q = searchInput.value.trim().toLowerCase();
    let visible = 0;
    for (const r of rows) {
      const okMode = mode === "all" || (mode === "bad" ? r.hasProblem : r.hasUnlinked);
      const okText = !q || r.text.includes(q);
      const show = okMode && okText;
      r.tr.style.display = show ? "" : "none";
      if (show) visible++;
    }
    setTableEmpty(table, visible === 0 ? "No bills match this filter." : "");
  }
  searchInput.addEventListener("input", apply);

  return el("div", { class: "ir-table-card", id: "billCheckedSection" }, [
    el("div", { class: "ir-table-tools" }, [
      el("h3", { text: "Every bill, checked" }),
      el("div", { class: "ir-pill-group" }, pillNodes),
      bills.length > 3 ? searchInput : "",
    ]),
    el("div", { class: "table-wrap" }, [table]),
  ]);
}

function renderBillImport(report) {
  billsState.importReport = report;
  const ok = report.errors.length === 0;
  const errorGroups = groupByClassifier(report.errors, classifyBillError);
  const warningGroups = groupByClassifier(report.warnings, classifyBillWarning);
  const attentionGroups = warningGroups.filter((g) => g.severity === "attention");
  const autoGroups = warningGroups.filter((g) => g.severity === "auto");
  const attentionCount = attentionGroups.reduce((sum, g) => sum + g.items.length, 0);
  const autoCount = autoGroups.reduce((sum, g) => sum + g.items.length, 0);
  const banner = billBannerInfo(report, ok, attentionCount);

  const kpis = [
    report.errors.length ? { label: "Must fix (Errors)", value: report.errors.length, tone: "err", jumpTo: "billErrorsBucket" } : null,
    attentionCount ? { label: "Warnings to check", value: attentionCount, tone: "warn", jumpTo: "billAttentionBucket" } : null,
    { label: "Bills", value: report.invoices, tone: report.invoices > 0 ? "ok" : "", jumpTo: report.bills.length ? "billCheckedSection" : "" },
    { label: "Total of all bills", value: rupees(report.total), tone: "accent" },
    { label: "Entries linked", value: report.linkedEntries, tone: report.linkedEntries > 0 ? "ok" : "" },
    { label: "Lines not linked", value: report.unmatchedLines.length, tone: report.unmatchedLines.length > 0 ? "warn" : "", jumpTo: report.unmatchedLines.length ? "billUnmatchedSection" : "" },
    report.alreadyInApp ? { label: "Already in the app (skipped)", value: report.alreadyInApp } : null,
    autoCount ? { label: "Handled automatically", value: autoCount, tone: "info", jumpTo: "billAutoSection" } : null,
  ];

  const issueSections = [];
  if (errorGroups.length) {
    issueSections.push(importIssueBucket({
      id: "billErrorsBucket",
      heading: "Must fix before importing",
      subtitle: "Nothing is saved until these are resolved",
      tone: "err",
      groups: errorGroups,
      defaultOpen: true,
    }));
  }
  if (attentionGroups.length) {
    issueSections.push(importIssueBucket({
      id: "billAttentionBucket",
      heading: "Warnings — check these",
      subtitle: "Bills can still be imported; review these details",
      tone: "warn",
      groups: attentionGroups,
      defaultOpen: true,
    }));
  }
  if (autoGroups.length) {
    issueSections.push(importAutoHandledSection({
      id: "billAutoSection",
      total: autoCount,
      groups: autoGroups,
    }));
  }

  const children = [
    importBanner({
      ...banner,
      meta: report.fileName ? [{ label: "File", value: report.fileName, raw: true }] : [],
    }),
    importKpiRow(kpis),
    report.addedParties?.length ? el("div", { class: "ir-party-note", text: `Parties ${report.imported ? "added" : "to add"} as inactive: ${report.addedParties.join(", ")}` }) : "",
    ...issueSections,
    checkedBillsSection(report.bills),
    ...(report.unmatchedLines.length ? [unmatchedLinesTable(report.unmatchedLines, "billUnmatchedSection")] : []),
    ...(report.suggestions?.length ? [suggestionsTable(report.suggestions, "billSuggestionsSection")] : []),
    ...(report.imported && report.leftovers.length ? [leftoverPanel(report.leftovers)] : []),
  ];

  const reportTone = !ok ? "err" : report.imported ? "ok" : report.invoices === 0 ? "info" : attentionCount > 0 ? "warn" : "ok";
  const reportEl = el("div", { class: `report ${reportTone}` }, children);
  const filter = attachImportFilterBar(reportEl);
  if (filter && issueSections.length) {
    issueSections[0].before(filter.bar);
    issueSections[issueSections.length - 1].after(filter.emptyNote);
  }

  $("billImportResult").replaceChildren(reportEl);
  $("billImportRun").disabled = !ok || report.imported || report.invoices === 0;
  if (report.imported) toast(`Imported ${num(report.invoices)} bills`);
  else if (ok && report.invoices === 0) toast("Nothing new to import", "warn");
  else if (!ok) toast(`Problems found in the bill workbook (${num(report.errors.length)}): nothing imported`, "err");
  else if (attentionCount) toast("Check passed with warnings — review the report.", "warn");
  else toast(`Check passed: ${num(report.invoices)} bills ready to import`);
}

function unmatchedLinesTable(lines, id = "") {
  return el("div", { class: "ir-table-card", ...(id ? { id } : {}) }, [
    el("h3", { text: `Bill lines that could not be linked to an inward entry (${num(lines.length)})` }),
    el("p", { class: "muted", text: "The bills still import safely. After importing, you can tick any leftover inward entries that were billed in Excel." }),
    el("div", { class: "table-wrap" }, [el("table", { class: "register" }, [
      el("thead", {}, [el("tr", {}, ["BILL NO.", "ROW", "PARTY", "G.P.N.", "D.N.", "LOT NO.", "FINISH", "THAN"].map((h) => el("th", { text: h })))]),
      el("tbody", {}, lines.map((l) => el("tr", {}, [
        el("td", { class: "inward", text: l.invoiceNo }),
        el("td", { class: "num", text: String(l.row) }),
        el("td", { class: "left party-name", text: l.party }),
        el("td", { text: l.gpn }),
        el("td", { text: l.dn }),
        el("td", { text: l.lot }),
        el("td", { class: "finish-name", text: l.finish }),
        el("td", { class: "num", text: num(l.qty) }),
      ]))),
    ])]),
  ]);
}

// Lines that match another party's entries exactly: usually a sister firm billed under the other name.
function suggestionsTable(suggestions, id = "") {
  return el("div", { class: "ir-table-card", ...(id ? { id } : {}) }, [
    el("h3", { text: `Bill lines that match another party's inward entries (${num(suggestions.length)})` }),
    el("p", { class: "muted", text: "These are not linked. If the two parties are sister firms, give both the same sister-firm group in Masters → Parties, then re-check the links of imported bills." }),
    el("div", { class: "table-wrap" }, [el("table", { class: "register" }, [
      el("thead", {}, [el("tr", {}, ["BILL NO.", "ROW", "BILL PARTY", "INWARD PARTY", "REG. MONTH", "INW. NO.", "THAN"].map((h) => el("th", { text: h })))]),
      el("tbody", {}, suggestions.map((s) => el("tr", {}, [
        el("td", { class: "inward", text: s.invoiceNo }),
        el("td", { class: "num", text: String(s.row) }),
        el("td", { class: "left party-name", text: s.billParty }),
        el("td", { class: "left party-name", text: s.entryParty }),
        el("td", { text: formatMonth(s.registerMonth) }),
        el("td", { text: s.inwardNos.join(", ") }),
        el("td", { class: "num", text: num(s.qty) }),
      ]))),
    ])]),
  ]);
}

// ---------- Re-check links of imported bills ----------
function renderRelink(report) {
  const changed = report.changedBills > 0;
  const warningGroups = groupByClassifier(report.warnings, classifyBillWarning);
  const attentionGroups = warningGroups.filter((g) => g.severity === "attention");
  const autoGroups = warningGroups.filter((g) => g.severity === "auto");
  const autoCount = autoGroups.reduce((sum, g) => sum + g.items.length, 0);

  const bannerTone = report.saved ? "done" : changed ? "ok" : "info";
  const bannerTitle = report.saved ? `Saved ✓ new links for ${num(report.changedBills)} bills`
    : changed ? `${num(report.changedBills)} of ${num(report.bills)} bills get new links` : "Links are up to date";
  const bannerSub = report.saved ? "New links are saved safely. A backup was taken first."
    : changed ? "Nothing is saved yet. Press Save new links to use them; a backup is made first."
      : "All imported bills already have the best matching links.";

  const kpis = [
    { label: "Bills checked", value: report.bills },
    { label: "Bills with new links", value: report.changedBills, tone: changed ? "changed" : "" },
    { label: "Entries linked", value: `${num(report.linkedBefore)} → ${num(report.linkedAfter)}`, tone: report.linkedAfter > report.linkedBefore ? "ok" : "" },
    { label: "Lines not linked", value: `${num(report.unmatchedBefore)} → ${num(report.unmatchedAfter)}`, tone: report.unmatchedAfter > 0 ? "warn" : "" },
  ];

  const noteSections = [];
  if (attentionGroups.length) {
    noteSections.push(importIssueBucket({
      id: "relinkAttentionBucket",
      heading: "Notes to check",
      tone: "warn",
      groups: attentionGroups,
      defaultOpen: false,
    }));
  }
  if (autoGroups.length) {
    noteSections.push(importAutoHandledSection({
      id: "relinkAutoSection",
      total: autoCount,
      groups: autoGroups,
    }));
  }

  const children = [
    importBanner({ tone: bannerTone, title: bannerTitle, subtitle: bannerSub }),
    importKpiRow(kpis),
    ...noteSections,
    ...(report.unmatchedLines.length ? [unmatchedLinesTable(report.unmatchedLines)] : []),
    ...(report.suggestions.length ? [suggestionsTable(report.suggestions)] : []),
  ];
  if (report.noLongerLinked.length) {
    children.push(el("div", { class: "ir-table-card" }, [
      el("h3", { text: `Entries that were linked before but no bill line points at now (${num(report.noLongerLinked.length)})` }),
      el("p", { class: "muted", text: "Their old link was a guess on THAN alone. With the new links they show as unbilled; mark them as billed if they were." }),
      el("div", { class: "table-wrap" }, [el("table", { class: "register" }, [
        el("thead", {}, [el("tr", {}, ["PARTY", "REG. MONTH", "INW. NO.", "D.N.", "LOT N.", "FINISH", "NETT THAN"].map((h) => el("th", { text: h })))]),
        el("tbody", {}, report.noLongerLinked.map((l) => el("tr", {}, [
          el("td", { class: "left party-name", text: l.party }),
          el("td", { text: formatMonth(l.registerMonth) }),
          el("td", { class: "inward", text: String(l.inwardNo) }),
          el("td", { text: l.designNo }),
          el("td", { text: l.lotNo }),
          el("td", { class: "finish-name", text: l.finish }),
          el("td", { class: "num", text: num(l.nettThan) }),
        ]))),
      ])]),
    ]));
  }

  const reportEl = el("div", { class: `report ${changed || report.saved ? "ok" : "info"}` }, children);
  const filter = attachImportFilterBar(reportEl);
  if (filter && noteSections.length) {
    noteSections[0].before(filter.bar);
    noteSections[noteSections.length - 1].after(filter.emptyNote);
  }
  $("relinkResult").replaceChildren(reportEl);
  $("relinkSave").disabled = report.saved || !changed;
  if (report.saved) toast(`Saved new links for ${num(report.changedBills)} bills`);
  else toast(changed ? `${num(report.changedBills)} of ${num(report.bills)} bills get new links` : "Links are up to date", changed ? "ok" : "warn");
}

async function runRelink(commit) {
  $("relinkCheck").disabled = true;
  $("relinkSave").disabled = true;
  importBusy($("relinkResult"), commit ? "Saving new links…" : "Checking links of imported bills…");
  try {
    renderRelink(await api("/api/billing/relink", { method: "POST", json: { commit } }));
    if (commit) state.entriesCache.clear();
  } catch (error) {
    const errors = error.errors || [error.message];
    $("relinkResult").replaceChildren(el("div", { class: "report err" }, [
      importBanner({ tone: "err", title: "Could not check links", subtitle: "Please try again or check the details below." }),
      importIssueBucket({ heading: "Problems found", tone: "err", groups: groupByClassifier(errors, classifyBillError), defaultOpen: true }),
    ]));
    toast(`Could not ${commit ? "save" : "check"} the links: ${errors[0]}`, "err");
  } finally {
    $("relinkCheck").disabled = false;
  }
}

$("relinkCheck").addEventListener("click", () => runRelink(false));
$("relinkSave").addEventListener("click", () => runRelink(true));

function leftoverPanel(leftovers) {
  const note = el("input", { type: "text", id: "elsewhereNote", value: "Billed in Excel" });
  const all = el("input", { type: "checkbox" });
  const rows = leftovers.map((l) => {
    const box = el("input", { type: "checkbox", class: "leftover", "data-id": String(l.entryId) });
    return el("tr", { class: l.dispatchState === "none" ? "pending" : "" }, [el("td", {}, [box]),
      el("td", { class: "left party-name", text: l.party }),
      el("td", { text: formatMonth(l.registerMonth) }),
      el("td", { class: "inward", text: String(l.inwardNo) }),
      el("td", { text: l.designNo }),
      el("td", { text: l.lotNo }),
      el("td", { class: "finish-name", text: l.finish }),
      el("td", { class: "num", text: num(l.nettThan) }),
      el("td", { text: DISPATCH_TEXT[l.dispatchState] }),
    ]);
  });
  all.addEventListener("input", () => document.querySelectorAll(".leftover").forEach((b) => { b.checked = all.checked; }));
  const mark = el("button", { type: "button", id: "markElsewhere", text: "Mark ticked entries as already billed", onclick: async () => {
    const ids = [...document.querySelectorAll(".leftover")].filter((b) => b.checked).map((b) => Number(b.dataset.id));
    try {
      const result = await api("/api/billing/elsewhere", { method: "POST", json: { entryIds: ids, note: note.value } });
      toast(`Marked ${num(result.changed)} ${result.changed === 1 ? "entry" : "entries"} as already billed`);
      document.querySelectorAll(".leftover").forEach((b) => { if (b.checked) b.closest("tr").remove(); });
      state.entriesCache.clear();
    } catch (error) {
      toast(error.message, "err");
    }
  } });
  return el("div", { class: "ir-table-card" }, [
    el("h3", { text: `Inward entries of these parties that no bill line was linked to (${num(leftovers.length)})` }),
    el("p", { class: "muted", text: "Tick the ones that were billed in Excel (for example per-lot lines). Leave the ones still to be billed — undelivered entries usually stay unticked." }),
    el("div", { class: "table-wrap" }, [el("table", { class: "register" }, [
      el("thead", {}, [el("tr", {}, [el("th", {}, [all]), ...["PARTY", "REG. MONTH", "INW. NO.", "D.N.", "LOT N.", "FINISH", "NETT THAN", "DISPATCH"].map((h) => el("th", { text: h }))])]),
      el("tbody", {}, rows)])]),
    el("div", { class: "actions", style: "align-items: flex-end" }, [field("Note", note), mark]),
  ]);
}

function showBillImportError(error) {
  importRequestError($("billImportResult"), error, classifyBillError, false);
}

$("billImportFile").addEventListener("change", () => { $("billImportRun").disabled = true; $("billImportResult").replaceChildren(); billsState.importReport = null; });
$("billImportCancel").addEventListener("click", () => {
  $("billImportFile").value = "";
  $("billImportRun").disabled = true;
  $("billImportResult").replaceChildren();
  billsState.importReport = null;
});
$("billImportCheck").addEventListener("click", async () => {
  if (!$("billImportFile").files[0]) { showBillImportError({ errors: ["Choose the bill workbook first."] }); return; }
  $("billImportCheck").disabled = true;
  $("billImportRun").disabled = true;
  $("billImportCancel").disabled = true;
  $("billImportFile").disabled = true;
  importBusy($("billImportResult"), "Checking the bill workbook…");
  try { renderBillImport(await sendBillImport(false)); } catch (error) {
    showBillImportError(error);
  } finally {
    $("billImportCheck").disabled = false;
    $("billImportCancel").disabled = false;
    $("billImportFile").disabled = false;
  }
});
$("billImportRun").addEventListener("click", async () => {
  $("billImportCheck").disabled = true;
  $("billImportRun").disabled = true;
  $("billImportCancel").disabled = true;
  $("billImportFile").disabled = true;
  importBusy($("billImportResult"), "Importing bills…");
  try {
    renderBillImport(await sendBillImport(true));
    state.entriesCache.clear();
  } catch (error) {
    importRequestError($("billImportResult"), error, classifyBillError, true);
  } finally {
    $("billImportCheck").disabled = false;
    $("billImportCancel").disabled = false;
    $("billImportFile").disabled = false;
  }
});

subviewHandlers["bills-make"] = () => {
  clearBillCache();
  return refreshToBill();
};
subviewHandlers["bills-saved"] = () => {
  billCache.prefetch++;
  return refreshInvoices();
};
