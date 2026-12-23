"use strict";

// Importing an inward register workbook: preview, report and import.

// ---------- Import ----------
function guessMonth(fileName) {
  const name = fileName.toUpperCase();
  const names = MONTHS.map((m) => m.toUpperCase());
  const monthIndex = names.findIndex((m) => new RegExp(`(^|[^A-Z])${m}([^A-Z]|$)`).test(name));
  const year = name.match(/(\d{2})-(\d{2})/);
  if (monthIndex < 0 || !year) return "";
  const first = 2000 + Number(year[1]);
  const calendarYear = monthIndex >= 3 ? first : first + 1;
  return `${calendarYear}-${String(monthIndex + 1).padStart(2, "0")}`;
}

function invalidateImportPreview() {
  $("runImport").disabled = true;
  $("importResult").replaceChildren();
}

const importPeriodInput = financialYearMonthInput($("importFinancialYear"), $("importMonth"), invalidateImportPreview, { automatic: true });
importPeriodInput.sync();

async function refreshImportYears() {
  importPeriodInput.fill(await api("/api/months"));
}

$("importFile").addEventListener("change", () => {
  const file = $("importFile").files[0];
  $("runImport").disabled = true;
  $("importResult").replaceChildren();
  if (file) $("importMonth").value = guessMonth(file.name) || $("importMonth").value;
  importPeriodInput.sync();
});
// Cancel drops the chosen workbook and its check result, so nothing can be imported until a file is chosen and checked again.
$("cancelImport").addEventListener("click", () => {
  $("importFile").value = "";
  invalidateImportPreview();
});

$("importMonth").addEventListener("input", () => { invalidateImportPreview(); importPeriodInput.sync(); });

async function sendImport(commit) {
  const file = $("importFile").files[0];
  if (!file) { renderImportError(["Choose a workbook first."]); return null; }
  const form = new FormData();
  form.append("file", file);
  form.append("month", $("importMonth").value);
  form.append("commit", commit ? "true" : "false");
  return api("/api/import", { method: "POST", body: form });
}

function renderImportError(errors) {
  importRequestError($("importResult"), { errors }, classifyInwardError, false);
}

function inwardBannerInfo(report, ok, update, attentionCount) {
  if (report.imported) {
    return {
      tone: "done",
      title: update ? "Updated ✓" : "Imported ✓",
      subtitle: "Saved safely in the app. A backup of your data was taken first.",
    };
  }
  if (!ok) {
    return {
      tone: "err",
      title: "Problems found — nothing imported",
      subtitle: "Fix the red items below in Excel, save your file, then click 1. Check file again.",
    };
  }
  if (report.upToDate) {
    return {
      tone: "info",
      title: "Nothing to update — no new changes in this workbook",
      subtitle: "Everything in this workbook is already saved in the app.",
    };
  }
  if (attentionCount > 0) {
    return {
      tone: "warn",
      title: update ? "Check passed — ready to update" : "Check passed — ready to import",
      subtitle: "You can still import — review the yellow warnings below first, then click 2. Import (a backup is taken automatically).",
    };
  }
  return {
    tone: "ok",
    title: update ? "Check passed — ready to update" : "Check passed — ready to import",
    subtitle: "Everything looks good. Nothing is saved yet — click 2. Import to save (a backup is taken automatically).",
  };
}

