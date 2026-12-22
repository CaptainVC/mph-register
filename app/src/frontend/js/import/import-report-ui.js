"use strict";

// Shared presentation and grouping for Excel import reports (Inward register, Bills, Relink, Aawak).
// Groups flat server messages into plain-language categories, separates items that need attention from
// automatic notes, and adds live search + expand/collapse controls without nested vertical scrollboxes.

const IMPORT_ICONS = { ok: "✓", done: "✓", warn: "!", err: "✕", info: "i" };

function importBusy(container, text) {
  container.replaceChildren(el("div", { class: "ir-busy", role: "status" }, [
    el("span", { class: "ir-spinner", "aria-hidden": "true" }),
    el("span", { text }),
  ]));
}

function importRequestError(container, error, classify, commit) {
  const errors = Array.isArray(error.errors) && error.errors.length ? error.errors : [error.message];
  const title = commit ? "Import could not be confirmed" : "Could not check the file";
  container.replaceChildren(el("div", { class: "report err", role: "alert" }, [
    importBanner({
      tone: "err",
      title,
      subtitle: commit
        ? "Check the register before trying again: the import may have been saved."
        : "Check the details below, then try checking the file again.",
    }),
    importIssueBucket({ heading: "Problems found", tone: "err", groups: groupByClassifier(errors, (issue) => {
      const group = classify(issue);
      return group.key === "other-error" ? { ...group, hint: "Check the details below, then try checking the file again." } : group;
    }), defaultOpen: true }),
  ]));
  toast(title, "err");
}

function importRefreshError(container, error) {
  container.append(el("p", { class: "message err", role: "alert", text: `Saved, but the screen could not refresh: ${error.message}` }));
  toast("Saved, but the screen could not refresh.", "warn");
}

function importBanner({ tone, title, subtitle, meta = [], actions = [] }) {
  const metaNodes = meta.filter((m) => m && m.value !== "" && m.value !== undefined && m.value !== null).map((m) =>
    el("span", { class: "ir-meta-pill" }, [
      el("span", { text: m.label }),
      el("b", { text: String(m.value), ...(m.raw ? { "data-no-i18n": "all" } : {}) }),
    ]));
  return el("div", { class: `ir-banner ir-${tone}` }, [
    el("span", { class: "ir-icon", "aria-hidden": "true", text: IMPORT_ICONS[tone] || "i" }),
    el("div", { class: "ir-banner-main" }, [
      el("h2", { text: title }),
      subtitle ? el("p", { class: "ir-subtitle", text: subtitle }) : "",
      metaNodes.length ? el("div", { class: "ir-meta" }, metaNodes) : "",
    ]),
    actions.length ? el("div", { class: "report-actions" }, actions) : "",
  ]);
}

