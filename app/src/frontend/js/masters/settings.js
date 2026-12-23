"use strict";

// Settings: firm details, bill rules, texts, the config file and the signature.

// ---------- Firm and bill settings ----------
const FIRM_FIELDS = [
  ["name", "Firm name"], ["gstin", "Firm GSTIN"], ["addressLine1", "Address line 1"], ["addressLine2", "Address line 2"],
  ["phoneLine", "Phone line"], ["msmeLine", "MSME / Udyam line"], ["homeStateCode", "Home state GST code (08 = Rajasthan)"], ["homeStateName", "Home state name"],
];
const RULE_FIELDS = [
  ["numberPrefix", "Bill number prefix ({FY} = 26-27)", "text"], ["totalMustStayBelow", "Bill total must stay below ₹ (0 = no limit)", "number", "1"],
  ["rowsPerBill", "Rows per bill", "number", "1"], ["combineSmallBelowThan", "Combine entries with THAN below (0 = never)", "number", "1"],
  ["combineUpTo", "Combine up to (entries per line)", "number", "1"], ["cgstPercent", "CGST %", "number", "0.01"],
  ["sgstPercent", "SGST %", "number", "0.01"], ["igstPercent", "IGST % (other states)", "number", "0.01"],
];
const TEXT_GROUPS = [
  ["Top of the bill", [["title", "Title"], ["copyLabel", "Copy label"], ["firmGstinPrefix", "Before the firm GSTIN"], ["partyDetailsLabel", "Party details label"],
    ["invoiceNoLabel", "Invoice no. label"], ["datedLabel", "Date label"], ["periodLabel", "Before the bill period"], ["periodJoiner", "Between period dates"],
    ["partyGstinPrefix", "Before the party GSTIN"], ["invoiceKind", "Kind of bill"], ["sacLine", "SAC line"]]],
  ["Column headings", [["gpnHeader", "G.P.N."], ["dnHeader", "D.N."], ["lotHeader", "LOT NO."], ["finishHeader", "FINISH"], ["thanHeader", "THAN"], ["rateHeader", "RATE"], ["amountHeader", "Amount"]]],
  ["Totals", [["grossLabel", "Gross"], ["totalRsLabel", "Total Rs."], ["discountLabel", "Discount"], ["taxableLabel", "Taxable"], ["cgstLabel", "CGST"], ["sgstLabel", "SGST"], ["igstLabel", "IGST"], ["totalLabel", "Invoice total"]]],
  ["Bottom of the bill", [["bankLine1", "Bank line 1"], ["bankLine2", "Bank line 2"], ["paymentLine", "Payment line"], ["signatory", "Signatory line"], ["signatureLabel", "Signature label"], ["checkedByLabel", "Checked-by label"]]],
];

function textInputs(values, fields, prefix) {
  const inputs = {};
  const nodes = fields.map(([key, label, type = "text", step]) => {
    const node = input(`${prefix}-${key}`, values[key] ?? "", { type, ...(step ? { step, min: "0" } : {}) });
    inputs[key] = node;
    return field(label, node);
  });
  return { inputs, nodes };
}

function settingsCard(id, title, children, note) {
  return el("section", { class: "card", id }, [el("div", { class: "card-head" }, [el("h2", { text: title }), note ? el("span", { class: "muted", text: note }) : ""]), ...children]);
}