function renderReport(report) {
  const ok = report.errors.length === 0;
  const update = report.savedEntries > 0;
  const errorGroups = groupByClassifier(report.errors, classifyInwardError);
  const warningGroups = groupByClassifier(report.warnings, classifyInwardWarning);
  const attentionGroups = warningGroups.filter((g) => g.severity === "attention");
  const autoGroups = warningGroups.filter((g) => g.severity === "auto");
  const attentionCount = attentionGroups.reduce((sum, g) => sum + g.items.length, 0);
  const autoCount = autoGroups.reduce((sum, g) => sum + g.items.length, 0);
  const banner = inwardBannerInfo(report, ok, update, attentionCount);

  // After an import, the Register can show just the entries it added or updated.
  const actions = report.imported && (report.added.length || report.changes.length) ? [
    ...(report.added.length ? [el("button", { type: "button", class: "secondary", id: "showImportAdded", text: "Show new entries in the Register",
      onclick: () => showImportInRegister("importAdded", report.registerMonth).catch(showFatal) })] : []),
    ...(report.changes.length ? [el("button", { type: "button", class: "secondary", id: "showImportUpdated", text: "Show updated entries in the Register",
      onclick: () => showImportInRegister("importUpdated", report.registerMonth).catch(showFatal) })] : []),
  ] : [];
  if ((report.imported || report.upToDate) && state.info.showBills !== false) {
    actions.unshift(el("button", { type: "button", text: "Make bills", onclick: () => startBillingMonth(report.registerMonth) }));
  }

  const kpis = [
    report.errors.length ? { label: "Must fix (Errors)", value: report.errors.length, tone: "err", jumpTo: "importErrorsBucket" } : null,
    attentionCount ? { label: "Warnings to check", value: attentionCount, tone: "warn", jumpTo: "importAttentionBucket" } : null,
    update ? { label: "Entries already saved", value: report.savedEntries } : null,
    { label: "New entries", value: report.entries, tone: report.entries > 0 ? "ok" : "", jumpTo: report.added.length ? "importAddedGroup" : "" },
    update ? { label: "Entries changed", value: report.updatedEntries, tone: report.updatedEntries > 0 ? "changed" : "", jumpTo: report.changes.length ? "importUpdatedGroup" : "" } : null,
    report.otherMonthUpdates ? { label: "Entries of other months changed", value: report.otherMonthUpdates, tone: "changed", jumpTo: report.changes.length ? "importUpdatedGroup" : "" } : null,
    update ? { label: "Entries unchanged", value: report.unchangedEntries } : null,
    update && report.removedEntries ? { label: "Entries removed", value: report.removedEntries, tone: "err", jumpTo: "importNotInWorkbookGroup" } : null,
    autoCount ? { label: "Handled automatically", value: autoCount, tone: "info", jumpTo: "importAutoSection" } : null,
  ];

  const totals = [
    ["THAN", report.than],
    ["TP", report.tp],
    ["NAG", report.nag],
    ["NETT THAN", report.nettThan],
    ["TWO PART", report.twoPart],
    ["JAWAK NAG", report.dispatched],
    ["Dispatch lines", report.dispatches],
    ["Carryover rows", report.carriedOver],
    ["Carryovers merged", report.mergedCarryovers ?? 0],
  ];

  const sections = [];
  if (errorGroups.length) {
    sections.push(importIssueBucket({
      id: "importErrorsBucket",
      heading: "Must fix in Excel before importing",
      subtitle: "Nothing is saved until these are resolved",
      tone: "err",
      groups: errorGroups,
      defaultOpen: true,
    }));
  }
  if (attentionGroups.length) {
    sections.push(importIssueBucket({
      id: "importAttentionBucket",
      heading: "Warnings — check these",
      subtitle: "Imported as-is and flagged in the Register",
      tone: "warn",
      groups: attentionGroups,
      defaultOpen: true,
    }));
  }
  if (report.changes.length) {
    sections.push(importGroupCard({
      id: "importUpdatedGroup",
      titleId: "importUpdatedTitle",
      listId: "importUpdatedList",
      title: "Updated entries",
      hint: report.imported ? "These existing entries were updated with what changed in Excel." : "These existing entries will be updated with what changed in Excel.",
      tone: "changed",
      count: report.changes.length,
      open: report.changes.length <= 25,
      itemNodes: report.changes.map(renderInwardChangeItem),
    }));
  }
  if (report.added.length) {
    sections.push(importGroupCard({
      id: "importAddedGroup",
      titleId: "importAddedTitle",
      listId: "importAddedList",
      title: "New entries",
      hint: report.imported ? "These rows from Excel were added as new entries in the Register." : "These rows from Excel will be added as new entries in the Register.",
      tone: "ok",
      count: report.added.length,
      open: report.added.length <= 15,
      itemNodes: report.added.map(renderInwardAddedItem),
    }));
  }
  if (report.kept.length) {
    sections.push(importGroupCard({
      id: "importKeptGroup",
      title: "Kept as in the app",
      hint: "These were changed in the app (or by a later month's carryover rows) since the last import. If the workbook is right, change them in the Register.",
      tone: "warn",
      count: report.kept.length,
      open: report.kept.length <= 15,
      itemNodes: report.kept.map(renderInwardKeptItem),
    }));
  }
  if (report.notInWorkbook.length) {
    sections.push(importGroupCard({
      id: "importNotInWorkbookGroup",
      title: "Not in the workbook",
      hint: report.imported ? "Imported entries missing from Excel were removed; entries you typed directly in the app stayed safe." : "Imported entries missing from Excel will be removed; entries you typed directly in the app stay safe.",
      tone: report.removedEntries > 0 ? "err" : "neutral",
      count: report.notInWorkbook.length,
      open: report.removedEntries > 0 || report.notInWorkbook.length <= 15,
      itemNodes: report.notInWorkbook.map(renderInwardNotInWorkbookItem),
    }));
  }
  if (autoGroups.length) {
    sections.push(importAutoHandledSection({
      id: "importAutoSection",
      total: autoCount,
      groups: autoGroups,
    }));
  }

  const reportTone = !ok ? "err" : report.imported ? "ok" : report.upToDate ? "info" : attentionCount > 0 ? "warn" : "ok";
  const reportEl = el("div", { class: `report ${reportTone}` }, [
    importBanner({
      ...banner,
      meta: [
        { label: "File", value: report.fileName, raw: true },
        { label: "Register month", value: formatMonth(report.registerMonth), raw: true },
      ],
      actions,
    }),
    importKpiRow(kpis),
    importTotalsStrip("Totals in this Excel file", totals),
    ...sections,
  ]);

  const filter = attachImportFilterBar(reportEl);
  if (filter && sections.length) {
    sections[0].before(filter.bar);
    reportEl.append(filter.emptyNote);
  }

  $("importResult").replaceChildren(reportEl);
  const month = formatMonth(report.registerMonth);
  if (report.imported) {
    toast(update
      ? `Updated ${month}: ${num(report.entries)} new, ${num(report.changes.length)} changed, ${num(report.removedEntries)} removed`
      : `Imported ${num(report.entries)} entries into ${month}`);
  } else if (!ok) toast(`Problems found in the workbook (${num(report.errors.length)}): nothing imported`, "err");
  else if (report.upToDate) toast(`${month} is up to date: no new changes in this workbook`, "warn");
  else if (attentionCount) toast("Check passed with warnings — review the report.", "warn");
  else toast(`Check passed: ready to ${update ? "update" : "import"} ${month}`);
  $("runImport").disabled = !ok || report.imported || report.upToDate;
  state.importRemoves = report.imported ? 0 : report.removedEntries;
  state.importMonth = report.registerMonth;
}

