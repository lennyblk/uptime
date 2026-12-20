import { CONFIG } from "../data/config";
import { linkCapacity, linkOf, portsOf, portsUsed, uplinkCapacity, cableGbps, uplinkGbps } from "../sim/network";
import { UPGRADES } from "../data/upgrades";
import { CLIM, RACK } from "../data/equipment";
import { fmtEur, fmtEurRate, fmtKw, fmtNum, fmtTemp, t } from "../i18n";
import { isThrottled, isWarm, rackTemp } from "../sim/heat";
import { rentPerHour } from "../sim/contracts";
import { coinOf } from "../sim/compute";
import { COINS } from "../data/compute";
import { soldServers, upkeepPerHour } from "../sim/upgrades";
import { rackU } from "../sim/power";
import type { Clim, GameState, Rack, Room, Switch } from "../sim/state";
import { itemKeys } from "./catalog";
import { el, row } from "./dom";
import { resolveSelection, roomSummary } from "./selection";

function section(title: string): HTMLElement {
  const s = el("section");
  s.append(el("h2", "dim", title));
  return s;
}

export type Upgrade = "monitoring" | "spare" | "hire" | "fire" | "autoSupport" | "ups" | "antiDdos";

// One framed card per investment: name and state, what it does, what it costs,
// then a full-width button (or why there is none yet).
function investments(state: GameState): HTMLElement {
  const s = section(t("panel.invest"));
  s.classList.add("invest");
  const sold = soldServers(state);
  const button = (id: Upgrade, label: string, cls = "") => {
    const b = el("button", cls, label);
    b.type = "button";
    b.dataset.buy = id;
    return b;
  };
  const buy = (id: Upgrade, price: number) => button(id, `${t("upg.buy")} · ${fmtEur(price)}`);
  // why it cannot be bought yet, or null
  const lock = (unlock: number, needsMonitoring = false) =>
    sold < unlock ? t("upg.locked", { n: unlock, have: sold }) : needsMonitoring && !state.monitoring ? t("upg.needsMonitoring") : null;
  interface Card {
    name: string;
    owned: string; // shown beside the name once owned, "" before
    help: string;
    perHour?: number; // upkeep
    locked?: string | null;
    lockedPrice?: number; // shown while locked, so it can be saved for
    buttons?: HTMLElement[];
  }
  const card = (c: Card) => {
    const box = el("div", `upg${c.locked ? " locked" : c.owned ? " owned" : ""}`);
    const head = el("div", "upg-head");
    head.append(el("span", "hi", c.name), el("span", "cold", c.owned));
    box.append(head);
    if (c.locked) {
      // compact: name, price to save for, condition; the rest on hover
      if (c.lockedPrice !== undefined) head.append(el("span", "dim", fmtEur(c.lockedPrice)));
      box.title = c.perHour === undefined ? c.help : `${c.help}\n${t("upg.perHour")} ${fmtEurRate(c.perHour)}`;
      box.append(el("div", "upg-lock", c.locked));
    } else {
      box.append(el("p", "dim", c.help));
      if (c.perHour !== undefined) box.append(row(t("upg.perHour"), fmtEurRate(c.perHour), "hi"));
      if (c.buttons?.length) {
        const actions = el("div", "upg-actions");
        actions.append(...c.buttons);
        box.append(actions);
      }
    }
    s.append(box);
  };

  const upkeep = upkeepPerHour(state);
  if (upkeep > 0) s.append(row(t("upg.upkeep"), fmtEurRate(upkeep), "hi"));
  const u = UPGRADES;
  const dogs = state.site.rooms.reduce((n, room) => n + room.racks.filter((r) => r.watchdog).length, 0);
  const count = (n: number) => (n > 0 ? `× ${n}` : "");

  card({
    name: t("upg.monitoring"), owned: state.monitoring ? t("upg.on") : "", help: t("upg.monitoringHelp"), perHour: u.monitoring.perHour,
    locked: state.monitoring ? null : lock(u.monitoring.unlock), lockedPrice: u.monitoring.price,
    buttons: state.monitoring ? [] : [buy("monitoring", u.monitoring.price)],
  });
  card({
    name: t("upg.watchdog"), owned: count(dogs), help: `${t("upg.watchdogHelp")} ${fmtEur(u.watchdog.price)}.`, perHour: u.watchdog.perHour,
    locked: lock(u.watchdog.unlock, true), lockedPrice: u.watchdog.price,
  });
  card({
    name: t("upg.spares"), owned: count(state.spares), help: t("upg.sparesHelp"),
    buttons: [buy("spare", u.sparePrice)],
  });
  card({
    name: t("upg.tech"), owned: count(state.techs), help: t("upg.techHelp"), perHour: u.tech.perHour,
    locked: state.techs > 0 ? null : lock(u.tech.unlock), lockedPrice: u.tech.price,
    buttons: [button("hire", `${t("upg.hire")} · ${fmtEur(u.tech.price)}`), ...(state.techs > 0 ? [button("fire", t("upg.fire"), "minor")] : [])],
  });
  card({
    name: t("upg.autoSupport"), owned: state.autoSupport ? t("upg.on") : "", help: t("upg.autoSupportHelp"), perHour: u.autoSupport.perHour,
    locked: state.autoSupport ? null : lock(u.autoSupport.unlock, true), lockedPrice: u.autoSupport.price,
    buttons: state.autoSupport ? [] : [buy("autoSupport", u.autoSupport.price)],
  });
  card({
    name: t("upg.ups"), owned: count(state.ups), help: t("upg.upsHelp"), perHour: u.ups.perHour,
    locked: state.ups > 0 ? null : lock(u.ups.unlock), lockedPrice: u.ups.price,
    buttons: [buy("ups", u.ups.price)],
  });
  card({
    name: t("upg.antiDdos"), owned: state.antiDdos ? t("upg.on") : "", help: t("upg.antiDdosHelp"), perHour: u.antiDdos.perHour,
    locked: state.antiDdos ? null : lock(u.antiDdos.unlock), lockedPrice: u.antiDdos.price,
    buttons: state.antiDdos ? [] : [buy("antiDdos", u.antiDdos.price)],
  });
  return s;
}