async function renderFirmForm(fy) {
  const [settings, dataSummary] = await Promise.all([
    api(`/api/settings${fy ? `?fy=${encodeURIComponent(fy)}` : ""}`),
    api("/api/data/summary"),
  ]);
  mastersState.settings = settings;
  const form = $("firmForm");
  const firm = textInputs(settings.firm, FIRM_FIELDS, "firm");
  const rules = textInputs(settings.billRules, RULE_FIELDS, "rule");
  const limitHint = el("span", { class: "hint", id: "rule-limit-hint" });
  const showLimit = () => { const v = Number(rules.inputs.totalMustStayBelow.value); limitHint.textContent = v > 0 ? `= ${money(v)}` : "no limit"; };
  rules.inputs.totalMustStayBelow.addEventListener("input", showLimit);
  showLimit();
  rules.inputs.totalMustStayBelow.parentElement.append(limitHint);
  const limits = settings.limits;
  rules.inputs.rowsPerBill.parentElement.append(el("span", { class: "hint", id: "rule-rows-hint",
    text: `The printed bill has ${limits.templateRows}. Up to ${limits.maxRowsLetter} fit on Letter, ${limits.maxRowsA4} on A4 (smallest font ${settings.print.smallestFontPt} pt); more rows are drawn shorter.` }));

  const fyInput = input("firm-fy", settings.fy, { maxlength: "5" });
  const next = input("firm-next", settings.nextSerial, { type: "number", min: "1", step: "1" });
  fyInput.addEventListener("change", () => { if (/^\d{2}-\d{2}$/.test(fyInput.value)) renderFirmForm(fyInput.value); });

  const paper = dropdownOf([["letter", "Letter (same as the Excel bill)"], ["a4", "A4"]], settings.print.paperSize || "letter");
  paper.id = "print-paper";
  const indian = el("input", { type: "checkbox", id: "print-indian" });
  indian.checked = settings.print.indianDigitGrouping !== false;
  const smallest = input("print-smallest", settings.print.smallestFontPt, { type: "number", min: "5", max: "12", step: "0.25" });
  const fonts = Object.entries(settings.print.fontFallbacks || {}).map(([font, list]) => fontFallbackField(font, list));

  const texts = TEXT_GROUPS.map(([title, fields]) => ({ title, ...textInputs(settings.printedTexts, fields, "text") }));
  const terms = el("textarea", { id: "text-terms", rows: "4" });
  terms.value = (settings.printedTexts.terms || []).join("\n");

  const theme = dropdownOf([["light", "Light"], ["dark", "Dark"]], settings.display.theme || "light");
  theme.id = "display-theme";
  const language = dropdownOf([["en", "English"], ["hi", "हिन्दी (Hinglish)"]], settings.display.language || "en");
  language.id = "display-language";

  const featureToggle = (id, label, hint, checked) => {
    const box = el("input", { type: "checkbox", id });
    box.checked = checked;
    return {
      input: box,
      node: el("div", { class: "feature-item" }, [checkbox(box, label), el("span", { class: "hint", text: hint })]),
    };
  };
  const showImport = featureToggle("display-import", "Excel import", "Import Excel tab (inward register and bills)", settings.display.showExcelImport !== false);
  const showNewEntry = featureToggle("feature-new-entry", "New Entry", "Inward → New Entry (Full app only)", settings.display.showNewEntry === true);
  const showPartywise = featureToggle("feature-partywise", "Party-wise", "Inward → Party-wise (Full app only)", settings.display.showPartywise !== false);
  const showBills = featureToggle("feature-bills", "Bills", "Bills tab (make and saved bills)", settings.display.showBills !== false);
  const showSisterFirms = featureToggle("feature-sister-firms", "Sister firms", "Masters → Sister firms subsection", settings.display.showSisterFirms !== false);
  const dashboardToggle = featureToggle("feature-dashboard", "Dashboard", "Dashboard tab (income, unbilled work, GST and parties — hidden by default)", settings.display.showDashboard === true);
  const aawakToggle = featureToggle("feature-aawak", "Aawak", "Aawak tab and lorry walas (goods arriving at the gate — hidden by default)", settings.display.showAawak === true);
  const showColors = featureToggle("feature-colors", "Colours", "Masters → Colours subsection (hidden by default)", settings.display.showColors === true);
  const showBillingStyles = featureToggle("feature-billing-styles", "Billing styles", "Masters → Billing styles subsection (hidden by default)", settings.display.showBillingStyles === true);

  const save = el("button", { type: "submit", id: "firm-save", text: "Save settings" });
  const cards = [
    settingsCard("set-firm", "Firm details", [fieldsGrid(firm.nodes)], "Printed on every bill"),
    settingsCard("set-rules", "Bill rules", [fieldsGrid(rules.nodes)]),
    settingsCard("set-numbers", "Bill numbers", [fieldsGrid([field("Financial year", fyInput), field("Next bill number in this year", next)])], "Kept in the data file"),
    settingsCard("set-print", "Printing", [
      fieldsGrid([field("Paper", paper), field("Smallest font on bill lines (pt)", smallest, "Long lot / D.N. lists shrink to this, then wrap onto a second row."), ...fonts.map((font) => font.wrapper)]),
      el("div", { class: "checks" }, [checkbox(indian, "Amounts in lakhs style (₹1,37,757.00)")]),
    ]),
    settingsCard("set-texts", "Texts printed on the bill", [
      ...texts.flatMap((g) => [el("h3", { text: g.title }), fieldsGrid(g.nodes, 3)]),
      el("h3", { text: "Terms (one per line, up to 4)" }), terms,
    ]),
    settingsCard("set-signature", "Signature", [signatureBlock(settings)], "Kept in the config file"),
    settingsCard("set-screens", "Appearance", [fieldsGrid([field("Theme (also in the right-side menu)", theme), field("Language (also in the right-side menu)", language)])]),
    settingsCard("set-features", "Features", [
      el("p", { class: "muted", text: "Choose Full app in Menu to see registers, Party-wise, Aawak, Dashboard and bill imports." }),
      el("div", { class: "feature-list" }, [showBills.node, showImport.node, showNewEntry.node, showPartywise.node, showSisterFirms.node, dashboardToggle.node, aawakToggle.node, showColors.node, showBillingStyles.node]),
    ], "Show or hide screens and sections in the UI"),
    dataFileBlock(dataSummary, settings),
    configFileBlock(settings),
  ];
  form.replaceChildren(...cards, el("div", { class: "save-bar" }, [save, el("div", { class: "form-message message", role: "status" })]));
  renderSettingsNav(cards);

  form.onsubmit = async (event) => {
    event.preventDefault();
    const read = (inputs, fields) => Object.fromEntries(fields.map(([key, , type]) => [key, type === "number" ? Number(inputs[key].value) : inputs[key].value]));
    const printedTexts = { ...settings.printedTexts, terms: terms.value.split("\n").map((t) => t.trimEnd()).filter((t) => t.length) };
    for (const g of texts) Object.assign(printedTexts, read(g.inputs, TEXT_GROUPS.find(([t]) => t === g.title)[1]));
    const emptyFont = fonts.find(({ node }) => !node.values.length);
    if (emptyFont) {
      formMessage(form, ["Choose at least one font for each fallback list."]);
      emptyFont.node.focus();
      return;
    }
    const fontFallbacks = Object.fromEntries(fonts.map(({ font, value }) => [font, value()]));
    const payload = {
      firm: { ...settings.firm, ...read(firm.inputs, FIRM_FIELDS) },
      billRules: { ...settings.billRules, ...read(rules.inputs, RULE_FIELDS) },
      printedTexts,
      print: { ...settings.print, paperSize: paper.value, indianDigitGrouping: indian.checked, smallestFontPt: Number(smallest.value), fontFallbacks },
      display: {
        ...settings.display,
        theme: theme.value,
        language: language.value,
        showExcelImport: showImport.input.checked,
        showNewEntry: showNewEntry.input.checked,
        showBillingStyles: showBillingStyles.input.checked,
        showPartywise: showPartywise.input.checked,
        showBills: showBills.input.checked,
        showSisterFirms: showSisterFirms.input.checked,
        showColors: showColors.input.checked,
        showDashboard: dashboardToggle.input.checked,
        showAawak: aawakToggle.input.checked,
      },
      fy: fyInput.value, nextSerial: Number(next.value),
    };
    save.disabled = true;
    try {
      const saved = await api("/api/settings", { method: "PUT", json: payload });
      mastersState.settings = saved;
      const scroll = $("settingsScroll").scrollTop;
      await refreshInfo();
      await renderFirmForm(saved.fy);
      $("settingsScroll").scrollTop = scroll;
      toast("Settings saved");
    } catch (error) {
      formMessage(form, errorsOf(error));
    } finally {
      save.disabled = false;
    }
  };
}

