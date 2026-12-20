import { CONFIG } from "../data/config";
import { replacePrice, serverPrice } from "../sim/parts";
import { SERVERS } from "../data/equipment";
import { NET } from "../data/network";
import { FAULTS } from "../data/faults";
import { UPGRADES } from "../data/upgrades";
import { fmtEur, fmtEurRate, t } from "../i18n";
import { bestCoin, computeEstimate } from "../sim/compute";
import { COINS } from "../data/compute";
import { linkOf, portsOf, portsUsed, uplinkCapacity, uplinkGbps } from "../sim/network";
import type { Clim, GameState, Rack, Room, Server, Switch } from "../sim/state";
import { soldServers } from "../sim/upgrades";

export interface Action {
  id: "reboot" | "replace" | "move" | "remove" | "repair" | "cancel" | "watchdog" | "firewall" | "compute" | "market" | "upgrade" | `link:${number}`;
  label: string;
  disabled?: boolean;
}

export interface ActionSet {
  title: string; // what they apply to
  list: Action[];
}

// The rack's own investment, offered with the rack or any of its servers (a
// full rack has no bare spot to click).
function watchdog(state: GameState, rack: Rack | null): Action[] {
  if (!rack || rack.watchdog) return [];
  const u = UPGRADES.watchdog;
  const sold = soldServers(state);
  const why = !state.monitoring ? t("upg.needsMonitoring") : sold < u.unlock ? t("upg.locked", { n: u.unlock, have: sold }) : null;
  return [{ id: "watchdog", label: why ? `${t("upg.watchdog")} : ${why}` : `${t("upg.watchdog")} · ${fmtEur(u.price)}`, disabled: !!why }];
}

function firewall(rack: Rack | null): Action[] {
  if (!rack || rack.firewall) return [];
  return [{ id: "firewall", label: `${t("action.firewall")} · ${fmtEur(NET.firewallPrice)}` }];
}

// Switches a rack between serving clients and computing, with what it would earn.
function compute(state: GameState, rack: Rack | null): Action[] {
  if (!rack) return [];
  const market: Action = { id: "market", label: t("action.market") };
  if (rack.compute) return [{ id: "compute", label: t("action.computeOff") }, market];
  const coin = bestCoin(state, rack);
  return [{ id: "compute", label: `${t("action.computeOn")} ${COINS[coin].ticker} · ~${fmtEurRate(computeEstimate(state, rack, coin))}` }, market];
}

// One button per other place the rack can be plugged into, with its free ports.
export function linkActions(state: GameState, room: Room, rack: Rack): Action[] {
  return [0, ...room.switches.map((s) => s.id)]
    .filter((target) => target !== linkOf(rack))
    .map((target) => {
      const sw = room.switches.find((s) => s.id === target);
      const name = sw ? t("card.linkSwitch", { n: sw.no }) : t("card.linkBox");
      const used = portsUsed(room, target);
      const ports = portsOf(room, target);
      const load = sw ? ` · ${Math.round(uplinkGbps(state, room, sw.id))}/${uplinkCapacity(sw)}` : "";
      return { id: `link:${target}`, label: `${t("action.plug")} ${name} (${used}/${ports}${load})`, disabled: used >= ports };
    });
}

export function switchActions(sw: Switch): Action[] {
  const u = NET.upgrade;
  return sw.upgraded ? [] : [{ id: "upgrade", label: `${t("action.upgrade")} ${u.uplink} Gbit/s, ${u.ports} ${t("card.ports")} · ${fmtEur(u.price)}` }];
}

// What can be ordered on the selected server or clim, shown beside the tools.
export function actionsFor(state: GameState, rack: Rack | null, server: Server | null, clim: Clim | null, carrying: boolean): Action[] {
  if (server) {
    if (carrying) return [{ id: "cancel", label: t("action.moving") }];
    const busy = !!server.fault && server.fault.until !== null;
    const list: Action[] = [{ id: "reboot", label: t("action.reboot"), disabled: busy || server.fault?.kind === "part" }];
    if (server.fault?.kind === "part" && !busy) list.push({ id: "replace", label: `${t("action.replace")} · ${fmtEur(replacePrice(server))}` });
    list.push({ id: "move", label: t("action.move"), disabled: !!server.fault });
    list.push({ id: "remove", label: `${t("card.remove")} +${fmtEur(serverPrice(server) * CONFIG.refundRatio)}` });
    return [...list, ...compute(state, rack), ...watchdog(state, rack), ...firewall(rack)];
  }
  if (rack) return [...compute(state, rack), ...watchdog(state, rack), ...firewall(rack)];
  if (clim?.fault && clim.fault.until === null) return [{ id: "repair", label: `${t("action.repair")} · ${fmtEur(FAULTS.climPrice)}` }];
  return [];
}