function summary(state: GameState, room: Room): HTMLElement {
  const sum = roomSummary(state, room);
  const s = section(t("panel.room"));
  s.append(
    row(t("room.racks"), String(sum.racks)),
    row(t("item.web.name"), String(sum.servers.web), "web"),
    row(t("item.storage.name"), String(sum.servers.storage), "storage"),
    row(t("item.gpu.name"), String(sum.servers.gpu), "gpu"),
    row(t("room.clims"), String(sum.clims)),
    row(t("room.cooling"), `${fmtKw(sum.coolingKw)} / ${fmtKw(sum.coolingCapKw)}`),
    row(t("top.power"), `${fmtKw(sum.usedKw)} / ${fmtKw(sum.capKw)}`),
    row(t("card.elec"), fmtEurRate(sum.elecPerHour)),
    row(t("room.rent"), rentPerHour(state) > 0 ? fmtEurRate(rentPerHour(state)) : t("room.rentFree"), rentPerHour(state) > 0 ? "hi" : "dim"),
  );
  return s;
}

const fmtLoad = (used: number, cap: number) => `${fmtNum(used)} / ${cap} Gbit/s`;

// A rack's details live in its window: here only what it is, its state, and
// the way back to the window.
function rackCard(state: GameState, room: Room, rack: Rack): HTMLElement[] {
  const hot = isThrottled(room, rack);
  const warm = !hot && isWarm(room, rack);
  const broken = rack.servers.filter((s) => s.fault).length;
  const open = el("button", "open-rack", `${t("card.openRack")} ↗`);
  open.type = "button";
  open.dataset.open = String(rack.id);
  return [
    el("div", "hi", t("log.rack", { n: rack.no })),
    row(t("card.mode"), rack.compute ? `${t("card.modeCompute")} ${COINS[coinOf(rack)].ticker}` : t("card.modeClients"), rack.compute ? "gold" : "hi"),
    row(t("card.u"), `${rackU(rack)}U / ${RACK.u}U`, "hi"),
    row(t("card.temp"), fmtTemp(rackTemp(room, rack)), hot ? "alert" : warm ? "heat" : "cold"),
    row(t("card.link"), linkOf(rack) === null ? t("rack.unplugged") : fmtLoad(cableGbps(state, rack), linkCapacity(room, rack)), linkOf(rack) === null || rack.slow ? "alert" : "hi"),
    ...(broken > 0 ? [row(t("card.faults"), String(broken), "alert")] : []),
    open,
  ];
}

