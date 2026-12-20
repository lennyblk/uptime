import { NET } from "../data/network";
import { UPGRADES } from "../data/upgrades";
import { repairClim, repairServer } from "./faults";
import { replyMail } from "./mails";
import { staffPerHour, stepStaff } from "./staff";
import type { GameState, Mail, Rack, Refusal } from "./state";

export function soldServers(state: GameState): number {
  let n = 0;
  for (const room of state.site.rooms) for (const rack of room.racks) for (const s of rack.servers) if (s.contractId !== null) n++;
  return n;
}

function pay(state: GameState, item: { price: number; unlock: number }): Refusal | null {
  if (soldServers(state) < item.unlock) return "locked";
  if (state.cash < item.price) return "cash";
  state.cash -= item.price;
  return null;
}

export function buyMonitoring(state: GameState): Refusal | null {
  if (state.monitoring) return null;
  const refused = pay(state, UPGRADES.monitoring);
  if (!refused) state.monitoring = true;
  return refused;
}

export function buyWatchdog(state: GameState, rack: Rack): Refusal | null {
  if (rack.watchdog) return null;
  if (!state.monitoring) return "locked";
  const refused = pay(state, UPGRADES.watchdog);
  if (!refused) rack.watchdog = true;
  return refused;
}

export function buyAutoSupport(state: GameState): Refusal | null {
  if (state.autoSupport) return null;
  if (!state.monitoring) return "locked";
  const refused = pay(state, UPGRADES.autoSupport);
  if (!refused) state.autoSupport = true;
  return refused;
}

export function buyFirewall(state: GameState, rack: Rack): Refusal | null {
  if (rack.firewall) return null;
  if (state.cash < NET.firewallPrice) return "cash";
  state.cash -= NET.firewallPrice;
  rack.firewall = true;
  return null;
}

export function buyUps(state: GameState): Refusal | null {
  const refused = pay(state, UPGRADES.ups);
  if (!refused) state.ups += 1;
  return refused;
}

export function buyAntiDdos(state: GameState): Refusal | null {
  if (state.antiDdos) return null;
  const refused = pay(state, UPGRADES.antiDdos);
  if (!refused) state.antiDdos = true;
  return refused;
}

// What the automation costs per hour.
export function upkeepPerHour(state: GameState): number {
  const dogs = state.site.rooms.reduce((n, room) => n + room.racks.filter((r) => r.watchdog).length, 0);
  return (
    (state.monitoring ? UPGRADES.monitoring.perHour : 0) +
    (state.autoSupport ? UPGRADES.autoSupport.perHour : 0) +
    (state.antiDdos ? UPGRADES.antiDdos.perHour : 0) +
    state.ups * UPGRADES.ups.perHour +
    dogs * UPGRADES.watchdog.perHour +
    staffPerHour(state)
  );
}

export function buySpare(state: GameState): Refusal | null {
  if (state.cash < UPGRADES.sparePrice) return "cash";
  state.cash -= UPGRADES.sparePrice;
  state.spares += 1;
  return null;
}

// What monitoring says about a mail: the racks where it sees the trouble, an
// empty list when all looks fine, null without monitoring.
export function probe(state: GameState, mail: Mail): number[] | null {
  if (!state.monitoring) return null;
  const racks = new Set<number>();
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      for (const s of rack.servers) {
        if (s.contractId !== mail.contractId) continue;
        const bad = mail.topic === "slow" ? rack.hot : s.fault?.kind === "freeze" || s.fault?.kind === "part";
        if (bad) racks.add(rack.no);
      }
    }
  }
  return [...racks].sort((a, b) => a - b);
}

function watchdogs(state: GameState): void {
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      if (!rack.watchdog) continue;
      for (const server of rack.servers) {
        if (server.fault?.kind === "freeze" && server.fault.until === null) repairServer(state, rack, server.id);
      }
    }
  }
}

// Monitoring tells real trouble from a false alarm, so the answers are right.
function autoSupport(state: GameState): void {
  for (const m of [...state.mails]) {
    if (!m.handled && state.minute >= m.sentAt + UPGRADES.autoSupport.delayMinutes) replyMail(state, m.id, m.real ? "ack" : "deny");
  }
}

export function stepUpgrades(state: GameState): void {
  state.cash -= upkeepPerHour(state) / 60;
  watchdogs(state);
  stepStaff(state);
  if (state.autoSupport) autoSupport(state);
}
