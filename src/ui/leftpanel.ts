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
import { ICONS } from "./icons";
import { el, row } from "./dom";
import { resolveSelection, roomSummary } from "./selection";

function section(title: string): HTMLElement {
  const s = el("section");
  s.append(el("h2", "dim", title));
  return s;
}

export type Upgrade = "monitoring" | "spare" | "team" | "autoSupport" | "ups" | "antiDdos" | "details";

// Everything known about one investment, for the side list and its window.
export interface UpgradeInfo {
  id: string;
  icon: keyof typeof ICONS;
  name: string;
  help: string;
  price?: number;
  perHour?: number;
  owned: string; // "", "actif", "× 3"...
  locked: string | null; // why it waits, or null
  progress?: { have: number; need: number };
  buy?: Upgrade; // the button, if any
  buyLabel?: string;
  note?: string; // where else it is bought
}

export function upgradeInfos(state: GameState): UpgradeInfo[] {
  const sold = soldServers(state);
  const u = UPGRADES;
  const dogs = state.site.rooms.reduce((n, room) => n + room.racks.filter((r) => r.watchdog).length, 0);
  const lock = (unlock: number | undefined, needsMonitoring = false): Pick<UpgradeInfo, "locked" | "progress"> =>
    unlock !== undefined && sold < unlock
      ? { locked: t("upg.lockedShort", { n: unlock }), progress: { have: sold, need: unlock } }
      : needsMonitoring && !state.monitoring
        ? { locked: t("upg.needsMonitoringShort") }
        : { locked: null };
  const on = (b: boolean) => (b ? t("upg.on") : "");
  const n = (k: number) => (k > 0 ? `× ${k}` : "");
  const buy = (id: Upgrade, price: number) => ({ buy: id, buyLabel: `${t("upg.buy")} · ${fmtEur(price)}` });
  return [
    { id: "team", icon: "team", name: t("team.title"), help: t("team.help"), perHour: staffPerHour(state), owned: state.staff.length > 0 ? t("team.count", { n: state.staff.length }) : "", locked: null, buy: "team", buyLabel: `${t("team.open")} ↗` },
    { id: "monitoring", icon: "monitoring", name: t("upg.monitoring"), help: t("upg.monitoringHelp"), price: u.monitoring.price, perHour: u.monitoring.perHour, owned: on(state.monitoring), ...(state.monitoring ? { locked: null } : { ...lock(u.monitoring.unlock), ...buy("monitoring", u.monitoring.price) }) },
    { id: "spare", icon: "spares", name: t("upg.spares"), help: t("upg.sparesHelp"), price: u.sparePrice, owned: n(state.spares), locked: null, ...buy("spare", u.sparePrice) },
    { id: "watchdog", icon: "watchdog", name: t("upg.watchdog"), help: t("upg.watchdogHelpShort"), price: u.watchdog.price, perHour: u.watchdog.perHour, owned: n(dogs), ...lock(u.watchdog.unlock, true), note: t("upg.watchdogWhere") },
    { id: "autoSupport", icon: "support", name: t("upg.autoSupport"), help: t("upg.autoSupportHelp"), price: u.autoSupport.price, perHour: u.autoSupport.perHour, owned: on(state.autoSupport), ...(state.autoSupport ? { locked: null } : { ...lock(u.autoSupport.unlock, true), ...buy("autoSupport", u.autoSupport.price) }) },
    { id: "ups", icon: "ups", name: t("upg.ups"), help: t("upg.upsHelp"), price: u.ups.price, perHour: u.ups.perHour, owned: n(state.ups), ...(state.ups > 0 ? { locked: null } : lock(u.ups.unlock)), ...buy("ups", u.ups.price) },
    { id: "antiDdos", icon: "shield", name: t("upg.antiDdos"), help: t("upg.antiDdosHelp"), price: u.antiDdos.price, perHour: u.antiDdos.perHour, owned: on(state.antiDdos), ...(state.antiDdos ? { locked: null } : { ...lock(u.antiDdos.unlock), ...buy("antiDdos", u.antiDdos.price) }) },
  ];
}

// An SVG icon from the set, as an element.
export function icon(name: keyof typeof ICONS, cls = ""): HTMLElement {
  const i = el("span", `ico ${cls}`);
  i.innerHTML = ICONS[name];
  return i;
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
  const inn = f.clients + f.mining + f.ai;
  const out = f.elec + f.rent + f.staff + f.upkeep + f.penalties;
  const head = (label: string, v: number, cls: string) => {
    const r = el("div", `flow-head ${cls}`);
    r.append(el("span", "", label), el("span", "", `${v >= 0 ? "+" : "−"}${fmtEurRate(Math.abs(v))}`));
    return r;
  };
  s.append(head(t("money.in"), inn, "cold"), line(t("money.clients"), f.clients));
  if (f.mining > 0) s.append(line(t("money.mining"), f.mining, "dim gold"));
  if (f.ai > 0) s.append(line(t("money.ai"), f.ai, "dim ai"));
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
  const list = el("div", "uplist");
  for (const o of upgradeInfos(state)) {
    const r = el("div", `up ${o.owned ? "owned" : o.locked ? "locked" : "open"}`);
    r.title = o.help;
    const right = el("span", "up-right");
    if (o.id === "team") {
      const b = el("button", "up-open", `${o.owned || t("upg.see")} ↗`);
      b.type = "button";
      b.dataset.buy = "team";
      right.append(b);
    } else {
      if (o.owned) right.append(el("span", "cold", o.owned));
      if (o.locked && !o.owned) right.append(icon("lock", "dim"), el("span", "dim", o.locked));
      else if (o.buy && o.price !== undefined) {
        const b = el("button", state.cash >= o.price ? "up-buy" : "up-buy poor", fmtEur(o.price));
        b.type = "button";
        b.dataset.buy = o.buy;
        right.append(b);
      }
    }
    r.append(el("span", "up-dot"), el("span", "up-name", o.name), right);
    list.append(r);
  }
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
  const broken = rack.servers.filter((s) => s.fault?.kind === "freeze" || s.fault?.kind === "part").length;
  const open = el("button", "open-rack", `${t("card.openRack")} ↗`);
  open.type = "button";
  open.dataset.open = String(rack.id);
  return [
    el("div", "hi", t("log.rack", { n: rack.no })),
    row(t("card.mode"), rack.ai ? t("card.modeAi") : rack.compute ? `${t("card.modeCompute")} ${COINS[coinOf(rack)].ticker}` : t("card.modeClients"), rack.ai ? "ai" : rack.compute ? "gold" : "hi"),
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