function renderSettingsNav(cards) {
  const nav = $("settingsNav");
  const scroller = $("settingsScroll");
  let pinned = null;
  let pinTimer = 0;
  const activate = (id) => links.forEach((l) => l.classList.toggle("active", l.getAttribute("href") === `#${id}`));
  const links = cards.map((card) => {
    const link = el("a", { href: `#${card.id}`, text: card.querySelector("h2").textContent });
    link.addEventListener("click", (event) => {
      event.preventDefault();
      pinned = card.id;
      clearTimeout(pinTimer);
      pinTimer = setTimeout(() => { pinned = null; }, 900);
      activate(card.id);
      card.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return link;
  });
  nav.replaceChildren(...links);
  // The highlighted link follows the card at the top; at the very bottom the last card wins.
  let frame = 0;
  scroller.onscroll = () => {
    if (pinned) {
      clearTimeout(pinTimer);
      pinTimer = setTimeout(() => { pinned = null; }, 160);
      return;
    }
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const top = scroller.getBoundingClientRect().top + 90;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      const current = atBottom ? cards[cards.length - 1] : [...cards].reverse().find((c) => c.getBoundingClientRect().top <= top) || cards[0];
      if (current) activate(current.id);
    });
  };
  activate(cards[0]?.id);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function summaryPeriod(summary) {
  if (!summary.firstMonth) return "";
  return summary.firstMonth === summary.lastMonth
    ? formatMonth(summary.firstMonth)
    : `${formatMonth(summary.firstMonth)} – ${formatMonth(summary.lastMonth)}`;
}

function summaryChips(summary, showAawak) {
  const bills = summary.savedBills + summary.cancelledBills;
  const deleted = summary.deletedEntries + summary.deletedArrivals;
  const chips = [
    el("span", {}, ["Inward entries: ", el("b", { text: num(summary.entries) })]),
    el("span", {}, ["Bills: ", el("b", { text: summary.cancelledBills ? `${num(summary.savedBills)} (${num(summary.cancelledBills)} cancelled)` : num(bills) })]),
  ];
  if (showAawak || summary.arrivals > 0) chips.push(el("span", {}, ["Aawak rows: ", el("b", { text: num(summary.arrivals) })]));
  if (deleted > 0) chips.push(el("span", {}, ["Deleted items: ", el("b", { text: num(deleted) })]));
  const period = summaryPeriod(summary);
  if (period) chips.push(el("span", {}, ["Period: ", el("b", { text: period })]));
  chips.push(el("span", {}, ["Size: ", el("b", { text: formatBytes(summary.fileSizeBytes) })]));
  return el("div", { class: "chips" }, chips);
}

async function downloadDataFile(button = null) {
  const label = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = "Preparing backup…";
  }
  try {
    const response = await fetch("/api/data/export", { headers: { "X-MPH-Request": "1" } });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.errors?.join(" ") || `Backup download failed (${response.status}).`);
    }
    const name = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(response.headers.get("Content-Disposition") || "")?.[1];
    const fileName = name ? decodeURIComponent(name) : "mph-data.db";
    const url = URL.createObjectURL(await response.blob());
    const link = el("a", { href: url, download: fileName });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return fileName;
  } finally {
    if (button) {
      button.textContent = label;
      button.disabled = false;
    }
  }
}

