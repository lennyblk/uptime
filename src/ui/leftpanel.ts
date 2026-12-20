import { linkActions } from "./actions";
import { CONFIG } from "../data/config";
import { CONTRACTS } from "../data/contracts";
import { NET } from "../data/network";
import { latencyMs, linkCapacity, linkOf, portsOf, portsUsed, uplinkCapacity, cableGbps, uplinkGbps } from "../sim/network";
import { UPGRADES } from "../data/upgrades";
import { CLIM, RACK, SERVERS } from "../data/equipment";
import { fmtEur, fmtEurRate, fmtKw, fmtNum, fmtTemp, t } from "../i18n";
import { isThrottled, isWarm, rackTemp } from "../sim/heat";
import { rentPerHour } from "../sim/contracts";
import { coinOf, computing, rackComputePerHour } from "../sim/compute";
import { COINS } from "../data/compute";
import { soldServers, upkeepPerHour } from "../sim/upgrades";
import { rackKw, rackU } from "../sim/power";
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

function rackCard(state: GameState, room: Room, rack: Rack, selected: number | null): HTMLElement[] {
  const kw = rackKw(rack);
  const hot = isThrottled(room, rack);
  const warm = !hot && isWarm(room, rack);
  const contractOf = (id: number | null) => (id === null ? undefined : state.contracts.find((c) => c.id === id));
  let earns = 0;
  for (const s of rack.servers) {
    const c = contractOf(s.contractId);
    if (c && !s.fault) earns += (c.perHour / c.count) * (rack.hot ? CONTRACTS.throttledRatio : 1);
  }
  const computes = rackComputePerHour(state, rack);
  earns += computes;
  const used = rackU(rack);
  const out: HTMLElement[] = [
    el("div", "hi", t(itemKeys("rack").name)),
    el("p", "desc", t(itemKeys("rack").desc)),
    row(t("card.mode"), t(rack.compute ? "card.modeCompute" : "card.modeClients"), rack.compute ? "cold" : "hi"),
    ...(rack.compute ? [row(t("card.coin"), `${COINS[coinOf(rack)].name} (${COINS[coinOf(rack)].ticker})`, "cold"), el("p", "desc", t("card.computeHelp"))] : []),
    row(t("card.u"), `${used}U / ${RACK.u}U`),
    row(t("card.kw"), fmtKw(kw)),
    row(t("card.heat"), fmtKw(kw)),
    row(t("card.temp"), fmtTemp(rackTemp(room, rack)), hot ? "alert" : warm ? "heat" : "hi"),
    row(t("card.state"), t(hot ? "card.throttled" : warm ? "card.warm" : "card.ok"), hot ? "alert" : warm ? "heat" : "cold"),
    row(t("card.link"), linkName(room, rack), linkOf(rack) === null ? "alert" : "hi"),
    ...(linkOf(rack) === null ? [] : [row(t("card.load"), fmtLoad(cableGbps(state, rack), linkCapacity(room, rack)), cableGbps(state, rack) > linkCapacity(room, rack) ? "alert" : "hi")]),
    plugButtons(state, room, rack),
    ...(rack.slow ? [el("p", "alert", t("card.slowHelp"))] : []),
    row(t("card.firewall"), t(rack.firewall ? "upg.on" : "card.none"), rack.firewall ? "cold" : "dim"),
    row(t("card.elec"), fmtEurRate(kw * CONFIG.kwhPrice)),
    row(t("card.earns"), fmtEurRate(earns), earns > 0 ? "cold" : "hi"),
  ];
  // U by U, top of the rack first: one line per server, then the free space.
  const view = el("div", "uview");
  let u = 0;
  const lines: HTMLElement[] = [];
  for (const s of rack.servers) {
    const spec = SERVERS[s.kind];
    const line = el("div", `uline ${s.kind}${s.id === selected ? " picked" : ""}`);
    line.dataset.pick = String(s.id);
    const label = spec.u > 1 ? `U${u + 1}–${u + spec.u}` : `U${u + 1}`;
    u += spec.u;
    line.append(el("span", "dim ulabel", label), el("span", "uname", t(itemKeys(s.kind).name)));
    const sub = el("div", "usub");
    const c = contractOf(s.contractId);
    const works = computing(rack, s);
    sub.append(el("span", c || works ? "cold" : "dim", c ? `${t("card.client")} ${c.client} #${c.no}` : works ? t("card.computing") : `${t("card.client")} ${t("card.free")}`));
    const b = el("button", "remove", `${t("card.remove")} +${fmtEur(spec.price * CONFIG.refundRatio)}`);
    b.type = "button";
    b.dataset.rack = String(rack.id);
    b.dataset.server = String(s.id);
    sub.append(b);
    if (linkOf(rack) !== null) {
      const ms = latencyMs(room, rack, s.id);
      const net = el("div", "unet");
      const late = c?.maxMs !== undefined && ms > c.maxMs;
      net.append(el("span", late ? "alert" : "dim", `${fmtNum(ms)} ms${c?.maxMs !== undefined ? ` / ${c.maxMs}` : ""}`));
      for (const [by, arrow, label] of [[1, "▲", "card.up"], [-1, "▼", "card.down"]] as const) {
        const m = el("button", "shift", arrow);
        m.type = "button";
        m.title = t(label);
        m.dataset.shift = String(by);
        m.dataset.server = String(s.id);
        net.append(m);
      }
      sub.append(net);
    }
    if (s.fault) sub.prepend(el("span", "alert", t(`fault.${s.fault.kind}`)));
    line.append(sub);
    lines.push(line);
  }
  if (u < RACK.u) {
    const free = el("div", "uline free");
    free.append(el("span", "dim ulabel", `U${u + 1}–${RACK.u}`), el("span", "dim", t("card.free")));
    lines.push(free);
  }
  view.append(...lines.reverse());
  out.push(view);
  return out;
}

