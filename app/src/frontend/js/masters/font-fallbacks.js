"use strict";

const BUILT_IN_FONTS = [
  "Calibri", "Carlito", "\"Segoe UI\"", "Arial", "sans-serif", "\"Arial Narrow\"",
  "\"Liberation Sans Narrow\"", "\"Helvetica Neue Condensed\"", "Algerian", "Castellar", "\"Times New Roman\"", "serif",
];

function fontTokens(list) {
  return (list.match(/(?:\/\*[\s\S]*?\*\/|\\.|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,])+/g) || []).map((s) => s.trim()).filter(Boolean);
}

function fontLabel(token) {
  return token.replace(/^(['"])(.*)\1$/, "$2");
}

function fontFallbackField(font, list) {
  const selected = fontTokens(list);
  const tokens = [...selected];
  for (const token of BUILT_IN_FONTS) {
    if (!tokens.some((existing) => fontLabel(existing).toLowerCase() === fontLabel(token).toLowerCase())) tokens.push(token);
  }
  const options = tokens.map((token, index) => [String(index), fontLabel(token)]);
  const node = dropdownOf(options, selected.map((_, index) => String(index)), {
    id: `print-font-${font.replace(/\s+/g, "-").toLowerCase()}`, "data-font": font, class: "font-list",
  }, { multiple: true, selectionOrder: true, emptyLabel: "Choose fonts", summary: (values) => values.map((value) => options[Number(value)][1]).join(", ") });
  const order = el("ol", { class: "font-order", id: `${node.id}-order` });
  node.setAttribute("aria-describedby", order.id);
  const renderOrder = () => {
    const values = node.values;
    order.replaceChildren(...values.map((value) => {
      const name = options[Number(value)][1];
      const remove = () => {
        node.value = node.values.filter((item) => item !== value);
        node.dispatchEvent(new Event("input", { bubbles: true }));
        node.dispatchEvent(new Event("change", { bubbles: true }));
        node.focus();
      };
      return el("li", {}, [
        el("span", { text: name, "data-no-i18n": "text" }),
        el("button", { type: "button", class: "font-remove", "aria-label": `Remove font ${name}`, onclick: remove }, ["×"]),
      ]);
    }));
    window.translateUi(order);
  };
  node.addEventListener("change", renderOrder);
  renderOrder();
  const picker = el("div", { class: "font-picker", onclick: (event) => {
    if (event.target.closest("button, [role=option]")) return;
    node.focus();
    node.click();
  } }, [node, order]);
  const wrapper = field(`If ${font} is missing, use`, picker,
    "Fonts are tried in selection order, first to last. Remove and select a font again to move it to the end.", "span-2");
  const value = () => node.values.length === selected.length && node.values.every((v, index) => v === String(index))
    ? list : node.values.map((v) => tokens[Number(v)]).join(", ");
  return { font, node, value, wrapper };
}