// Clears every in-memory screen cache so every tab immediately reflects the cleared or restored data file.
async function resetClientDataState() {
  state.entriesCache.clear();
  state.editing = null;
  state.entryMonth = "";
  returnTrips.length = 0;
  if (typeof sendPicks !== "undefined") sendPicks.clear();
  if (typeof billsState !== "undefined") {
    resetBillSelection();
    billsState.invoices = [];
    billsState.openInvoice = null;
    billsState.selectedInvoices.clear();
    billsState.importReport = null;
  }
  if (typeof clearBillCache === "function") clearBillCache();
  if (typeof aawakState !== "undefined") {
    aawakState.rows = [];
    aawakState.rowsKey = null;
    aawakState.recent = [];
    aawakState.editing = null;
    aawakState.totals = null;
    aawakState.check = null;
    aawakState.importReport = null;
  }
  if (typeof dashState !== "undefined") {
    dashState.model = null;
    dashState.etag = "";
    dashState.loadedAt = 0;
    dashState.view = null;
    dashState.error = "";
  }
  mastersState.data = null;
  await Promise.all([refreshInfo(), loadMasters()]);
  if (state.info.fullWorkspace && state.info.showNewEntry) await Promise.all([resetForm({ keepDate: false }), refreshRecent()]);
  else $("entryDate").value = "";
  await renderFirmForm();
}

