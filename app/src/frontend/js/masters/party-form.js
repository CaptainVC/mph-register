"use strict";

// Masters → Parties: the party edit panel and its rates.

function openPartyForm(party) {
  const data = mastersState.data;
  const firstStyle = data.styles[0]?.name || "";
  const p = party || { name: "", active: true, address: "", state: "", gstin: "", discount: null, color: "black", sisterGroup: "", billingStyle: firstStyle, billBeforeDispatch: false, noBillNeeded: false, billAs: {}, rates: {}, entries: 0 };
  mastersState.editingParty = party ? party.name : null;
  markRow("partyMasterTable", "data-party", mastersState.editingParty);
  const form = $("partyForm");
  const name = input("pf-name", p.name, { maxlength: "100" });
  const active = el("input", { type: "checkbox", id: "pf-active" });
  active.checked = p.active;
  const color = colorSelect(p.color, "pf-color");
  const address = input("pf-address", p.address);
  const stateInput = input("pf-state", p.state);
  const gstin = input("pf-gstin", p.gstin, { maxlength: "20" });
  const gstinHint = el("span", { class: "hint", id: "pf-gstin-hint" });
  const checkGstin = () => {
    gstin.value = gstin.value.toUpperCase().replace(/\s+/g, "");
    const valid = gstinValid(gstin.value);
    gstinHint.textContent = gstin.value === "" ? "15 characters, e.g. 08ABCDE1234F1Z5" : valid ? "✓ looks valid" : "✗ not a valid GSTIN";
    gstinHint.className = `hint ${gstin.value === "" ? "" : valid ? "good" : "bad"}`;
  };
  gstin.addEventListener("input", checkGstin);
  checkGstin();
  const discount = input("pf-discount", p.discount ?? "", { type: "number", min: "0", max: "100", step: "0.01" });
  const sisterGroup = input("pf-sister-group", p.sisterGroup || "", { maxlength: "100", placeholder: "e.g. HARRISON — leave empty if none" });
  const sisterNames = [...new Set(data.parties.map((x) => x.sisterGroup).filter(Boolean))].sort();
  attachSuggestions(sisterGroup, (text) => textSuggestions(sisterNames, text), { requireNavigation: true });
  const sisters = data.parties.filter((x) => x.name !== p.name && x.sisterGroup && x.sisterGroup === p.sisterGroup).map((x) => x.name);

  const styleNames = data.styles.map((s) => [s.name, styleLabel(s)]);
  if (p.billingStyle && !styleNames.some(([n]) => n === p.billingStyle)) styleNames.unshift([p.billingStyle, `${p.billingStyle} (not found)`]);
  const style = dropdownOf(styleNames, p.billingStyle || firstStyle);
  style.id = "pf-style";
  const styleText = el("div", { class: "style-box", id: "pf-style-text" });
  const showStyle = () => {
    const chosen = data.styles.find((s) => s.name === style.value);
    styleText.replaceChildren();
    if (!chosen) return;
    styleText.append(el("strong", { text: styleColumns(chosen) }), styleRules(chosen));
    if (chosen.description && !chosen.description.startsWith("G.P.N. column:")) {
      styleText.append(el("p", { text: chosen.description, "data-no-i18n": "all" }));
    }
  };
  style.addEventListener("input", showStyle);
  showStyle();
  const beforeDispatch = el("input", { type: "checkbox", id: "pf-before-dispatch" });
  beforeDispatch.checked = !!p.billBeforeDispatch;
  const noBill = el("input", { type: "checkbox", id: "pf-no-bill" });
  noBill.checked = !!p.noBillNeeded;
  const showNoBill = () => { beforeDispatch.disabled = noBill.checked; };
  noBill.addEventListener("input", showNoBill);
  showNoBill();

  const finishNames = data.finishes.map((f) => [f.name, f.name]);
  const mapRows = el("tbody");
  const addMapRow = (from = "", to = "") => {
    const a = dropdownOf([["", "— inward finish —"], ...finishNames], from, { "aria-label": "Inward finish" });
    const b = dropdownOf([["", "— bill as —"], ...finishNames], to, { "aria-label": "Bill as" });
    const tr = el("tr", {}, [el("td", {}, [a]), el("td", { class: "muted", text: "→" }), el("td", {}, [b]),
      el("td", {}, [el("button", { type: "button", class: "link", text: "Remove", onclick: () => { tr.remove(); form.dataset.dirty = "1"; } })])]);
    mapRows.append(tr);
  };
  Object.entries(p.billAs || {}).forEach(([a, b]) => addMapRow(a, b));

  const save = el("button", { type: "submit", id: "pf-save", text: party ? "Save changes" : "Add party" });
  const close = el("button", { type: "button", class: "ghost", text: "Close", onclick: () => closeDrawer($("partyDrawer")) });
  const rates = ratesSection(p, form);

  drawerForm(form, {
    key: `party:${p.name}`,
    title: party ? p.name : "Add a party",
    subtitle: party ? `${num(p.entries)} inward entries` : "Details, billing style and rates",
    body: [
      section("Party", [
        fieldsGrid([
          field("Party name", name), activeField(active, "Active (shows in lists)"),
          field("Address", address, "", "span-2"),
          field("State", stateInput), field("GSTIN", el("div", { class: "field" }, [gstin, gstinHint])),
        ]),
      ]),
      section("Bills", [
        el("div", { class: "checks" }, [
          checkbox(noBill, "No bill needed (this party is never billed)"),
          checkbox(beforeDispatch, "Bill before dispatch (tick entries not sent yet)"),
        ]),
        fieldsGrid([
          field("Discount %", discount, "Taken off the gross of every bill"),
          field("Name colour", color.node),
          field("Billing style", style, "", "span-2"),
        ]),
        styleText,
        field("Sister-firm group", sisterGroup, sisters.length ? `Same group: ${sisters.join(", ")}` : "Choose any member of this group as the bill recipient. Excel bill imports also use this group to link entries."),
      ]),
      rates.node,
      section("Bill a finish under another finish name", [
        el("p", { class: "muted", text: "Example: SGZ billed as SGJ. Leave empty when the bill uses the inward finish." }),
        el("table", { class: "map-table" }, [mapRows]),
        el("div", {}, [el("button", { type: "button", class: "secondary small", text: "+ Add bill-as finish", onclick: () => { addMapRow(); form.dataset.dirty = "1"; } })]),
      ]),
    ],
    actions: [save, close],
  });
  const shortcuts = el("div", { class: "party-shortcuts" }, [...form.querySelectorAll(".drawer-body > .section")].map((target) => {
    const heading = target.querySelector("h3");
    heading.tabIndex = -1;
    const text = target === rates.node ? "Rates" : target.contains(mapRows) ? "Bill as" : heading.textContent;
    return el("button", { type: "button", class: "secondary small", text, onclick: () => {
      target.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
    } });
  }));
  form.querySelector(".drawer-head").after(shortcuts);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const billAs = {};
    for (const tr of mapRows.children) {
      const [a, b] = tr.querySelectorAll("[data-dropdown]");
      if (a.value && b.value) billAs[a.value] = b.value;
    }
    const rateValues = rates.read();
    if (rateValues.error) {
      formMessage(form, [rateValues.error]);
      return;
    }
    const payload = {
      originalName: mastersState.editingParty, name: name.value, active: active.checked, address: address.value, state: stateInput.value,
      gstin: gstin.value, discount: discount.value === "" ? null : Number(discount.value), color: color.select.value,
      sisterGroup: sisterGroup.value, billingStyle: style.value, billBeforeDispatch: beforeDispatch.checked, noBillNeeded: noBill.checked, billAs, rates: rateValues.rates,
    };
    if (party && party.name !== payload.name.trim().replace(/\s+/g, " ") && party.entries > 0
        && !(await showConfirm({
          title: "Rename party",
          message: `Rename "${party.name}" to "${payload.name.trim()}"?`,
          detail: `Its ${num(party.entries)} inward entries move to the new name. Saved bills keep the name they were printed with.`,
          confirmText: "Rename",
          cancelText: "Cancel",
        }))) return;
    save.disabled = true;
    try {
      const saved = await api("/api/masters/party", { method: "POST", json: payload });
      if (party && billsState.party === party.name) billsState.party = saved.name;
      await Promise.all([loadFullMasters(), loadMasters()]);
      renderPartyMasters();
      openPartyForm(mastersState.data.parties.find((x) => x.name === saved.name));
      toast(`Saved ${saved.name}`);
    } catch (error) {
      formMessage(form, errorsOf(error));
    } finally {
      save.disabled = false;
    }
  };
  openDrawer($("partyDrawer"), name);
}