// Opens the Register on the imported month with only the entries the import added (or updated).
async function showImportInRegister(filterKey, month) {
  $("registerSearch").value = "";
  registerSearchPick = null;
  registerRowFilter.only([filterKey]);
  registerPeriodFilter.show(await api("/api/months"), month);
  returnTrips.length = 0;
  await switchView("register");
}

$("previewImport").addEventListener("click", async () => {
  if (!$("importFile").files[0]) { renderImportError(["Choose a workbook first."]); return; }
  for (const id of ["previewImport", "cancelImport", "importFile", "importFinancialYear", "importMonth"]) $(id).disabled = true;
  $("runImport").disabled = true;
  importBusy($("importResult"), "Checking the workbook…");
  try {
    const report = await sendImport(false);
    if (report) renderReport(report);
  } catch (error) {
    renderImportError(error.errors || [error.message]);
  } finally {
    for (const id of ["previewImport", "cancelImport", "importFile", "importFinancialYear", "importMonth"]) $(id).disabled = false;
  }
});

$("runImport").addEventListener("click", async () => {
  const removes = state.importRemoves || 0;
  if (removes > 0 && !(await showConfirm({
    title: "Update the month",
    message: `Update ${formatMonth(state.importMonth)}?`,
    detail: `${num(removes)} saved ${removes === 1 ? "entry is" : "entries are"} not in this workbook and will be removed. A backup of the data file is taken first.`,
    confirmText: "Update and remove",
    cancelText: "Go back",
    tone: "danger",
  }))) return;
  for (const id of ["previewImport", "cancelImport", "importFile", "importFinancialYear", "importMonth"]) $(id).disabled = true;
  $("runImport").disabled = true;
  importBusy($("importResult"), "Importing the workbook…");
  try {
    const report = await sendImport(true);
    if (report) {
      renderReport(report);
      if (report.imported) {
        state.entriesCache.clear();
        try {
          await Promise.all([loadMasters(), refreshInfo()]);
        } catch (error) {
          importRefreshError($("importResult"), error);
        }
      }
    }
  } catch (error) {
    importRequestError($("importResult"), error, classifyInwardError, true);
  } finally {
    for (const id of ["previewImport", "cancelImport", "importFile", "importFinancialYear", "importMonth"]) $(id).disabled = false;
  }
});
