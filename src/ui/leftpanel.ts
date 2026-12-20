import { CONFIG } from "../data/config";
import { linkCapacity, linkOf, portsOf, portsUsed, uplinkCapacity, cableGbps, uplinkGbps } from "../sim/network";
import { UPGRADES } from "../data/upgrades";
import { CLIM, RACK } from "../data/equipment";
import { fmtEur, fmtEurRate, fmtKw, fmtNum, fmtTemp, t } from "../i18n";
import { isThrottled, isWarm, rackTemp } from "../sim/heat";
import { moneyPerHour } from "../sim/contracts";
import { coinOf } from "../sim/compute";
import { COINS } from "../data/compute";
import { soldServers, upkeepPerHour } from "../sim/upgrades";
import { staffPerHour } from "../sim/staff";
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

export type Upgrade = "monitoring" | "spare" | "team" | "autoSupport" | "ups" | "antiDdos" | "details";

// One framed card per investment: name and state, what it does, what it costs,
// then a full-width button (or why there is none yet).
export function investments(state: GameState): HTMLElement {
  const s = el("div", "invest");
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
  // the team has its own window
  card({
    name: t("team.title"), owned: count(state.staff.length), help: t("team.help"), perHour: staffPerHour(state),
    buttons: [button("team", `${t("team.open")} ↗`)],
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

// A labelled bar: how full something is, coloured as it fills.
function gauge(label: string, used: number, cap: number, text: string, help: string): HTMLElement {
  const g = el("div", "meter");
  g.title = help;
  const share = cap > 0 ? used / cap : used > 0 ? 1 : 0;
  const head = el("div", "meter-head");
  head.append(el("span", "dim", label), el("span", share >= 0.9 ? "alert" : share >= 0.75 ? "heat" : "hi", text));
  const bar = el("div", "meter-bar");
  const fill = el("div", share >= 0.9 ? "alert" : share >= 0.75 ? "heat" : "cold");
  fill.style.width = `${Math.min(100, Math.round(share * 100))}%`;
  bar.append(fill);
  g.append(head, bar);
  return g;
}

function tile(n: number, label: string, cls = ""): HTMLElement {
  const b = el("div", `tile ${cls}`);
  b.append(el("span", "tile-n", String(n)), el("span", "tile-l", label));
  return b;
}

function summary(state: GameState, room: Room): HTMLElement {
  const sum = roomSummary(state, room);
  const s = section(t("panel.room"));
  s.append(
    gauge(t("top.power"), sum.usedKw, sum.capKw, `${fmtKw(sum.usedKw)} / ${fmtKw(sum.capKw)}`, t("room.powerWhy")),
    gauge(t("room.cooling"), sum.coolingKw, sum.coolingCapKw, `${fmtKw(sum.coolingKw)} / ${fmtKw(sum.coolingCapKw)}`, t("room.coolingWhy")),
  );
  const tiles = el("div", "tiles");
  tiles.append(
    tile(sum.servers.web, t("kind.web"), "web"),
    tile(sum.servers.storage, t("kind.storage"), "storage"),
    tile(sum.servers.gpu, t("kind.gpu"), "gpu"),
    tile(sum.racks, t("room.racks")),
    tile(sum.clims, t("room.clims")),
    tile(room.switches.length, t("room.switches")),
  );
  s.append(tiles);
  return s;
}

// Money per hour: what comes in, what goes out, and the difference.
function money(state: GameState): HTMLElement {
  const f = moneyPerHour(state);
  const s = section(t("panel.money"));
  const line = (label: string, v: number, cls = "dim") => {
    const r = el("div", `flow ${cls}`);
    r.append(el("span", "", label), el("span", "", fmtNum(Math.round(v))));
    return r;
  };
  const inn = f.clients + f.mining;
  const out = f.elec + f.rent + f.staff + f.upkeep + f.penalties;
  const head = (label: string, v: number, cls: string) => {
    const r = el("div", `flow-head ${cls}`);
    r.append(el("span", "", label), el("span", "", `${v >= 0 ? "+" : "−"}${fmtEurRate(Math.abs(v))}`));
    return r;
  };
  s.append(head(t("money.in"), inn, "cold"), line(t("money.clients"), f.clients));
  if (f.mining > 0) s.append(line(t("money.mining"), f.mining, "dim gold"));
  s.append(head(t("money.out"), -out, "heat"), line(t("card.elec"), f.elec));
  s.append(line(t("room.rent"), f.rent));
  if (f.staff > 0) s.append(line(t("team.title"), f.staff));
  if (f.upkeep > 0) s.append(line(t("money.upkeep"), f.upkeep));
  if (f.penalties > 0) s.append(line(t("money.penalties"), f.penalties, "alert"));
  const net = inn - out;
  const total = el("div", `flow-net ${net >= 0 ? "cold" : "alert"}`);
  total.append(el("span", "", t("top.net")), el("span", "", `${net >= 0 ? "+" : "−"}${fmtEurRate(Math.abs(net))}`));
  s.append(total);
  return s;
}

// The investments, one line each: a dot for its state, what it costs or why it waits.
function upgradesList(state: GameState): HTMLElement {
  const s = section(t("panel.invest"));
  const sold = soldServers(state);
  const u = UPGRADES;
  const dogs = state.site.rooms.reduce((n, room) => n + room.racks.filter((r) => r.watchdog).length, 0);
  const list = el("div", "uplist");
  const item = (o: { name: string; help: string; owned?: string; buy?: Upgrade; price?: number; unlock?: number; needsMonitoring?: boolean; open?: boolean }) => {
    const locked = o.unlock !== undefined && sold < o.unlock ? t("upg.lockedShort", { n: o.unlock }) : o.needsMonitoring && !state.monitoring ? t("upg.needsMonitoringShort") : null;
    const r = el("div", `up ${o.owned ? "owned" : locked ? "locked" : "open"}`);
    r.title = o.help;
    const name = el("span", "up-name", o.name);
    const right = el("span", "up-right");
    if (o.owned && !o.open) right.append(el("span", "cold", o.owned));
    if (locked && !o.owned) right.append(el("span", "dim", `🔒 ${locked}`));
    else if (o.buy) {
      const b = el("button", o.open ? "up-open" : state.cash >= (o.price ?? 0) ? "up-buy" : "up-buy poor", o.open ? `${o.owned || t("upg.see")} ↗` : fmtEur(o.price ?? 0));
      b.type = "button";
      b.dataset.buy = o.buy;
      right.append(b);
    }
    r.append(el("span", "up-dot"), name, right);
    list.append(r);
  };
  item({ name: t("team.title"), help: t("team.help"), owned: state.staff.length > 0 ? t("team.count", { n: state.staff.length }) : "", buy: "team", open: true });
  item({ name: t("upg.monitoring"), help: t("upg.monitoringHelp"), owned: state.monitoring ? t("upg.on") : "", buy: state.monitoring ? undefined : "monitoring", price: u.monitoring.price, unlock: state.monitoring ? undefined : u.monitoring.unlock });
  item({ name: t("upg.spares"), help: t("upg.sparesHelp"), owned: state.spares > 0 ? `× ${state.spares}` : "", buy: "spare", price: u.sparePrice });
  item({ name: t("upg.watchdog"), help: `${t("upg.watchdogHelp")} ${fmtEur(u.watchdog.price)}.`, owned: dogs > 0 ? `× ${dogs}` : "", unlock: u.watchdog.unlock, needsMonitoring: true });
  item({ name: t("upg.autoSupport"), help: t("upg.autoSupportHelp"), owned: state.autoSupport ? t("upg.on") : "", buy: state.autoSupport ? undefined : "autoSupport", price: u.autoSupport.price, unlock: state.autoSupport ? undefined : u.autoSupport.unlock, needsMonitoring: !state.autoSupport });
  item({ name: t("upg.ups"), help: t("upg.upsHelp"), owned: state.ups > 0 ? `× ${state.ups}` : "", buy: "ups", price: u.ups.price, unlock: state.ups > 0 ? undefined : u.ups.unlock });
  item({ name: t("upg.antiDdos"), help: t("upg.antiDdosHelp"), owned: state.antiDdos ? t("upg.on") : "", buy: state.antiDdos ? undefined : "antiDdos", price: u.antiDdos.price, unlock: state.antiDdos ? undefined : u.antiDdos.unlock });
  const more = el("button", "up-details", `${t("upg.details")} ↗`);
  more.type = "button";
  more.dataset.buy = "details";
  s.append(list, more);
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
      const target = resolveSelection(room, getSelected());
      if (target) {
        const sel = section(t("panel.selected"));
        sel.classList.add("selected");
        sel.append(...(target.kind === "rack" ? rackCard(state, room, target.rack) : target.kind === "clim" ? climCard(target.clim) : switchCard(state, room, target.sw)));
        next.append(sel);
      }
      next.append(summary(state, room), money(state), upgradesList(state));
      if (next.innerHTML === last) return;
      last = next.innerHTML;
      root.replaceChildren(...next.childNodes);
    },
  };
}