function importJumpTo(id) {
  const target = $(id);
  if (!target) return;
  for (let node = target; node; node = node.parentElement) {
    if (node.tagName === "DETAILS") node.open = true;
  }
  target.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function importKpiRow(items) {
  const visible = items.filter(Boolean);
  if (!visible.length) return "";
  return el("div", { class: "ir-kpis" }, visible.map((item) => {
    const tag = item.jumpTo ? "button" : "div";
    const props = {
      class: `ir-kpi${item.tone ? ` ir-tone-${item.tone}` : ""}`,
      ...(item.jumpTo ? { type: "button", onclick: () => importJumpTo(item.jumpTo) } : {}),
    };
    return el(tag, props, [
      el("span", { class: "ir-kpi-label", text: item.label }),
      el("b", { class: "ir-kpi-val", text: typeof item.value === "number" ? num(item.value) : String(item.value) }),
      item.sub ? el("span", { class: "ir-kpi-sub", text: item.sub }) : "",
    ]);
  }));
}

function importTotalsStrip(title, stats) {
  const visible = stats.filter(Boolean);
  if (!visible.length) return "";
  return el("div", { class: "ir-totals-box" }, [
    el("div", { class: "ir-totals-head", text: title }),
    el("div", { class: "ir-totals-grid" }, visible.map(([label, value]) =>
      el("div", { class: "ir-total-cell" }, [
        el("span", { text: label }),
        el("b", { text: typeof value === "number" ? num(value) : String(value) }),
      ]))),
  ]);
}

function importSearchText(node) {
  return (node.dataset.search || node.textContent || "").toLowerCase();
}

// Live search and expand/collapse controls for all grouped sections inside a report container.
function attachImportFilterBar(reportNode) {
  const items = () => [...reportNode.querySelectorAll(".ir-item")];
  if (items().length < 2) return null;

  const input = el("input", { type: "search", placeholder: "Search row, INW. NO., party, bill, or text…", "aria-label": "Filter report items" });
  const clearBtn = el("button", { type: "button", class: "ir-search-clear hidden", title: "Clear search", "aria-label": "Clear search", text: "×" });
  const countEl = el("span", { class: "ir-filter-count", role: "status" });
  const expandBtn = el("button", { type: "button", class: "secondary", text: "Expand all" });
  const emptyNote = el("div", { class: "ir-empty-filter hidden", text: "No items match your search." });

  const detailsList = () => [...reportNode.querySelectorAll("details.ir-group, details.ir-auto-wrap")];
  let expanded = false;

  function syncExpandLabel() {
    const all = detailsList().filter((d) => !d.classList.contains("hidden"));
    expanded = all.length > 0 && all.every((d) => d.open);
    expandBtn.textContent = expanded ? "Collapse all" : "Expand all";
  }

  function applyFilter() {
    const q = input.value.trim().toLowerCase();
    clearBtn.classList.toggle("hidden", q.length === 0);
    const allItems = items();
    let shown = 0;
    for (const item of allItems) {
      const match = !q || importSearchText(item).includes(q);
      item.classList.toggle("hidden", !match);
      if (match) shown++;
    }
    for (const group of reportNode.querySelectorAll("details.ir-group")) {
      const groupItems = [...group.querySelectorAll(".ir-item")];
      const matches = groupItems.filter((i) => !i.classList.contains("hidden")).length;
      group.classList.toggle("hidden", q.length > 0 && matches === 0);
      const countBadge = group.querySelector(":scope > summary .ir-count");
      if (countBadge) countBadge.textContent = q ? `${num(matches)} / ${num(groupItems.length)}` : num(groupItems.length);
      if (q && matches > 0) group.open = true;
    }
    for (const autoWrap of reportNode.querySelectorAll("details.ir-auto-wrap")) {
      const visibleGroups = [...autoWrap.querySelectorAll("details.ir-group")].filter((g) => !g.classList.contains("hidden")).length;
      autoWrap.classList.toggle("hidden", q.length > 0 && visibleGroups === 0);
      if (q && visibleGroups > 0) autoWrap.open = true;
    }
    for (const bucket of reportNode.querySelectorAll(".ir-bucket")) {
      const visibleGroups = [...bucket.querySelectorAll("details.ir-group")].filter((g) => !g.classList.contains("hidden")).length;
      bucket.classList.toggle("hidden", q.length > 0 && visibleGroups === 0);
    }
    countEl.textContent = q ? `Showing ${num(shown)} of ${num(allItems.length)} items` : "";
    emptyNote.classList.toggle("hidden", !q || shown > 0);
    syncExpandLabel();
  }

  input.addEventListener("input", applyFilter);
  clearBtn.addEventListener("click", () => { input.value = ""; applyFilter(); input.focus(); });
  expandBtn.addEventListener("click", () => {
    const next = !expanded;
    for (const d of detailsList()) {
      if (!d.classList.contains("hidden")) d.open = next;
    }
    syncExpandLabel();
  });
  reportNode.addEventListener("toggle", (e) => {
    if (e.target.matches("details.ir-group, details.ir-auto-wrap")) syncExpandLabel();
  }, true);

  syncExpandLabel();
  const bar = el("div", { class: "ir-toolbar" }, [
    el("div", { class: "ir-search-wrap" }, [input, clearBtn]),
    countEl,
    el("div", { class: "ir-toolbar-actions" }, [expandBtn]),
  ]);
  return { bar, emptyNote };
}

function importGroupCard({ id, titleId, listId, title, hint, tone = "neutral", count, open = false, itemNodes }) {
  return el("details", { class: `ir-group ir-tone-${tone}`, ...(id ? { id } : {}), ...(open ? { open: "" } : {}) }, [
    el("summary", { class: "ir-group-head" }, [
      el("span", { class: "ir-group-title", ...(titleId ? { id: titleId } : {}), text: title }),
      el("span", { class: "ir-count", text: num(count) }),
    ]),
    el("div", { class: "ir-group-body" }, [
      hint ? el("p", { class: "ir-hint", text: hint }) : "",
      el("ul", { class: "ir-list", ...(listId ? { id: listId } : {}) }, itemNodes),
    ]),
  ]);
}

function groupByClassifier(issues, classify) {
  const map = new Map();
  for (const raw of issues) {
    const item = typeof raw === "string" ? { row: 0, message: raw } : raw;
    const cat = classify(item);
    let bucket = map.get(cat.key);
    if (!bucket) {
      bucket = { ...cat, items: [] };
      map.set(cat.key, bucket);
    }
    bucket.items.push(item);
  }
  return [...map.values()].sort((a, b) => a.order - b.order);
}

// Renders a generic server issue with clean row / bill / slip badges so it scans at a glance.
function renderGenericIssueItem(issue) {
  const msg = issue.message || "";
  const badges = [];
  let text = msg;

  if (issue.row) badges.push(el("span", { class: "ir-badge ir-badge-row", text: `Excel row ${issue.row}` }));

  // Bill prefix like "MPH/26-27/0012 row 3: ..." or "A1 (MPH/26-27/0012): ..." or "MPH/26-27/0012: ..."
  const billRow = /^(\S+)\s+row\s+(\d+):\s*(.+)$/.exec(text);
  const cellBill = /^([A-Z]+\d+)(?:\s+\(([^)]+)\))?:\s*(.+)$/.exec(text);
  const billOnly = /^([A-Z][A-Z0-9/-]*\/\d+):\s*(.+)$/.exec(text);
  if (billRow) {
    badges.push(el("span", { class: "ir-badge ir-badge-bill", "data-no-i18n": "all", text: billRow[1] }));
    badges.push(el("span", { class: "ir-badge ir-badge-row", text: `Row ${billRow[2]}` }));
    text = billRow[3];
  } else if (cellBill) {
    badges.push(el("span", { class: "ir-badge ir-badge-row", "data-no-i18n": "all", text: cellBill[1] }));
    if (cellBill[2]) badges.push(el("span", { class: "ir-badge ir-badge-bill", "data-no-i18n": "all", text: cellBill[2] }));
    text = cellBill[3];
  } else if (billOnly) {
    badges.push(el("span", { class: "ir-badge ir-badge-bill", "data-no-i18n": "all", text: billOnly[1] }));
    text = billOnly[2];
  }

  return el("li", { class: "ir-item", "data-search": `${issue.row ? `row ${issue.row} ` : ""}${msg}` }, [
    ...badges,
    el("span", { class: "ir-msg", text }),
  ]);
}

