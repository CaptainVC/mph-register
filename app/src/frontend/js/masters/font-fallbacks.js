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
  const order = el("ol", { class: "font-order" });
  const renderOrder = () => {
    const values = node.values;
    order.replaceChildren(...values.map((value, index) => {
      const name = options[Number(value)][1];
      const move = (offset) => {
        const next = [...node.values];
        [next[index], next[index + offset]] = [next[index + offset], next[index]];
        node.value = next;
        renderOrder();
        const row = order.children[index + offset];
        (row.querySelector(offset < 0 ? ".font-up:not(:disabled)" : ".font-down:not(:disabled)") || row.querySelector("button:not(:disabled)"))?.focus();
      };
      return el("li", {}, [
        el("span", { text: name, "data-no-i18n": "text" }),
        el("button", { type: "button", class: "small font-up", "aria-label": `Move ${name} up`, ...(index === 0 ? { disabled: "" } : {}), onclick: () => move(-1) }, ["↑"]),
        el("button", { type: "button", class: "small font-down", "aria-label": `Move ${name} down`, ...(index === values.length - 1 ? { disabled: "" } : {}), onclick: () => move(1) }, ["↓"]),
      ]);
    }));
    window.translateUi(order);
  };
  node.addEventListener("change", renderOrder);
  renderOrder();
  const wrapper = field(`If ${font} is missing, use`, el("div", { class: "font-picker" }, [node, order]), "Fonts are tried from top to bottom.", "span-2");
  const value = () => node.values.length === selected.length && node.values.every((v, index) => v === String(index))
    ? list : node.values.map((v) => tokens[Number(v)]).join(", ");
  return { font, node, value, wrapper };
}