function dataFileBlock(summary, settings) {
  const showAawak = settings.display.showAawak === true;
  const downloadBtn = el("button", {
    type: "button", class: "secondary", id: "data-download", text: "Download data file",
    onclick: async () => {
      try {
        const fileName = await downloadDataFile(downloadBtn);
        toast(`Backup downloaded: ${fileName}`);
      } catch (error) {
        toast(error.message, "err");
      }
    },
  });

  // Restore from a saved data file (preview first, then confirm and restore).
  const restoreInput = el("input", { type: "file", id: "data-restore-file", accept: ".db,.sqlite,.sqlite3" });
  const restorePreview = el("div", { id: "data-restore-preview", class: "data-preview-box hidden" });
  let previewSeq = 0;

  const resetRestorePicker = () => {
    restoreInput.value = "";
    restorePreview.replaceChildren();
    restorePreview.classList.add("hidden");
  };

  restoreInput.addEventListener("change", async () => {
    const file = restoreInput.files[0];
    if (!file) { resetRestorePicker(); return; }
    const ticket = ++previewSeq;
    restorePreview.classList.remove("hidden");
    restorePreview.replaceChildren(el("p", { class: "muted", text: "Checking the data file…" }));
    const body = new FormData();
    body.append("file", file);
    try {
      const preview = await api("/api/data/restore/preview", { method: "POST", body });
      if (ticket !== previewSeq) return;
      const runBtn = el("button", {
        type: "button", id: "data-restore-run", text: "Restore this data",
        onclick: async () => {
          if (preview.current.hasAnyData) {
            const ok = await showConfirm({
              title: "Restore data file",
              message: `Replace your current data with ${preview.fileName}?`,
              detail: "A safety backup of your current entries and bills will be saved automatically first. Your settings, firm details, parties, finishes and rates will stay safe.",
              confirmText: "Restore data",
              cancelText: "Cancel",
              tone: "danger",
            });
            if (!ok) return;
          }
          runBtn.disabled = true;
          cancelBtn.disabled = true;
          runBtn.textContent = "Restoring…";
          try {
            const commitBody = new FormData();
            commitBody.append("file", file);
            const result = await api("/api/data/restore", { method: "POST", body: commitBody });
            await resetClientDataState();
            toast(`Restored ${num(result.restored.entries)} entries and ${num(result.restored.savedBills)} bills from ${preview.fileName}`);
          } catch (error) {
            runBtn.disabled = false;
            cancelBtn.disabled = false;
            runBtn.textContent = "Restore this data";
            toast(error.message, "err");
          }
        },
      });
      const cancelBtn = el("button", { type: "button", class: "secondary", id: "data-restore-cancel", text: "Cancel", onclick: resetRestorePicker });
      const items = [
        el("p", {}, [el("b", { text: `Ready to restore: ${preview.fileName}` })]),
        summaryChips(preview.file, showAawak || preview.file.arrivals > 0),
        el("p", {
          class: "muted",
          text: preview.current.hasAnyData
            ? "Your current entries and bills will be backed up automatically before being replaced. Your settings, parties, finishes and rates will not be changed."
            : "Your register is currently empty. Restoring will load all entries and bills from this file without changing your settings or masters.",
        }),
      ];
      if (preview.notes.length) items.push(el("ul", { class: "warnings" }, preview.notes.map((n) => el("li", { text: n }))));
      items.push(el("div", { class: "actions" }, [runBtn, cancelBtn]));
      restorePreview.replaceChildren(...items);
    } catch (error) {
      if (ticket !== previewSeq) return;
      restorePreview.replaceChildren(
        el("p", { class: "message err", text: error.message }),
        el("div", { class: "actions" }, [el("button", { type: "button", class: "secondary", text: "Choose another file", onclick: resetRestorePicker })]),
      );
    }
  });

  const clearBtn = el("button", {
    type: "button", class: "danger", id: "data-clear-open", text: "Clear all data…",
    onclick: () => openClearDataDrawer(summary, showAawak),
  });
  clearBtn.disabled = !summary.hasAnyData;

  return settingsCard("set-data-file", "Data & backup", [
    el("p", { class: "muted", text: "All your inward entries and bills are stored in one data file. Your settings, firm details, parties, finishes and rates are stored separately in the config file." }),
    summary.hasAnyData
      ? summaryChips(summary, showAawak)
      : el("p", { class: "muted", id: "data-empty-note", text: "Your register is currently empty and ready for new entries." }),
    el("div", { class: "config-path", text: summary.path }),
    el("p", { class: "muted", text: `Automatic backups folder: ${summary.backupFolder}` }),

    el("div", { class: "data-section" }, [
      el("h3", { text: "Save a backup copy" }),
      el("p", { class: "muted", text: "Download a copy of all your entries and bills as one file. Keep it safe on your computer or a pendrive — you can load it back anytime." }),
      el("div", { class: "actions" }, [downloadBtn]),
    ]),

    el("div", { class: "data-section" }, [
      el("h3", { text: "Restore from a saved data file" }),
      el("p", { class: "muted", text: "Pick a previously saved data file (.db) to bring all its entries and bills back into the app. Your settings and masters will not be lost." }),
      el("div", { class: "actions" }, [restoreInput]),
      restorePreview,
    ]),

    el("div", { class: "data-section data-danger" }, [
      el("h3", { text: "Start fresh (Clear all data)" }),
      el("p", { class: "muted", text: "Delete all existing inward entries and bills to start with a clean slate. Your firm details, settings, parties, finishes, rates and next bill numbers stay safe." }),
      el("div", { class: "actions" }, [clearBtn, !summary.hasAnyData ? el("span", { class: "muted", text: "Nothing to clear right now." }) : ""]),
    ]),
  ], "Inward entries and bills");
}