// Rate edits stay in the form until the party and all its rates are saved together.
function ratesSection(party, form) {
  const body = el("tbody");
  const addRow = (finish = "", rate = "") => {
    const choices = mastersState.data.finishes.filter((f) => f.active || f.name === finish).map((f) => [f.name, f.name]);
    const finishSelect = dropdownOf([["", "— choose finish —"], ...choices], finish, { class: "rate-finish", "aria-label": "Finish" });
    const rateInput = el("input", { type: "number", min: "0.01", step: "0.01", class: "rate-value", placeholder: "₹ per THAN", "aria-label": "Rate" });
    rateInput.value = rate;
    const group = el("td", { class: "muted" });
    const showGroup = () => { group.textContent = mastersState.data.finishes.find((f) => f.name === finishSelect.value)?.group || ""; };
    finishSelect.addEventListener("input", showGroup);
    showGroup();
    const row = el("tr", {}, [
      el("td", {}, [finishSelect]), group, el("td", { class: "num" }, [rateInput]),
      el("td", { class: "cell-actions" }, [el("button", { type: "button", class: "link rate-delete", text: "Remove", onclick: () => {
        row.remove(); form.dataset.dirty = "1";
      } })]),
    ]);
    body.append(row);
    return finishSelect;
  };
  for (const [finish, rate] of Object.entries(party.rates || {}).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))) addRow(finish, rate);
  const table = el("table", { class: "mini", id: "rateTable" }, [
    el("colgroup", {}, [el("col", { style: "width: 34%" }), el("col", { style: "width: 22%" }), el("col", { style: "width: 22%" }), el("col")]),
    el("thead", {}, [el("tr", {}, [el("th", { text: "FINISH" }), el("th", { text: "GROUP" }), el("th", { class: "num", text: "RATE (₹ PER THAN)" }), el("th", { text: "" })])]), body,
  ]);
  const node = el("section", { class: "section", id: "pf-rates" }, [
    el("div", { class: "section-head" }, [el("h3", { text: "Rates (₹ per THAN)" }), el("span", { class: "muted", text: "Rates are saved together with the party." })]),
    table,
    el("button", { type: "button", class: "secondary small", id: "addRate", text: "+ Add rate", onclick: () => {
      form.dataset.dirty = "1"; addRow().focus();
    } }),
  ]);
  return {
    node,
    read: () => {
      const rates = {};
      const seen = new Set();
      for (const row of body.children) {
        const finish = row.querySelector(".rate-finish").value;
        const value = row.querySelector(".rate-value").value;
        if (!finish || value === "") return { error: "Choose a finish and enter a rate for every row." };
        if (seen.has(finish.toLowerCase())) return { error: "Choose each finish only once." };
        seen.add(finish.toLowerCase());
        rates[finish] = Number(value);
      }
      return { rates };
    },
  };
}

function gstinValid(g) {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = chars.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return chars[(36 - (sum % 36)) % 36] === g[14];
}