function importIssueBucket({ id, heading, subtitle, tone, groups, defaultOpen }) {
  if (!groups.length) return "";
  return el("section", { class: `ir-bucket ir-tone-${tone}`, ...(id ? { id } : {}) }, [
    el("div", { class: "ir-bucket-head" }, [
      el("h3", { text: heading }),
      subtitle ? el("span", { class: "ir-bucket-sub", text: subtitle }) : "",
    ]),
    ...groups.map((g) => importGroupCard({
      title: g.title,
      hint: g.hint,
      tone,
      count: g.items.length,
      open: defaultOpen,
      itemNodes: g.items.map(renderGenericIssueItem),
    })),
  ]);
}

function importAutoHandledSection({ id, total, groups }) {
  if (!groups.length) return "";
  return el("details", { class: "ir-auto-wrap", ...(id ? { id } : {}) }, [
    el("summary", {}, [
      el("span", { class: "ir-group-title", text: "Handled automatically — good to know" }),
      el("span", { class: "ir-bucket-sub", text: "No action needed" }),
      el("span", { class: "ir-count", text: num(total) }),
    ]),
    el("div", { class: "ir-auto-body" }, groups.map((g) => importGroupCard({
      title: g.title,
      hint: g.hint,
      tone: "info",
      count: g.items.length,
      open: false,
      itemNodes: g.items.map(renderGenericIssueItem),
    }))),
  ]);
}