function openClearDataDrawer(summary, showAawak) {
  const form = $("clearDataForm");
  const downloadFirst = el("input", { type: "checkbox", id: "clearDownloadFirst", "data-instant": "" });
  downloadFirst.checked = true;
  const confirmInput = el("input", { type: "text", id: "clearConfirmInput", placeholder: "Type CLEAR", autocomplete: "off", "data-instant": "" });
  const runBtn = el("button", { type: "button", class: "danger-solid", id: "clearConfirmRun", text: "Clear all data" });
  runBtn.disabled = true;
  const cancelBtn = el("button", { type: "button", class: "secondary", text: "Cancel", onclick: () => closeDrawer($("clearDataDrawer"), true) });

  confirmInput.addEventListener("input", () => {
    runBtn.disabled = confirmInput.value.trim().toUpperCase() !== "CLEAR";
  });

  runBtn.addEventListener("click", async () => {
    if (confirmInput.value.trim().toUpperCase() !== "CLEAR") return;
    runBtn.disabled = true;
    cancelBtn.disabled = true;
    const msg = form.querySelector(".form-message");
    const say = (text, kind) => {
      if (!msg) return;
      msg.textContent = text;
      msg.className = `form-message message ${kind || ""}`;
    };
    try {
      let downloaded = "";
      if (downloadFirst.checked) {
        say("Downloading your backup copy first…", "");
        downloaded = await downloadDataFile();
      }
      say("Clearing all data…", "");
      await api("/api/data/clear", { method: "POST" });
      await closeDrawer($("clearDataDrawer"), true);
      await resetClientDataState();
      toast(downloaded
        ? `All data cleared. Backup downloaded as ${downloaded}.`
        : "All data cleared. A safety backup was saved in your backups folder.");
    } catch (error) {
      say(error.message, "err");
      runBtn.disabled = confirmInput.value.trim().toUpperCase() !== "CLEAR";
      cancelBtn.disabled = false;
    }
  });

  drawerForm(form, {
    key: "clear-data",
    title: "Clear all data",
    subtitle: "Start with a clean slate while keeping your settings and masters",
    body: [
      section("What will be deleted", [
        summaryChips(summary, showAawak),
        el("p", { class: "muted", text: "Every inward entry, dispatch, bill, import history and deleted item will be removed from the app." }),
      ]),
      section("What stays safe", [
        el("ul", { class: "clear-keep-list" }, [
          el("li", { text: "All firm details, bill rules, printing settings, texts and signature" }),
          el("li", { text: "All parties, GSTINs, rates, discounts, sister firms and finishes" }),
          el("li", { text: "Your next bill numbers (you can change the starting number anytime in Settings → Bill numbers)" }),
        ]),
      ]),
      section("Save a backup first", [
        checkbox(downloadFirst, "Download a backup copy of my data file before clearing (recommended)"),
        el("p", { class: "muted", text: "An extra permanent safety copy is also saved automatically in your backups folder, so you can bring your data back anytime in the future." }),
      ]),
      section("Confirm", [
        field("Type CLEAR to confirm", confirmInput, "This prevents clearing your data by mistake."),
      ]),
    ],
    actions: [runBtn, cancelBtn],
  });
  openDrawer($("clearDataDrawer"), confirmInput);
}

