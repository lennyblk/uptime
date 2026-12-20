import { fmtEur, fmtKw, t } from "../i18n";
import { SERVERS, type ServerKind } from "../data/equipment";
import { kwOf, priceOf } from "../sim/parts";
import type { GameState } from "../sim/state";
import type { Action, ActionSet } from "./actions";
import { CATALOG, CATEGORIES, itemKeys, type CatalogItem } from "./catalog";
import { el } from "./dom";
import { ICONS } from "./icons";
import type { Tool } from "./tool";
import { shortCard, showTip } from "./tooltip";

function sameTool(a: Tool, b: Tool): boolean {
  return a.kind === b.kind && (a.kind !== "build" || (b.kind === "build" && a.item === b.item));
}

export function mountToolbar(
  root: HTMLElement,
  getState: () => GameState,
  onTool: (tool: Tool) => void,
  onGrid: () => void,
  onAction: (id: Action["id"]) => void,
  onShop: (kind: ServerKind) => void,
): { update(tool: Tool, actions: ActionSet | null): void } {
  const toolButtons: { tool: Tool; b: HTMLButtonElement }[] = [];
  const itemButtons: { item: CatalogItem; b: HTMLButtonElement }[] = [];
  const serverFacts: { kind: ServerKind; el: HTMLElement }[] = [];

  const tools = el("div", "group tools");
  for (const [tool, icon, key] of [
    [{ kind: "select" }, "select", "tool.select"],
    [{ kind: "move" }, "move", "tool.move"],
    [{ kind: "cable" }, "cable", "tool.cable"],
    [{ kind: "demolish" }, "demolish", "tool.demolish"],
  ] as const) {
    const b = el("button", "tool");
    b.type = "button";
    b.innerHTML = ICONS[icon];
    b.title = t(key);
    b.setAttribute("aria-label", t(key));
    b.addEventListener("click", () => onTool(tool));
    tools.append(b);
    toolButtons.push({ tool, b });
  }
  root.append(tools);
  // everything after the tools slides sideways when it does not fit
  const rail = el("div", "rail");
  root.append(rail);
  rail.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || rail.scrollWidth <= rail.clientWidth) return;
    rail.scrollLeft += e.deltaY;
    e.preventDefault();
  }, { passive: false });
  const context = el("div", "group context");
  context.hidden = true;
  rail.append(context);
  let shown = "";

  for (const cat of CATEGORIES) {
    const group = el("div", "group");
    group.append(el("div", "dim title", t(`cat.${cat}`)));
    const list = el("div", "items");
    for (const item of CATALOG.filter((i) => i.category === cat)) {
      const b = el("button", "item");
      b.type = "button";
      b.dataset.item = item.id;
      const icon = el("span", `icon ${item.id}`);
      icon.innerHTML = ICONS[item.icon];
      const text = el("span", "text");
      const facts = [fmtEur(item.price)];
      if (item.kw > 0) facts.push((item.id === "grid" ? "+" : "") + fmtKw(item.kw));
      if (item.u !== null) facts.push(`${item.u}U`);
      const factsEl = el("span", "dim facts", facts.join(" · "));
      text.append(el("span", "name", t(itemKeys(item.id).name)), factsEl);
      if (item.category === "servers") serverFacts.push({ kind: item.id as ServerKind, el: factsEl });
      b.append(icon, text);
      b.addEventListener("click", () => {
        if (item.id === "grid") onGrid();
        else onTool({ kind: "build", item: item.id });
      });
      if (item.category === "servers") b.addEventListener("contextmenu", (e) => { e.preventDefault(); showTip(null, 0, 0); onShop(item.id as ServerKind); });
      b.addEventListener("mousemove", (e) => {
        let shown = item;
        if (item.category === "servers") {
          const k = item.id as ServerKind;
          const parts = getState().shop[k];
          shown = { ...item, price: priceOf(k, parts), kw: kwOf(k, parts), heatKw: kwOf(k, parts) };
        }
        showTip(shortCard(shown), e.clientX, e.clientY);
      });
      b.addEventListener("mouseleave", () => showTip(null, 0, 0));
      list.append(b);
      itemButtons.push({ item, b });
    }
    group.append(list);
    rail.append(group);
  }

  return {
    update(tool: Tool, actions: ActionSet | null) {
      // rebuilt only when the buttons themselves change: a label that moves
      // every minute (an estimate) is updated in place, so a click never lands
      // on a button replaced between press and release
      const key = actions ? JSON.stringify([actions.title, actions.list.map((a) => a.id)]) : "";
      if (key !== shown) {
        shown = key;
        context.hidden = !actions;
        const list = el("div", "actions");
        for (const a of actions?.list ?? []) {
          const b = el("button", `act ${a.id}`);
          b.type = "button";
          b.dataset.action = a.id;
          b.addEventListener("click", () => onAction(a.id));
          list.append(b);
        }
        context.replaceChildren(el("div", "dim title", actions?.title ?? ""), list);
      }
      const buttons = context.querySelectorAll<HTMLButtonElement>("button.act");
      (actions?.list ?? []).forEach((a, i) => {
        const b = buttons[i];
        if (!b) return;
        if (b.textContent !== a.label) b.textContent = a.label;
        b.disabled = !!a.disabled;
      });
      const state = getState();
      const cash = state.cash;
      for (const f of serverFacts) {
        const parts = state.shop[f.kind];
        const custom = Object.values(parts).some((x) => x > 1);
        const ready = state.stock.filter((d) => d.kind === f.kind && d.readyAt <= state.minute).length;
        const coming = state.stock.filter((d) => d.kind === f.kind && d.readyAt > state.minute).length;
        const text = ready || coming
          ? [ready ? t("stock.ready", { n: ready }) : "", coming ? t("stock.coming", { n: coming }) : ""].filter(Boolean).join(" · ")
          : `${custom ? "★ " : ""}${fmtEur(priceOf(f.kind, parts))} · ${fmtKw(kwOf(f.kind, parts))} · ${SERVERS[f.kind].u}U`;
        f.el.classList.toggle("stocked", ready > 0);
        if (f.el.textContent !== text) f.el.textContent = text;
      }
      for (const { tool: v, b } of toolButtons) b.classList.toggle("on", sameTool(v, tool));
      for (const { item, b } of itemButtons) {
        b.classList.toggle("on", tool.kind === "build" && tool.item === item.id);
        const stocked = item.category === "servers" && state.stock.some((d) => d.kind === item.id && d.readyAt <= state.minute);
        b.classList.toggle("poor", !stocked && cash < (item.category === "servers" ? priceOf(item.id as ServerKind, state.shop[item.id as ServerKind]) : item.price));
      }
    },
  };
}
