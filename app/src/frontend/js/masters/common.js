"use strict";

// Everything on these screens is kept in the config file (mph-config.json) next to the data file.
// Tables fill the screen; every edit opens in a slide-in panel (see drawerForm in js/core/dialogs.js).
const mastersState = { data: null, settings: null, editingParty: null, editingSister: null };

// ---------- Colours (from the config file) ----------
function colorHex(name) {
  const value = String(name || "black").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  const found = (mastersState.data?.colors || []).find((c) => c.name === value);
  return found ? found.hex : null;
}

// Dark screens lighten very dark name colours so they stay readable; bills always print the real colour.
function readableOnDark(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (light >= 0.45) return hex;
  const share = 0.8 - light;
  return `#${[r, g, b].map((c) => Math.round(c + (255 - c) * share).toString(16).padStart(2, "0")).join("")}`;
}

function cssColor(name) {
  const hex = colorHex(name) || "#000000";
  return document.documentElement.dataset.theme === "dark" ? readableOnDark(hex) : hex;
}

// ---------- Billing style options ----------
const COLUMN_OPTIONS = [["blank", "Leave empty"], ["gatePass", "Gate pass numbers"], ["designNo", "Design no. (D.N.)"], ["lotNo", "Lot no. (LOT N.)"]];
const LINES_OPTIONS = [["onePerEntry", "One line per inward entry"], ["sameLot", "Same lot on one line"], ["sameGatePass", "Same gate pass on one line"]];
const ORDER_OPTIONS = [["inward", "Inward order (older first)"], ["reference", "Sort by first non-empty column: LOT, D.N., then G.P.N."], ["inwardDate", "By inward date"]];
const optionText = (options, value) => (options.find(([v]) => v === value) || [value, value])[1];
const STYLE_COLUMNS = { gatePass: "Gate pass", designNo: "Design", lotNo: "Lot" };

function styleColumns(s) {
  return [["gatePass", s.gpnColumn], ["designNo", s.dnColumn], ["lotNo", s.lotColumn]].flatMap(([key, value]) => {
    if (value === "blank") return [];
    return [key === value ? STYLE_COLUMNS[key] : `${STYLE_COLUMNS[value]} in ${STYLE_COLUMNS[key]}`];
  }).join(" + ");
}

function suggestedStyleName(s) {
  const columns = styleColumns(s);
  if (!columns) return "";
  const parts = [columns];
  if (s.lines === "sameLot" && columns === "Lot") parts[0] = "Lot totals";
  else if (s.lines === "sameLot") parts.push("By lot");
  if (s.lines === "sameGatePass") parts.push("By gate pass");
  if (s.showQuantityBreakdown) parts.push("THAN breakdown");
  if (s.order === "reference") parts.push("Sort: LOT → D.N. → G.P.N.");
  if (s.order === "inwardDate") parts.push("By date");
  if (!s.combineSmallEntries) parts.push("Separate");
  return parts.join(" · ");
}

// Imported style names double as keys. Only shorten the old generated wording for display.
function styleLabel(s) {
  return mastersState.styleLabels.get(s.name) ?? s.name;
}

function styleLabels(styles) {
  const labels = new Map();
  const taken = new Set(styles.map((s) => s.name.toLowerCase()));
  for (const s of styles) {
    const [columns, ...rules] = s.name.split(", ");
    const generated = columns.replace(/ \(15\+28\)$/, "").split(" + ").every((column) =>
      /^(G\.P\.N\.|D\.N\.|LOT)( in (G\.P\.N\.|D\.N\.|LOT) column)?$/.test(column))
      && rules.every((rule) => /^(same (lot|gate pass) on one line( \(15\+28\))?|sorted by number|by inward date|small entries apart)$/.test(rule));
    if (!generated) continue;
    const short = suggestedStyleName(s);
    const key = short.toLowerCase();
    if (key !== s.name.toLowerCase() && taken.has(key)) continue;
    labels.set(s.name, short);
    taken.add(key);
  }
  return labels;
}

function styleRules(s) {
  return el("div", { class: "style-rules" }, [
    el("span", { text: optionText(LINES_OPTIONS, s.lines) }),
    el("span", { text: optionText(ORDER_OPTIONS, s.order) }),
    el("span", { text: s.combineSmallEntries ? "Combine small entries" : "Keep small entries separate" }),
    ...(s.showQuantityBreakdown ? [el("span", { text: "Show THAN breakdown" })] : []),
  ]);
}

async function loadFullMasters() {
  mastersState.data = await api("/api/masters/full");
  mastersState.styleLabels = styleLabels(mastersState.data.styles);
  return mastersState.data;
}

async function showMasters() {
  const active = document.querySelector("#view-masters .subview.active");
  await subviewHandlers[active.id]();
}

function activeField(input, label = "Active") {
  const control = checkbox(input, label);
  control.classList.add("active-field");
  return control;
}

function input(id, value, props = {}) {
  const node = el("input", { type: "text", id, ...props });
  node.value = value ?? "";
  return node;
}

function colorSelect(value, id) {
  const names = (mastersState.data.colors || []).map((c) => [c.name, c.name]);
  const current = String(value || "black").toLowerCase();
  if (!names.some(([n]) => n === current)) names.unshift([current, `${current} (not in the colour list)`]);
  const select = dropdownOf(names, current);
  if (id) select.id = id;
  const swatch = el("span", { class: "color-swatch" });
  const paint = () => { swatch.style.background = colorHex(select.value) || "#000000"; };
  select.addEventListener("input", paint);
  paint();
  return { select, node: el("span", { class: "color-pick" }, [select, swatch]) };
}

function formMessage(form, errors, ok) {
  const box = form.querySelector(".form-message");
  if (!box) return;
  box.replaceChildren();
  box.className = `form-message message ${errors && errors.length ? "err" : ok ? "ok" : ""}`;
  if (errors && errors.length) box.append(el("ul", {}, errors.map((e) => el("li", { text: e }))));
  else if (ok) box.textContent = ok;
}

function errorsOf(error) {
  return error.errors || [error.message];
}

function markRow(tableId, attribute, value) {
  document.querySelectorAll(`#${tableId} tbody tr`).forEach((tr) => tr.classList.toggle("selected", value !== null && tr.getAttribute(attribute) === value));
}
