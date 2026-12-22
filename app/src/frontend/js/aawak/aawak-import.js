"use strict";

// Importing an Aawak workbook.

// ---------- Import → Aawak workbook ----------
async function sendAawakImport(commit) {
  const file = $("aawakImportFile").files[0];
  if (!file) { toast("Choose an Aawak workbook first.", "err"); return null; }
  const form = new FormData();
  form.append("file", file);
  form.append("month", $("aawakImportMonth").value);
  form.append("commit", commit ? "true" : "false");
  form.append("groups", $("aawakImportGroups").checked ? "true" : "false");
  return api("/api/import/aawak", { method: "POST", body: form });
}

function aawakBannerInfo(report, ok, attentionCount) {
  if (!ok) {
    return {
      tone: "err",
      title: "Cannot import this file",
      subtitle: "Fix the red items below in Excel, save the workbook, then click 1. Check file again.",
    };
  }
  if (report.imported) {
    return {
      tone: "done",
      title: "Imported ✓",
      subtitle: "Aawak rows are saved. Check the report for any slips that could not be linked. A backup was taken first.",
    };
  }
  if (report.upToDate && $("aawakImportGroups").checked && report.groups.some((g) => !g.currentGroup)) {
    return {
      tone: attentionCount > 0 ? "warn" : "ok",
      title: "Rows are up to date — party groups are ready to save",
      subtitle: attentionCount > 0
        ? "Review the warnings below, then click 2. Import to save the party groups."
        : "Nothing is saved yet. Click 2. Import to save the party groups.",
    };
  }
  if (report.upToDate) {
    return {
      tone: "info",
      title: "Already up to date: nothing new in this file",
      subtitle: "All rows in this Aawak workbook are already saved in the app.",
    };
  }
  if (attentionCount > 0) {
    return {
      tone: "warn",
      title: "Checked: nothing is saved yet",
      subtitle: "Review the yellow warnings below, then click 2. Import to save (a backup is taken automatically).",
    };
  }
  return {
    tone: "ok",
    title: "Checked: nothing is saved yet",
    subtitle: "Everything looks good. Click 2. Import to save (a backup is taken automatically).",
  };
}

