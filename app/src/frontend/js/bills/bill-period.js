"use strict";

// Bills → Make bills: state, the bill period and the list of parties with entries to bill.

const billsState = { party: null, candidates: null, drafts: [], numbers: [], toBill: [], invoices: [], openInvoice: null, selectedInvoices: new Set(), revealInvoiceNo: null, importReport: null };
// Typing a date fires "change" per digit; only the newest answer may draw the lists.
const billRequests = { toBill: 0, candidates: 0, build: 0, invoices: 0, years: 0 };
const billPeriodInput = financialYearMonthInput($("billFinancialYear"), $("billMonth"), () => {
  applyMonthDates();
  return reloadBillPeriod();
});

// Party entries and bill counts are fetched ahead (and kept until the tab is opened again or a bill is saved) so that
// flipping through parties draws instantly from memory.
const billCache = { generation: 0, prefetch: 0, candidates: new Map(), ready: new Map(), counts: new Map(), countRequests: new Map() };

const rupees = (n) => money(n);
const dotDate = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}` : "");
const DISPATCH_TEXT = { none: "Not sent", partial: "Part sent", full: "Sent" };

function monthBounds(month) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

// A month's bills are made from the entries of the 26th of the month before up to the 25th of the month, as in the Excel bill books.
// The bill itself still prints the whole calendar month.
function entryWindow(month) {
  const [y, m] = month.split("-").map(Number);
  const before = new Date(y, m - 2, 1);
  return { from: `${before.getFullYear()}-${String(before.getMonth() + 1).padStart(2, "0")}-26`, to: `${month}-25` };
}

// Confirmations pop up as toasts; warnings and problems stay in the layout beside what needs attention.
function setBillMessage(text, kind) {
  const popup = text && kind === "ok";
  $("billMessage").textContent = popup ? "" : text;
  $("billMessage").className = `message ${popup ? "" : kind || ""}`;
  if (popup) toast(text);
}

// What the cached party lists were read from: any change made since (entries, masters, rates, styles, settings) and any
// list of entries read again change it.
const billDataStamp = () => [state.entriesCache.generation, state.entriesRevision, state.writes];

function clearBillCache() {
  billCache.stamp = billDataStamp();
  billCache.generation++;
  billCache.prefetch++;
  billCache.candidates.clear();
  billCache.ready.clear();
  billCache.counts.clear();
  billCache.countRequests.clear();
}

// Coming back to the tab keeps the party lists read before, unless something they were read from changed since.
async function showBills() {
  if ($("bills-saved").classList.contains("active") && !state.info.fullWorkspace) {
    billCache.prefetch++;
    return refreshInvoices();
  }
  const stamp = billDataStamp();
  const changed = !billCache.stamp || stamp.some((part, i) => part !== billCache.stamp[i]);
  if (changed) clearBillCache();
  if (!$("billMonth").value) {
    $("billMonth").value = todayIso().slice(0, 7);
    applyMonthDates();
  }
  await Promise.all([
    refreshBillYears(),
    refreshToBill(),
    ...(changed && billsState.party ? [loadCandidates(billsState.party, { preserveSelection: true })] : []),
  ]);
  // Bills can be imported on the Import Excel tab, so an open Saved bills list is read again.
  if ($("bills-saved").classList.contains("active")) await refreshInvoices();
}

async function refreshBillYears() {
  const ticket = ++billRequests.years;
  const [months, billMonths] = await Promise.all([api("/api/months"), api("/api/invoices/months")]);
  if (ticket !== billRequests.years) return;
  billPeriodInput.fill([...months, ...billMonths.map((m) => ({ month: m.month }))]);
}

function applyMonthDates() {
  if (!$("billMonth").value) return;
  const month = $("billMonth").value;
  const span = entryWindow(month);
  $("billDate").value = monthBounds(month).to;
  $("periodFrom").value = span.from;
  $("periodTo").value = span.to;
  billPeriodInput.sync();
}

// Bills list only the entries whose inward date is inside the bill period.
function periodQuery() {
  return `from=${encodeURIComponent($("periodFrom").value)}&to=${encodeURIComponent($("periodTo").value)}`;
}

function periodText() {
  return `${formatDate($("periodFrom").value)} to ${formatDate($("periodTo").value)}`;
}

async function reloadBillPeriod() {
  if (billsState.party) await loadCandidates(billsState.party, { force: true });
  else {
    clearBillCache();
    await refreshToBill();
  }
}

$("billMonth").addEventListener("change", () => {
  applyMonthDates();
  return reloadBillPeriod();
});
$("periodFrom").addEventListener("change", reloadBillPeriod);
$("periodTo").addEventListener("change", reloadBillPeriod);
$("billDate").addEventListener("change", () => {
  const hadDrafts = billsState.drafts.length > 0;
  clearDrafts();
  if (billsState.candidates) updateCandidateCount(false);
  if (hadDrafts) setBillMessage("Bill date changed. Make the bills again before saving.", "warn");
});

async function refreshToBill() {
  const ticket = ++billRequests.toBill;
  let parties;
  try {
    parties = await api(`/api/billing/parties?${periodQuery()}`);
  } catch (error) {
    if (ticket !== billRequests.toBill) return;
    billsState.toBill = [];
    emptyBillHead.querySelector("h2").textContent = "Could not load parties";
    emptyBillHead.querySelector(".bill-guide").textContent = error.message;
    emptyBillHead.querySelector(".queue-totals").classList.add("hidden");
    $("toBillCount").textContent = "";
    $("toBillList").replaceChildren(el("li", { class: "muted", text: error.message }));
    return;
  }
  if (ticket !== billRequests.toBill) return;
  billsState.toBill = parties;
  billsState.toBillPeriod = periodQuery();
  updateBillOverview();
  renderToBillList();
  if ($("bills-make").classList.contains("active") && document.body.dataset.screen === "bills") prefetchCandidates(parties);
}

function candidatesKey(party) {
  return `${party}|${periodQuery()}`;
}

function fetchCandidates(party) {
  const key = candidatesKey(party);
  if (!billCache.candidates.has(key)) {
    const generation = billCache.generation;
    const request = api(`/api/billing/candidates?party=${encodeURIComponent(party)}&${periodQuery()}`).then((data) => {
      if (generation === billCache.generation) {
        billCache.ready.set(key, data);
        // The answer already counts the bills of the pre-ticked entries.
        const ids = data.entries.filter((e) => e.selected).map((e) => e.entryId);
        if (ids.length && typeof data.count === "number") billCache.counts.set(billCountKey(data.billParty, ids), data.count);
      }
      return data;
    }, (error) => {
      if (billCache.candidates.get(key) === request) billCache.candidates.delete(key);
      throw error;
    });
    billCache.candidates.set(key, request);
  }
  return billCache.candidates.get(key);
}

const billCountKey = (party, ids) => `${party}|${ids.join(",")}`;

function requestBillCount(party, ids) {
  const key = billCountKey(party, ids);
  if (billCache.counts.has(key)) return Promise.resolve(billCache.counts.get(key));
  if (!billCache.countRequests.has(key)) {
    const generation = billCache.generation;
    const request = api("/api/billing/count", { method: "POST", json: { party, entryIds: ids } }).then((count) => {
      if (generation === billCache.generation) billCache.counts.set(key, count);
      return count;
    }).finally(() => {
      if (billCache.countRequests.get(key) === request) billCache.countRequests.delete(key);
    });
    billCache.countRequests.set(key, request);
  }
  return billCache.countRequests.get(key);
}

// One party at a time while the app is idle, so a party picked by hand never waits behind a burst of reads.
async function prefetchCandidates(parties) {
  const ticket = ++billCache.prefetch;
  const queue = parties.map((p) => p.party);
  const idle = () => new Promise((resolve) => (window.requestIdleCallback || ((run) => setTimeout(run, 50)))(resolve, { timeout: 1000 }));
  while (queue.length && ticket === billCache.prefetch) {
    await idle();
    if (ticket !== billCache.prefetch) return;
    try {
      const candidates = await fetchCandidates(queue.shift());
      const ids = candidates.entries.filter((e) => e.selected).map((e) => e.entryId);
      if (ids.length && ticket === billCache.prefetch) await requestBillCount(candidates.billParty, ids);
    } catch {
      // The party is loaded again, with its error shown, when it is chosen.
    }
  }
}

function updateBillOverview() {
  const parties = billsState.toBill;
  const hasWork = parties.length > 0;
  importForBilling.classList.toggle("secondary", hasWork);
  emptyBillHead.querySelector("h2").textContent = hasWork ? "Choose a party to get started" : "No unbilled entries in this period";
  emptyBillHead.querySelector(".bill-guide").textContent = hasWork
    ? "Sent entries are already ticked. Review the bill before saving."
    : "Check the bill month above, or import the latest inward workbook.";
  emptyBillHead.querySelector(".queue-totals").classList.toggle("hidden", !hasWork);
  emptyBillHead.querySelector("#queueParties").textContent = num(parties.length);
  emptyBillHead.querySelector("#queueEntries").textContent = num(parties.reduce((n, p) => n + p.entries, 0));
  emptyBillHead.querySelector("#queueThan").textContent = num(parties.reduce((n, p) => n + p.nettThan, 0));
}

function renderToBillList() {
  const query = normalize($("billParty").value);
  const tokens = query.split(" ").filter(Boolean);
  const parties = billsState.toBill.filter((p) => {
    const name = normalize(p.party);
    return tokens.every((word) => name.includes(word));
  });
  $("toBillCount").textContent = query ? `${num(parties.length)} / ${num(billsState.toBill.length)}` : num(parties.length);
  $("toBillList").replaceChildren(...parties.map((p) => {
    const current = billsState.party === p.party;
    const pick = el("button", { type: "button", class: "party-choice", "aria-current": String(current) }, [
      el("span", { class: "pick-name", text: p.party, "data-no-i18n": "all" }),
      el("span", { class: "pick-amount", text: `${num(p.nettThan)} THAN` }),
      el("span", { class: "pick-count" }, [
        `${num(p.entries)} ${p.entries === 1 ? "entry" : "entries"}`,
        ...(p.notDispatched ? [el("span", { class: "pick-unsent", text: `${num(p.notDispatched)} not sent` })] : []),
      ]),
    ]);
    pick.addEventListener("click", () => {
      loadCandidates(p.party);
      $("toBillList").querySelector('[aria-current="true"]')?.focus({ preventScroll: true });
    });
    return el("li", { class: current ? "current" : "" }, [pick]);
  }));
  if (query) {
    const queued = new Set(parties.map((p) => p.party));
    const others = masterSuggestions(() => state.masters.parties, query).filter(({ value }) => !queued.has(value));
    if (others.length) {
      $("toBillList").append(el("li", { class: "pick-other", text: "Other parties in Masters" }));
      for (const { value } of others) $("toBillList").append(el("li", {}, [
        el("button", { type: "button", class: "party-choice", text: value, "data-no-i18n": "all", onclick: () => loadCandidates(value) }),
      ]));
    }
  }
  if (!$("toBillList").children.length) $("toBillList").append(el("li", { class: "pick-empty", text: query ? "No party matches. Clear the search to see all parties." : `Nothing left to bill with an inward date from ${periodText()}.` }));
}

$("billParty").addEventListener("input", renderToBillList);
$("billParty").addEventListener("keydown", (event) => {
  const first = $("toBillList").querySelector("button");
  if (event.key === "ArrowDown" && first) {
    event.preventDefault();
    first.focus();
  } else if (event.key === "Enter" && first) {
    event.preventDefault();
    const query = normalize($("billParty").value);
    const exact = state.masters.parties.find((party) => normalizedName(party) === query);
    if (exact) loadCandidates(exact.name);
    else first.click();
  }
});
$("toBillList").addEventListener("keydown", (event) => {
  if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const buttons = [...$("toBillList").querySelectorAll("button")];
  const index = buttons.indexOf(event.target) + (event.key === "ArrowUp" ? -1 : 1);
  if (index < 0) $("billParty").focus();
  else buttons[index]?.focus();
});
