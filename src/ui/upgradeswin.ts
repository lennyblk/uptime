import { t } from "../i18n";
import type { GameState } from "../sim/state";
import { el } from "./dom";
import { investments, type Upgrade } from "./leftpanel";

// Every investment as a full card, with what it does and what it costs.
export function openUpgrades(getState: () => GameState, onBuy: (what: Upgrade) => void, onClose: () => void): { update(): void; close(): void } {
  const back = el("div", "modal-back");
  const box = el("div", "modal upgwin");
  back.append(box);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  const head = el("div", "modal-head");
  const shut = el("button", "modal-close", "×");
  shut.type = "button";
  shut.title = t("market.close");
  shut.addEventListener("click", () => close());
  head.append(el("h2", "hi", t("upg.title")), shut);
  const body = el("div", "upg-grid");
  body.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-buy]");
    if (b) onBuy(b.dataset.buy as Upgrade);
  });
  box.append(head, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);
  let last = "";
  function update(): void {
    const next = investments(getState());
    if (next.innerHTML === last) return;
    last = next.innerHTML;
    body.replaceChildren(...next.childNodes);
  }
  function close(): void {
    window.removeEventListener("keydown", onKey, true);
    back.remove();
    onClose();
  }
  update();
  return { update, close };
}
