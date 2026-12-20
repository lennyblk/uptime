import { NET } from "../data/network";
import { fmtEur, fmtKw, t } from "../i18n";
import type { CatalogItem } from "./catalog";
import { itemKeys } from "./catalog";
import { el, row } from "./dom";

const tip = () => document.getElementById("tip")!;

// Shows a floating card next to the pointer; null hides it.
export function showTip(content: HTMLElement | null, x: number, y: number): void {
  const box = tip();
  if (!content) {
    box.hidden = true;
    return;
  }
  box.replaceChildren(content);
  box.hidden = false;
  const pad = 14;
  const w = box.offsetWidth;
  const h = box.offsetHeight;
  box.style.left = `${Math.min(x + pad, window.innerWidth - w - 4)}px`;
  box.style.top = `${Math.max(4, Math.min(y + pad, window.innerHeight - h - 4))}px`;
}

// Short card: what it is, what it costs, what it draws and heats.
export function shortCard(item: CatalogItem): HTMLElement {
  const k = itemKeys(item.id);
  const card = el("div", "card");
  card.append(el("div", "hi", t(k.name)), el("div", "dim role", t(k.role)));
  card.append(row(t("card.price"), fmtEur(item.price)));
  if (item.id === "switch") card.append(row(t("card.ports"), String(NET.switchPorts)), row(t("card.uplink"), `${NET.uplink} Gbit/s`));
  if (item.u !== null) card.append(row(t("card.u"), `${item.u}U`));
  if (item.id === "grid") card.append(row(t("top.power"), `+${fmtKw(item.kw)}`, "cold"));
  else if (item.kw > 0) card.append(row(t("card.kw"), fmtKw(item.kw)));
  if (item.heatKw > 0) card.append(row(t("card.heat"), fmtKw(item.heatKw), "heat"));
  if (item.coolKw !== null) card.append(row(t("card.cool"), fmtKw(item.coolKw), "cold"));
  if (item.category === "servers") card.append(el("div", "dim role", t("shop.rightClick")));
  return card;
}