function renderAawakReport(report) {
  aawakState.importReport = report;
  const ok = report.errors.length === 0;
  const errorGroups = groupByClassifier(report.errors, classifyAawakError);
  const warningGroups = groupByClassifier(report.warnings, classifyAawakWarning);
  const attentionGroups = warningGroups.filter((g) => g.severity === "attention");
  const autoGroups = warningGroups.filter((g) => g.severity === "auto");
  const attentionCount = attentionGroups.reduce((sum, g) => sum + g.items.length, 0);
  const autoCount = autoGroups.reduce((sum, g) => sum + g.items.length, 0);
  const banner = aawakBannerInfo(report, ok, attentionCount);

  const actions = report.imported ? [
    el("button", { type: "button", class: "secondary", id: "aawakShowImported", text: "Show in Aawak register", onclick: async () => {
      aawakRowFilter.clear();
      showAawakSubview("register");
      returnTrips.push({ kind: "import", view: "import", scroll: [] });
      await switchView("aawak");
      returnTrips.pop();
      await fillAawakMonths(report.aawakMonth);
      aawakState.rowsKey = null;
      await renderAawakRegister();
    } }),
  ] : [];

  const kpis = [
    report.errors.length ? { label: "Must fix (Errors)", value: report.errors.length, tone: "err", jumpTo: "aawakErrorsBucket" } : null,
    attentionCount ? { label: "Warnings to check", value: attentionCount, tone: "warn", jumpTo: "aawakAttentionBucket" } : null,
    { label: "New rows", value: report.added, tone: report.added > 0 ? "ok" : "" },
    { label: "Updated", value: report.updated, tone: report.updated > 0 ? "changed" : "", jumpTo: report.changes.length ? "aawakChangesGroup" : "" },
    { label: "Unchanged", value: report.unchanged },
    report.removed ? { label: "Removed", value: report.removed, tone: "err", jumpTo: report.notInWorkbook.length ? "aawakRemovedGroup" : "" } : null,
    report.keptDeleted ? { label: "Kept deleted", value: report.keptDeleted } : null,
    report.keptTyped ? { label: "Typed in the app, kept", value: report.keptTyped, jumpTo: report.kept.length ? "aawakKeptGroup" : "" } : null,
    autoCount ? { label: "Handled automatically", value: autoCount, tone: "info", jumpTo: "aawakAutoSection" } : null,
  ];

  const totals = [
    ["Rows", report.rows],
    ["NAG", report.nag],
    ...(report.links ? [
      ["Linked to slips", report.links.linked],
      ["NAG differs", report.links.nagDiffers],
      ["Slips not found", report.links.partlyLinked + report.links.notLinked],
    ] : []),
  ];

  const sections = [];
  if (errorGroups.length) {
    sections.push(importIssueBucket({
      id: "aawakErrorsBucket",
      heading: "Must fix in Excel before importing",
      subtitle: "Nothing is saved until these are resolved",
      tone: "err",
      groups: errorGroups,
      defaultOpen: true,
    }));
  }
  if (attentionGroups.length) {
    sections.push(importIssueBucket({
      id: "aawakAttentionBucket",
      heading: "Warnings — check these",
      tone: "warn",
      groups: attentionGroups,
      defaultOpen: true,
    }));
  }
  if (report.changes.length) {
    sections.push(importGroupCard({
      id: "aawakChangesGroup",
      title: "Changes from the workbook",
      tone: "changed",
      count: report.changes.length,
      open: report.changes.length <= 20,
      itemNodes: report.changes.map(renderGenericIssueItem),
    }));
  }
  if (report.kept.length) {
    sections.push(importGroupCard({
      id: "aawakKeptGroup",
      title: "Kept as in the app",
      tone: "warn",
      count: report.kept.length,
      open: report.kept.length <= 15,
      itemNodes: report.kept.map(renderGenericIssueItem),
    }));
  }
  if (report.notInWorkbook.length) {
    sections.push(importGroupCard({
      id: "aawakRemovedGroup",
      title: "No longer in the workbook",
      tone: "err",
      count: report.notInWorkbook.length,
      open: report.notInWorkbook.length <= 15,
      itemNodes: report.notInWorkbook.map(renderGenericIssueItem),
    }));
  }
  if (report.groups.length) {
    sections.push(importGroupCard({
      title: "Party groups in the workbook",
      tone: "info",
      count: report.groups.length,
      open: false,
      itemNodes: report.groups.map((g) => el("li", { class: "ir-item", "data-search": `${g.party} ${g.group} ${g.currentGroup || ""}` }, [
        el("span", { class: "ir-badge-party", "data-no-i18n": "all", text: g.party }),
        el("span", { class: "ir-msg", text: g.currentGroup
          ? `${g.group} in the workbook, ${g.currentGroup} in the app (kept)`
          : `${g.group}${g.applied ? " ✓ given" : $("aawakImportGroups").checked ? " (will be given on import)" : " (tick the box above to give it)"}` }),
      ])),
    }));
  }
  if (autoGroups.length) {
    sections.push(importAutoHandledSection({
      id: "aawakAutoSection",
      total: autoCount,
      groups: autoGroups,
    }));
  }

  const notes = [
    report.addedParties.length ? el("div", { class: "ir-party-note", text: `Parties ${report.imported ? "added" : "to add"} as inactive: ${report.addedParties.join(", ")}` }) : "",
    report.addedTransporters.length ? el("div", { class: "ir-party-note", text: `Lorry walas ${report.imported ? "added" : "to add"}: ${report.addedTransporters.join(", ")}` }) : "",
  ];

  const reportTone = !ok ? "err" : report.imported ? "ok" : banner.tone;
  const reportEl = el("div", { class: `report ${reportTone}` }, [
    importBanner({
      ...banner,
      meta: [
        { label: "File", value: report.fileName, raw: true },
        { label: "Aawak month", value: report.aawakMonth ? formatMonth(report.aawakMonth) : "—", raw: true },
      ],
      actions,
    }),
    importKpiRow(kpis),
    importTotalsStrip("Totals in this Aawak file", totals),
    ...notes,
    ...sections,
  ]);

  const filter = attachImportFilterBar(reportEl);
  if (filter && sections.length) {
    sections[0].before(filter.bar);
    reportEl.append(filter.emptyNote);
  }
  $("aawakImportResult").replaceChildren(reportEl);
}