// ---------- Inward structured entry renderers ----------
function parseSlipHeader(message) {
  const m = /^INW\. NO\. (\d+) of (\d{4}-\d{2}-\d{2}) \((.+?)\)(?:,\s*(\d{4}-\d{2}) register)?:\s*(.+?)\.?$/.exec(message);
  if (!m) return null;
  return { inwardNo: m[1], date: m[2], party: m[3], otherMonth: m[4] || "", rest: m[5] };
}

function slipIdentityNodes(row, slip) {
  const nodes = [];
  if (row) nodes.push(el("span", { class: "ir-badge ir-badge-row", text: `Excel row ${row}` }));
  nodes.push(el("span", { class: "ir-badge ir-badge-slip", text: `INW. NO. ${slip.inwardNo}` }));
  nodes.push(el("span", { class: "ir-badge-date", "data-no-i18n": "all", text: formatDate(slip.date) }));
  nodes.push(el("span", { class: "ir-badge-party", "data-no-i18n": "all", text: slip.party }));
  if (slip.otherMonth) {
    nodes.push(el("span", { class: "ir-badge ir-badge-month", text: `${formatMonth(slip.otherMonth)} register` }));
  }
  return nodes;
}

function renderInwardAddedItem(issue) {
  const slip = parseSlipHeader(issue.message);
  if (!slip) return renderGenericIssueItem(issue);
  const parts = slip.rest.split(", ").filter(Boolean);
  return el("li", { class: "ir-item", "data-search": `row ${issue.row} ${issue.message}` }, [
    ...slipIdentityNodes(issue.row, slip),
    el("div", { class: "ir-chips-row" }, parts.map((p) => el("span", { class: "ir-chip", text: p }))),
  ]);
}

function renderChangeChip(part) {
  const arrow = /^([A-Z. ]+?)\s+(.+?)\s+→\s+(.+)$/.exec(part);
  if (arrow) {
    return el("span", { class: "ir-chip ir-chip-change" }, [
      el("span", { class: "ir-chip-label", text: arrow[1].trim() }),
      el("span", { class: "ir-chip-old", "data-no-i18n": "all", text: arrow[2] }),
      el("span", { class: "ir-chip-arrow", text: "→" }),
      el("span", { class: "ir-chip-new", "data-no-i18n": "all", text: arrow[3] }),
    ]);
  }
  return el("span", { class: "ir-chip ir-chip-change", text: part });
}

function renderInwardChangeItem(issue) {
  const slip = parseSlipHeader(issue.message);
  if (!slip) return renderGenericIssueItem(issue);
  const parts = slip.rest.split("; ").filter(Boolean);
  return el("li", { class: "ir-item", "data-search": `row ${issue.row} ${issue.message}` }, [
    ...slipIdentityNodes(issue.row, slip),
    el("div", { class: "ir-chips-row" }, parts.map(renderChangeChip)),
  ]);
}