function configFileBlock(settings) {
  const file = settings.configFile;
  const items = [...(file.problem ? [file.problem] : []), ...(file.notices || [])];
  const reload = el("button", { type: "button", class: "secondary", id: "config-reload", text: "Read the config file again", onclick: async () => {
    try {
      await api("/api/settings/reload", { method: "POST" });
      await Promise.all([loadFullMasters(), loadMasters(), refreshInfo()]);
      await renderFirmForm();
      toast("Config file read again");
    } catch (error) {
      formMessage($("firmForm"), errorsOf(error));
    }
  } });
  return settingsCard("config-file", "Config file", [
    el("p", { class: "muted", text: "Parties, finishes, styles, colours and every setting on this page are kept in this file, next to the data file. Changes made here are written to it at once; if it is edited outside the app, the app reads it again by itself." }),
    el("div", { class: "config-path", text: file.path }),
    el("p", { class: "muted", text: `Read: ${file.loadedAt || "—"} · Last saved by the app: ${file.savedAt || "—"}` }),
    items.length ? el("ul", { class: file.problem ? "warnings" : "" }, items.map((t) => el("li", { text: t }))) : "",
    el("div", {}, [reload]),
  ]);
}

// The signature printed above "Authorized Signatory" (kept in the config file).
function signatureBlock(settings) {
  const preview = el("img", { id: "sig-preview", alt: "No signature", class: "signature-preview" });
  const status = el("span", { class: "muted", id: "sig-status" });
  const show = (has) => {
    preview.style.display = has ? "" : "none";
    if (has) preview.src = `/api/settings/signature?t=${Date.now()}`;
    status.textContent = has ? "" : "No signature — bills print without one.";
  };
  const file = el("input", { type: "file", id: "sig-file", accept: "image/png,image/jpeg" });
  const upload = el("button", { type: "button", class: "secondary", id: "sig-upload", text: "Use this picture", onclick: async () => {
    if (!file.files[0]) { toast("Choose a PNG or JPG picture first.", "warn"); return; }
    const form = new FormData();
    form.append("file", file.files[0]);
    try {
      const saved = await api("/api/settings/signature", { method: "PUT", body: form });
      show(saved.hasSignature);
      toast("Signature saved");
    } catch (error) {
      toast(error.message, "err");
    }
  } });
  const remove = el("button", { type: "button", class: "secondary", id: "sig-remove", text: "Remove signature", onclick: async () => {
    if (!(await showConfirm({
      title: "Remove signature",
      message: "Print bills without a signature?",
      confirmText: "Remove signature",
      cancelText: "Cancel",
      tone: "danger",
    }))) return;
    const saved = await api("/api/settings/signature", { method: "DELETE" });
    show(saved.hasSignature);
  } });
  show(settings.hasSignature);
  return el("div", { class: "signature-block" }, [preview, el("div", { class: "actions" }, [file, upload, remove, status])]);
}

document.addEventListener("mph-theme", () => {
  if (!mastersState.data) return;
  renderPartyMasters();
  renderFinishMasters();
});

subviewHandlers["masters-parties"] = async () => { await loadFullMasters(); renderPartyMasters(); };
subviewHandlers["masters-styles"] = async () => { await loadFullMasters(); renderStyles(); };
subviewHandlers["masters-sisters"] = async () => { await loadFullMasters(); renderSisterGroups(); };
subviewHandlers["masters-finishes"] = async () => { await loadFullMasters(); renderFinishMasters(); renderGroupMasters(); };
subviewHandlers["masters-colors"] = async () => { await loadFullMasters(); renderColors(); };