$("aawakImportFile").addEventListener("change", () => {
  $("aawakImportRun").disabled = true;
  $("aawakImportResult").replaceChildren();
  aawakState.importReport = null;
});
for (const id of ["aawakImportMonth", "aawakImportGroups"]) $(id).addEventListener("change", () => {
  $("aawakImportRun").disabled = true;
  $("aawakImportResult").replaceChildren();
  aawakState.importReport = null;
});
$("aawakImportCancel").addEventListener("click", () => {
  $("aawakImportFile").value = "";
  $("aawakImportRun").disabled = true;
  $("aawakImportResult").replaceChildren();
  aawakState.importReport = null;
});
$("aawakImportCheck").addEventListener("click", async () => {
  if (!$("aawakImportFile").files[0]) { importRequestError($("aawakImportResult"), { errors: ["Choose an Aawak workbook first."] }, classifyAawakError, false); return; }
  $("aawakImportCheck").disabled = true;
  $("aawakImportRun").disabled = true;
  for (const id of ["aawakImportCancel", "aawakImportFile", "aawakImportMonth", "aawakImportGroups"]) $(id).disabled = true;
  importBusy($("aawakImportResult"), "Checking the Aawak workbook…");
  try {
    const report = await sendAawakImport(false);
    if (!report) return;
    renderAawakReport(report);
    $("aawakImportRun").disabled = report.errors.length > 0 || (report.upToDate && !($("aawakImportGroups").checked && report.groups.some((g) => !g.currentGroup)));
    if (report.errors.length) toast(`Problems found in the workbook (${num(report.errors.length)}): nothing imported`, "err");
    else if (report.upToDate && $("aawakImportRun").disabled) toast("Nothing new to import", "warn");
    else if (report.warnings.some((warning) => classifyAawakWarning(warning).severity === "attention")) toast("Check passed with warnings — review the report.", "warn");
    else toast("Check passed — review the report.");
  } catch (error) {
    importRequestError($("aawakImportResult"), error, classifyAawakError, false);
  } finally {
    $("aawakImportCheck").disabled = false;
    for (const id of ["aawakImportCancel", "aawakImportFile", "aawakImportMonth", "aawakImportGroups"]) $(id).disabled = false;
  }
});
$("aawakImportRun").addEventListener("click", async () => {
  $("aawakImportCheck").disabled = true;
  $("aawakImportRun").disabled = true;
  for (const id of ["aawakImportCancel", "aawakImportFile", "aawakImportMonth", "aawakImportGroups"]) $(id).disabled = true;
  importBusy($("aawakImportResult"), "Importing the Aawak workbook…");
  try {
    const report = await sendAawakImport(true);
    if (!report) return;
    renderAawakReport(report);
    if (report.imported) {
      aawakState.rowsKey = null;
      toast(`Imported ✓ ${formatMonth(report.aawakMonth)}: ${num(report.added)} new, ${num(report.updated)} updated`);
      try {
        await loadMasters();
      } catch (error) {
        importRefreshError($("aawakImportResult"), error);
      }
    } else if (report.errors.length) {
      toast(`Problems found in the workbook (${num(report.errors.length)}): nothing imported`, "err");
    } else {
      toast("Nothing new to import", "warn");
    }
  } catch (error) {
    importRequestError($("aawakImportResult"), error, classifyAawakError, true);
  } finally {
    $("aawakImportCheck").disabled = false;
    for (const id of ["aawakImportCancel", "aawakImportFile", "aawakImportMonth", "aawakImportGroups"]) $(id).disabled = false;
  }
});