function renderInwardKeptItem(issue) {
  const slip = parseSlipHeader(issue.message);
  if (slip) {
    const parts = slip.rest.split("; ").filter(Boolean);
    return el("li", { class: "ir-item", "data-search": `row ${issue.row} ${issue.message}` }, [
      ...slipIdentityNodes(issue.row, slip),
      el("div", { class: "ir-chips-row" }, parts.map((p) => el("span", { class: "ir-chip ir-chip-kept", text: p }))),
    ]);
  }
  const del = /^INW\. NO\. (\d+) of (\d{4}-\d{2}-\d{2}) \((.+?)\) was deleted in the app; (.+)$/.exec(issue.message);
  if (del) {
    return el("li", { class: "ir-item", "data-search": `row ${issue.row} ${issue.message}` }, [
      ...slipIdentityNodes(issue.row, { inwardNo: del[1], date: del[2], party: del[3], otherMonth: "" }),
      el("span", { class: "ir-msg", text: `Deleted in the app; ${del[4]}` }),
    ]);
  }
  return renderGenericIssueItem(issue);
}

function renderInwardNotInWorkbookItem(issue) {
  const m = /^INW\. NO\. (\d+) of (\d{4}-\d{2}-\d{2}) \((.+?)\) (will be removed|was removed|was entered in the app; it stays)\.$/.exec(issue.message);
  if (!m) return renderGenericIssueItem(issue);
  const stays = m[4].startsWith("was entered");
  const label = m[4] === "will be removed" ? "Will be removed" : m[4] === "was removed" ? "Removed" : "Entered in the app — stays safe";
  return el("li", { class: "ir-item", "data-search": `${issue.message} ${label}` }, [
    ...slipIdentityNodes(0, { inwardNo: m[1], date: m[2], party: m[3], otherMonth: "" }),
    el("span", { class: `ir-badge ${stays ? "ir-badge-safe" : "ir-badge-remove"}`, text: label }),
  ]);
}

// ---------- Issue Classifiers ----------
function classifyInwardError(issue) {
  const m = issue.message || "";
  if (m.startsWith("This exact file was already imported")) {
    return { key: "already-imported", order: 1, title: "This file was already imported",
      hint: "This exact Excel file is already saved in the app. If you edited it, save your changes in Excel first and pick the updated file." };
  }
  if (m.startsWith("Missing columns:")) {
    return { key: "missing-columns", order: 2, title: "Missing Excel columns",
      hint: "Check that you selected an Inward Register workbook and that row 1 headings were not renamed or deleted." };
  }
  if (m.startsWith("Register month is missing") || m.startsWith("Could not read the workbook")
    || m.startsWith("The workbook has no sheet") || m.startsWith("The Main sheet is empty") || m.startsWith("No entries with a party")) {
    return { key: "file-structure", order: 3, title: "File or month problem",
      hint: "Pick a valid monthly Inward Register workbook with a Main sheet and choose the right Register month." };
  }
  if (m.includes("is on bill ") || m.includes("is marked as billed outside the app")) {
    return { key: "billed-missing", order: 4, title: "Billed entries missing from this workbook",
      hint: "The app never deletes an entry that is already billed. Put these rows back in Excel, or cancel the bill / undo the mark in the app first." };
  }
  if (m.includes("but no party")) {
    return { key: "missing-party", order: 5, title: "Rows have data without a Party name",
      hint: "Fill in the Party name in Excel on these rows, or clear the stray cells if the row is not an entry." };
  }
  if (m.includes("DATE is not a valid date")) {
    return { key: "bad-date", order: 6, title: "Invalid or missing Date",
      hint: "Enter a proper date in the DATE column in Excel (for example 15/10/2026), save the file, and check again." };
  }
  if (m.includes("is not a whole number")) {
    return { key: "bad-number", order: 7, title: "Invalid number in Excel",
      hint: "Type a whole number (no letters or decimals) in these cells in Excel, save, and check again." };
  }
  if (m.includes("has a gate pass or date but no JAWAK NAG")) {
    return { key: "incomplete-dispatch", order: 8, title: "Dispatch missing JAWAK NAG",
      hint: "Enter JAWAK NAG for the dispatch, or clear its gate pass and date if nothing was sent." };
  }
  return { key: "other-error", order: 99, title: "Other problems to fix",
    hint: "Fix these items in Excel, save the workbook, and click 1. Check file again." };
}

