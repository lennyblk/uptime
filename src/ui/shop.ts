import { CONTRACTS } from "../data/contracts";
import { SERVERS, type ServerKind } from "../data/equipment";
import { BASE_PARTS, PART_KINDS, PART_NAMES, PARTS, TIERS, type PartKind, type Parts, type Tier } from "../data/parts";
import { fmtEur, fmtEurRate, fmtKw, fmtPct, t, type Key } from "../i18n";
import { kwOf, partPrice, perfOf, priceOf } from "../sim/parts";
import type { GameState } from "../sim/state";
import { el } from "./dom";
import { ICONS } from "./icons";
import { icon } from "./leftpanel";

export interface ShopActions {
  set(kind: ServerKind, parts: Parts): void;
  place(kind: ServerKind): void; // close and pick the server to put on the floor
}

const KINDS: ServerKind[] = ["web", "storage", "gpu"];
const PART_ICON: Record<PartKind, keyof typeof ICONS> = { cpu: "cpu", ram: "ram", disk: "storage", psu: "grid" };

// The shop: what a new server is made of, part by part, and what that gives.
export function openShop(getState: () => GameState, actions: ShopActions, onClose: () => void, first: ServerKind = "web"): { update(): void; close(): void } {
  let kind = first;
  const back = el("div", "modal-back");
  const box = el("div", "modal shopwin");
  back.append(box);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  const head = el("div", "modal-head");
  const shut = el("button", "modal-close", "×");
  shut.type = "button";
  shut.title = t("market.close");
  shut.addEventListener("click", () => close());
  const titles = el("div", "upg-titles");
  titles.append(el("h2", "hi", t("shop.title")), el("span", "dim", t("shop.sub")));
  head.append(icon("shop", "ucard-ico"), titles, shut);
  const tabs = el("div", "rack-tabs");
  const body = el("div", "shop-body");
  box.append(head, tabs, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);
  let key = "";

  function update(): void {
    const state = getState();
    const parts = state.shop[kind];
    const next = JSON.stringify([kind, parts, state.cash >= priceOf(kind, parts)]);
    if (next === key) return;
    key = next;
    tabs.replaceChildren(...KINDS.map((k) => {
      const b = el("button", `rack-tab ${k}${k === kind ? " on" : ""}`, t(`short.${k}` as Key));
      b.type = "button";
      b.addEventListener("click", () => { kind = k; key = ""; update(); });
      return b;
    }));
    // the parts, one row each
    const rows = el("div", "shop-parts");
    for (const part of PART_KINDS) {
      const row = el("div", "shop-part");
      const who = el("div", "shop-part-who");
      const name = el("div", "ucard-who");
      name.append(el("span", "hi", t(`part.${part}` as Key)), el("span", "dim", t(`partWhy.${part}` as Key)));
      who.append(icon(PART_ICON[part], "ucard-ico"), name);
      const tiers = el("div", "shop-tiers");
      for (const tier of TIERS) {
        const b = el("button", `shop-tier${parts[part] === tier ? " on" : ""}`);
        b.type = "button";
        const gain = PARTS.perf[kind][part] * (tier - 1);
        const kw = PARTS.kw[part] * (tier - 1) * SERVERS[kind].kw;
        const fx: string[] = [];
        if (gain > 0) fx.push(`+${fmtPct(gain * 100)}`);
        if (Math.abs(kw) > 1e-9) fx.push(`${kw > 0 ? "+" : "−"}${fmtKw(Math.abs(kw))}`);
        if (part === "psu" && tier > 1) fx.push(`−${fmtPct((1 - PARTS.psuFaults[tier]) * 100)} ${t("shop.faults")}`);
        const top = el("span", "shop-tier-top");
        top.append(el("span", "hi", PART_NAMES[part][tier]), el("span", tier === 1 ? "dim" : "gold", tier === 1 ? t("shop.included") : `+${fmtEur(partPrice(kind, part, tier))}`));
        b.append(top, el("span", "dim", fx.join(" · ") || t("shop.base")));
        b.addEventListener("click", () => actions.set(kind, { ...parts, [part]: tier as Tier }));
        tiers.append(b);
      }
      row.append(who, tiers);
      rows.append(row);
    }
    // what it gives
    const sum = el("div", "shop-sum");
    const perf = perfOf(kind, parts);
    const fact = (label: string, value: string, cls = "hi") => { const d = el("div", "fact"); d.append(el("span", "dim", label), el("span", cls, value)); return d; };
    const facts = el("div", "shop-facts");
    facts.append(
      fact(t("upg.price"), fmtEur(priceOf(kind, parts)), "gold"),
      fact(t("shop.power"), fmtKw(kwOf(kind, parts))),
      fact(t("shop.size"), `${SERVERS[kind].u}U`),
      fact(t("shop.workAll"), fmtPct(perf * 100), perf > 1 ? "cold" : "hi"),
      fact(t("shop.client"), fmtEurRate(CONTRACTS.perServerHour[kind] * perf), "cold"),
    );
    const place = el("button", "ucard-btn", `${t("shop.place")} →`);
    place.type = "button";
    place.disabled = state.cash < priceOf(kind, parts);
    place.addEventListener("click", () => { actions.place(kind); close(); });
    const reset = el("button", "ucard-btn ghost", t("shop.reset"));
    reset.type = "button";
    reset.disabled = PART_KINDS.every((p) => parts[p] === 1);
    reset.addEventListener("click", () => actions.set(kind, { ...BASE_PARTS }));
    sum.append(el("h3", "hi", t(`item.${kind}.name` as Key)), facts, el("p", "dim ai-why", t("shop.note")), place, reset);
    body.replaceChildren(rows, sum);
  }

  function close(): void {
    window.removeEventListener("keydown", onKey, true);
    back.remove();
    onClose();
  }

  update();
  return { update, close };
}