const fmtLoad = (used: number, cap: number) => `${fmtNum(used)} / ${cap} Gbit/s`;

function linkName(room: Room, rack: Rack): string {
  const link = linkOf(rack);
  if (link === null) return t("card.unplugged");
  if (link === 0) return t("card.linkBox");
  return t("card.linkSwitch", { n: room.switches.find((s) => s.id === link)?.no ?? "?" });
}

// Where else this rack's cable can go, with the free ports there.
function plugButtons(state: GameState, room: Room, rack: Rack): HTMLElement {
  const box = el("div", "plugs");
  for (const a of linkActions(state, room, rack)) {
    const b = el("button", "", a.label);
    b.type = "button";
    b.disabled = !!a.disabled;
    b.dataset.plug = a.id.slice("link:".length);
    box.append(b);
  }
  return box;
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
  onRemoveServer: (rackId: number, serverId: number) => void,
  getServer: () => number | null,
  onPick: (serverId: number) => void,
  onBuy: (what: Upgrade) => void,
  onShift: (serverId: number, by: 1 | -1) => void,
  onPlug: (target: number) => void,
): { update(): void } {
  // mousedown, not click: the panel is rebuilt several times a second and a
  // click whose press and release land on two different builds is lost.
  // Assigned, not added: this element outlives a remount (new game, language).
  root.onmousedown = (e) => {
    const plug = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-plug]");
    if (plug && !plug.disabled && e.button === 0) return onPlug(Number(plug.dataset.plug));
    const shift = (e.target as HTMLElement).closest<HTMLElement>("[data-shift]");
    if (shift && e.button === 0) return onShift(Number(shift.dataset.server), Number(shift.dataset.shift) as 1 | -1);
    const picked = (e.target as HTMLElement).closest<HTMLElement>("[data-pick]");
    if (picked && !(e.target as HTMLElement).closest("button") && e.button === 0) return onPick(Number(picked.dataset.pick));
    const buy = (e.target as HTMLElement).closest<HTMLElement>("[data-buy]");
    if (buy && isRemovePress(e)) return onBuy(buy.dataset.buy as Upgrade);
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button.remove");
    if (!b || !isRemovePress(e)) return;
    onRemoveServer(Number(b.dataset.rack), Number(b.dataset.server));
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
      else sel.append(...(target.kind === "rack" ? rackCard(state, room, target.rack, getServer()) : target.kind === "clim" ? climCard(target.clim) : switchCard(state, room, target.sw)));
      next.append(sel, investments(state));
      if (next.innerHTML === last) return;
      last = next.innerHTML;
      root.replaceChildren(...next.childNodes);
    },
  };
}