function classifyInwardWarning(issue) {
  const m = issue.message || "";
  // Auto-handled / informational notes
  if (m.includes("was not in the party list") || m.includes("was not in the finish list")) {
    return { key: "new-masters", severity: "auto", order: 1, title: "New Parties or Finishes added as inactive",
      hint: "Added automatically so importing can proceed. You can activate regular names later in Masters." };
  }
  if (m.includes("treated as a carryover") || m.includes("matches the ") || m.includes("updates the ")
    || m.includes("was already brought in as a carryover")) {
    return { key: "carryover", severity: "auto", order: 2, title: "Carryover rows matched with other months",
      hint: "Repeated rows after blank lines were matched to their original month automatically — no duplicates are created." };
  }
  if (m.includes("marked R (repair)")) {
    return { key: "repair-mark", severity: "auto", order: 3, title: "Repairs detected automatically (R mark)",
      hint: "Saved as Repair (not charged) because LOT N. or D.N. has an R." };
  }
  if (m.includes("empty placeholder") || m.startsWith("Row skipped: it has only zero")) {
    return { key: "empty-placeholder", severity: "auto", order: 4, title: "Empty placeholder cells skipped",
      hint: "Zero-only placeholder cells with no real data were safely ignored." };
  }
  // Attention warnings
  if (m.includes("is already on bill") || m.includes("marked as billed outside the app")) {
    return { key: "billed-changed", severity: "attention", order: 1, title: "Already billed entries changed",
      hint: "The Register entry updates, while the saved bill stays as printed. Check whether the bill also needs attention." };
  }
  if (m.startsWith("Dispatched (")) {
    return { key: "over-dispatched", severity: "attention", order: 2, title: "Sent more than received (Over-dispatched)",
      hint: "JAWAK NAG total is higher than NAG + TWO PART. Check these quantities in Excel or correct them in the Register." };
  }
  if (m.includes("appears on rows ")) {
    return { key: "duplicate-inward", severity: "attention", order: 3, title: "Same INW. NO. used on multiple rows",
      hint: "Check whether the inward number was typed twice by mistake." };
  }
  if (m.includes("is not a real date") || m.includes("is before the inward date") || m.includes("has no date")) {
    return { key: "dispatch-date", severity: "attention", order: 4, title: "Dispatch date missing or invalid",
      hint: "Invalid dates are kept as text so nothing is lost. Fix them in the Register after importing." };
  }
  if (m.includes("has no gate pass number")) {
    return { key: "dispatch-gatepass", severity: "attention", order: 5, title: "Dispatch missing Gate Pass No.",
      hint: "Imported as-is. Add the gate pass number in the Register when available." };
  }
  if (m.startsWith("INW. NO. is blank") || m === "FINISH is blank." || m === "THAN + TP is 0.") {
    return { key: "missing-fields", severity: "attention", order: 6, title: "Missing INW. NO., Finish, or zero THAN",
      hint: "Imported as-is and flagged in the Register so you can fill in the missing details." };
  }
  if (m.startsWith("Sheet NAG is ") || m.startsWith("Sheet NETT THAN is ") || m.startsWith("SHORT THAN (") || m.startsWith("REP. value")) {
    return { key: "quantity-mismatch", severity: "attention", order: 7, title: "Quantity or formula difference in Excel",
      hint: "Check whether this value was typed on purpose (such as unfinished THAN) or by mistake." };
  }
  return { key: "other-warning", severity: "attention", order: 99, title: "Other warnings to check",
    hint: "These rows will still import and are flagged in the Register." };
}

