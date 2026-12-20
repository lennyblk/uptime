import { fmtEur, fmtEurRate, t } from "../i18n";
import type { GameState } from "../sim/state";
import { upkeepPerHour } from "../sim/upgrades";
import { el } from "./dom";
import { icon, upgradeInfos, type Upgrade, type UpgradeInfo } from "./leftpanel";

function card(state: GameState, o: UpgradeInfo): HTMLElement {
  const st = o.owned ? "owned" : o.locked ? "locked" : "open";
  const c = el("div", `ucard ${st}`);
  const head = el("div", "ucard-head");
  const who = el("div", "ucard-who");
  who.append(el("div", "hi", o.name));
  if (o.owned) who.append(el("span", "pill cold", o.owned));
  else if (o.locked) who.append(el("span", "pill dim", t("upg.locked2")));
  head.append(icon(o.icon, "ucard-ico"), who);
  c.append(head, el("p", "ucard-help", o.help));
  const facts = el("div", "ucard-facts");
  // a price only matters while it can still be paid
  if (o.price !== undefined && (o.buy || o.note || !o.owned)) {
    const f = el("div", "fact");
    f.append(el("span", "dim", t("upg.price")), el("span", "hi", fmtEur(o.price)));
    facts.append(f);
  }
  if (o.perHour !== undefined) {
    const f = el("div", "fact");
    f.append(el("span", "dim", t("upg.perHour")), el("span", "hi", fmtEurRate(o.perHour)));
    facts.append(f);
  }
  if (facts.childElementCount) c.append(facts);
  const foot = el("div", "ucard-foot");
  if (o.locked && !o.owned) {
    const why = el("div", "ucard-lock");
    why.append(icon("lock"), el("span", "", o.progress ? t("upg.contracted", o.progress) : t("upg.needsMonitoring")));
    foot.append(why);
    if (o.progress) {
      const bar = el("div", "meter-bar");
      const fill = el("div", "cold");
      fill.style.width = `${Math.round((o.progress.have / o.progress.need) * 100)}%`;
      bar.append(fill);
      foot.append(bar);
    }
  } else if (o.note) foot.append(el("p", "dim ucard-note", o.note));
  else if (o.buy) {
    const poor = o.price !== undefined && o.id !== "team" && state.cash < o.price;
    const b = el("button", `ucard-btn${o.id === "team" ? " ghost" : ""}`, o.buyLabel ?? "");
    b.type = "button";
    b.disabled = poor;
    b.dataset.buy = o.buy;
    foot.append(b);
  }
  if (foot.childElementCount) c.append(foot);
  return c;
}

// Every investment as a card, grouped: running, to buy, still locked.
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
  const titles = el("div", "upg-titles");
  titles.append(el("h2", "hi", t("upg.title")), el("span", "dim", t("upg.sub")));
  const upkeep = el("span", "chip");
  head.append(titles, upkeep, shut);
  const body = el("div", "upg-body");
  body.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-buy]");
    if (b && !b.disabled) onBuy(b.dataset.buy as Upgrade);
  });
  box.append(head, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);
  let last = "";
  function update(): void {
    const state = getState();
    upkeep.textContent = `${t("upg.upkeep")} ${fmtEurRate(upkeepPerHour(state))}`;
    const all = upgradeInfos(state);
    const next = el("div");
    const group = (title: string, items: UpgradeInfo[]) => {
      if (items.length === 0) return;
      next.append(el("h3", "dim upg-group", `${title} · ${items.length}`));
      const grid = el("div", "upg-grid");
      for (const o of items) grid.append(card(state, o));
      next.append(grid);
    };
    group(t("upg.groupOwned"), all.filter((o) => o.owned));
    group(t("upg.groupOpen"), all.filter((o) => !o.owned && !o.locked));
    group(t("upg.groupLocked"), all.filter((o) => !o.owned && o.locked));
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