function switchCard(state: GameState, room: Room, sw: Switch): HTMLElement[] {
  const load = uplinkGbps(state, room, sw.id);
  return [
    el("div", "hi", t("card.linkSwitch", { n: sw.no })),
    el("p", "desc", t("item.switch.desc")),
    row(t("card.ports"), `${portsUsed(room, sw.id)} / ${portsOf(room, sw.id)}`),
    row(t("card.racks"), room.racks.filter((r) => linkOf(r) === sw.id).map((r) => t("log.rackShort", { n: r.no })).join(", ") || "-"),
    row(t("card.uplink"), fmtLoad(load, uplinkCapacity(sw)), load > uplinkCapacity(sw) ? "alert" : "hi"),
    ...(load > uplinkCapacity(sw) ? [el("p", "alert", t("card.uplinkFull"))] : []),
  ];
}

function climCard(clim: Clim): HTMLElement[] {
  return [
    ...(clim.fault ? [el("div", "alert", t("fault.clim"))] : []),
    el("div", "hi", t(itemKeys("clim").name)),
    el("p", "desc", t(itemKeys("clim").desc)),
    row(t("card.removed"), `${fmtKw(clim.removedKw)} / ${fmtKw(CLIM.coolKw)}`),
    row(t("card.range"), `${CLIM.range} ${t("unit.dots")}`),
    row(t("card.kw"), fmtKw(CLIM.kw)),
    row(t("card.elec"), fmtEurRate(CLIM.kw * CONFIG.kwhPrice)),
  ];
}

// A remove acts on the press; the second press of a double click would hit the
// next server, which has just moved under the pointer.
export function isRemovePress(e: { button: number; detail: number }): boolean {
  return e.button === 0 && e.detail <= 1;
}

export function mountLeftPanel(
  root: HTMLElement,
  getState: () => GameState,
  getSelected: () => number | null,
  onBuy: (what: Upgrade) => void,
  onOpen: (rackId: number) => void,
): { update(): void } {
  // mousedown, not click: the panel is rebuilt several times a second and a
  // click whose press and release land on two different builds is lost.
  // Assigned, not added: this element outlives a remount (new game, language).
  root.onmousedown = (e) => {
    const open = (e.target as HTMLElement).closest<HTMLElement>("[data-open]");
    if (open && e.button === 0) return onOpen(Number(open.dataset.open));
    const buy = (e.target as HTMLElement).closest<HTMLElement>("[data-buy]");
    if (buy && isRemovePress(e)) onBuy(buy.dataset.buy as Upgrade);
  };
  let last = "";
  return {
    update() {
      const state = getState();
      const room = state.site.rooms[0]!;
      const next = el("div");
      next.append(summary(state, room));
      const sel = section(t("panel.selected"));
      const target = resolveSelection(room, getSelected());
      if (!target) sel.append(el("p", "dim", t("panel.none")));
      else sel.append(...(target.kind === "rack" ? rackCard(state, room, target.rack) : target.kind === "clim" ? climCard(target.clim) : switchCard(state, room, target.sw)));
      next.append(sel, investments(state));
      if (next.innerHTML === last) return;
      last = next.innerHTML;
      root.replaceChildren(...next.childNodes);
    },
  };
}