function classifyBillError(issue) {
  const m = issue.message || "";
  if (m.startsWith("This exact bill file was already imported")) {
    return { key: "already-imported", order: 1, title: "This bill file was already imported",
      hint: "This exact workbook is already in the app. Save a new copy if you added new bills to it." };
  }
  if (m.startsWith("Could not read the workbook") || m.startsWith("The workbook has no sheet") || m.startsWith("No filled bills")) {
    return { key: "file-structure", order: 2, title: "File or sheet problem",
      hint: "Pick an Excel bill workbook with filled bills on the Main sheet." };
  }
  if (m.includes("already billed in the app")) {
    return { key: "double-bill", order: 3, title: "Entries already billed in the app",
      hint: "Importing would bill these inward entries twice. Cancel the existing app bill first if you want to import the Excel bill instead." };
  }
  if (m.includes("the app works out a total of")) {
    return { key: "total-mismatch", order: 4, title: "Bill total does not match Excel",
      hint: "Check rates, discount, or GST for these bills in Excel or in Masters → Parties." };
  }
  if (m.includes("is already in the app")) {
    return { key: "existing-bill", order: 5, title: "Bill number already exists in the app",
      hint: "This bill number is already saved in the app with different details or as a cancelled bill." };
  }
  if (m.startsWith("Bill number ") && m.includes("appears ")) {
    return { key: "duplicate-bill", order: 6, title: "Duplicate bill number in Excel",
      hint: "Two blocks on the Main sheet have the same bill number. Fix the duplicate number in Excel." };
  }
  if (m.includes("has no serial number") || m.includes("is not a date")) {
    return { key: "bad-header", order: 7, title: "Invalid bill number or bill date",
      hint: "Check the bill number and bill date cells in Excel, save, and check again." };
  }
  return { key: "other-error", order: 99, title: "Other problems to fix",
    hint: "Fix these items in Excel, save the workbook, and click 1. Check file again." };
}

function classifyBillWarning(issue) {
  const m = issue.message || "";
  if (m.startsWith("Nothing new to import:") || m.includes("already in the app exactly as in the workbook")) {
    return { key: "already-in-app", severity: "auto", order: 1, title: "Bills already in the app (skipped)",
      hint: "These bills match what is already saved in the app, so they are skipped safely." };
  }
  if (m.includes("was not in the party list") || m.includes("had no GSTIN or rates")) {
    return { key: "party-updates", severity: "auto", order: 2, title: "Party details added or filled from workbook",
      hint: "The app will copy missing party details and rates from the workbook's Details sheet." };
  }
  if (m.includes("read as a typing slip") || m.includes("read as received THAN") || m.includes("no design or lot; taken on this row")) {
    return { key: "smart-match", severity: "auto", order: 3, title: "Matched automatically (typing slips & plain rows)",
      hint: "Linked automatically because the THAN and numbers agreed cleanly." };
  }
  if (m.includes("could not be matched to inward entries")) {
    return { key: "unmatched", severity: "attention", order: 1, title: "Some bill lines could not be linked",
      hint: "The bills still import safely. After importing, tick any leftover inward entries below that were billed in Excel." };
  }
  if (m.includes("match inward entries of ") && m.includes("sister")) {
    return { key: "sister-firm", severity: "attention", order: 2, title: "Lines match another party's entries (possible sister firm)",
      hint: "If these parties are sister firms, put them in the same group in Masters → Parties, then re-check links." };
  }
  if (m.includes("discount on the sheet")) {
    return { key: "discount-diff", severity: "attention", order: 3, title: "Bill discount differs from party master",
      hint: "The app used the workbook's discount rate so the bill total matches Excel." };
  }
  if (m.includes("THAN billed but only") || m.includes("received ") && m.includes("but these bills show")) {
    return { key: "than-diff", severity: "attention", order: 4, title: "THAN differs between bill and inward register",
      hint: "Linked with a quantity difference — fine if some THAN went back unfinished or were billed elsewhere." };
  }
  if (m.includes("already on an earlier bill") || m.includes("on an earlier bill already")) {
    return { key: "already-earlier", severity: "attention", order: 5, title: "Entries already linked to an earlier bill",
      hint: "Skipped linking so the same inward entry is not counted on two bills." };
  }
  return { key: "other-warning", severity: "attention", order: 99, title: "Other notes to check",
    hint: "Review these notes before saving." };
}

function classifyAawakError(issue) {
  const m = issue.message || "";
  if (m.startsWith("This exact file was already imported")) {
    return { key: "already-imported", order: 1, title: "This file was already imported",
      hint: "This exact Aawak file is already in the app. Save an updated copy in Excel first." };
  }
  if (m.startsWith("Missing columns:")) {
    return { key: "missing-columns", order: 2, title: "Missing Excel columns",
      hint: "Check that you selected an Aawak workbook and row 1 headings are intact." };
  }
  if (m.startsWith("Aawak month is missing") || m.startsWith("Could not read the workbook")
    || m.startsWith("The workbook has no sheet") || m.startsWith("The Main sheet is empty") || m.startsWith("No Aawak rows")) {
    return { key: "file-structure", order: 3, title: "File or month problem",
      hint: "Pick a valid Aawak workbook and choose its month." };
  }
  if (m.includes("is on rows ")) {
    return { key: "duplicate-aawak", order: 4, title: "Duplicate Aawak NO in workbook",
      hint: "Each Aawak row needs a unique Aawak NO (for example 217 and 217A)." };
  }
  if (m.startsWith("Aawak NO") || m.startsWith("NAG")) {
    return { key: "bad-number", order: 5, title: "Invalid or missing Aawak NO / NAG",
      hint: "Enter a valid Aawak NO and NAG (1 or more) in Excel." };
  }
  if (m.includes("DATE is not a valid date")) {
    return { key: "bad-date", order: 6, title: "Invalid or missing Date",
      hint: "Enter a proper date in the DATE column in Excel." };
  }
  if (m.includes("LORRY WALA is blank")) {
    return { key: "missing-transporter", order: 7, title: "Missing Lorry Wala name",
      hint: "Fill in the LORRY WALA column in Excel for these rows." };
  }
  return { key: "other-error", order: 99, title: "Other problems to fix",
    hint: "Fix these items in Excel, save, and check again." };
}

function classifyAawakWarning(issue) {
  const m = issue.message || "";
  if (m.includes("It looks like")) {
    return { key: "close-spelling", severity: "attention", order: 1, title: "New Lorry Wala looks like an existing name",
      hint: "If it is a spelling mistake for an existing lorry wala, merge it in Masters → Lorry walas after importing." };
  }
  if (m.includes("was not in the party list") || m.includes("was not in the list; it will be added")) {
    return { key: "new-masters", severity: "auto", order: 1, title: "New Parties or Lorry Walas added",
      hint: "Added automatically so importing can finish." };
  }
  if (m.includes("is not in the Aawak month")) {
    return { key: "date-outside-month", severity: "attention", order: 2, title: "Date outside the selected Aawak month",
      hint: "Check whether the date in Excel was typed with the wrong month." };
  }
  if (m.includes("is not among the slips in COMMENTS") || m.includes("COMMENTS are still read")) {
    return { key: "inward-mismatch", severity: "attention", order: 3, title: "INW NO differs from COMMENTS",
      hint: "The app read the slip numbers from COMMENTS. Check these rows if the linked slips look wrong." };
  }
  if (m.startsWith("Row skipped:")) {
    return { key: "skipped-row", severity: "attention", order: 4, title: "Rows skipped (missing Party name)",
      hint: "These rows had data but no Party name and were skipped." };
  }
  return { key: "other-warning", severity: "attention", order: 99, title: "Other warnings to check",
    hint: "Review these notes before saving." };
}
