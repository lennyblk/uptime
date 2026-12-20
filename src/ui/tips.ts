import { COMPUTE } from "../data/compute";
import { coinOf } from "../sim/compute";
import { UPGRADES } from "../data/upgrades";
import { computing } from "../sim/compute";
import { linkOf } from "../sim/network";
import type { GameState, Rack, Server } from "../sim/state";
import { soldServers } from "../sim/upgrades";

// Help that comes when the situation does, after the tutorial: each tip once
// per player (kept in the browser, not the save), the game paused meanwhile.
export type Accent = "hi" | "cold" | "heat" | "alert";

export interface Tip {
  id: string; // help.<id>.title and help.<id>.text
  accent: Accent;
  target: string; // CSS selector the card points at
  rack?(state: GameState): Rack | undefined; // or the rack it is about, when it is on the floor
  when(state: GameState): boolean;
}

const racks = (s: GameState): Rack[] => s.site.rooms.flatMap((r) => r.racks);
const servers = (s: GameState): { rack: Rack; server: Server }[] => racks(s).flatMap((rack) => rack.servers.map((server) => ({ rack, server })));
// free, healthy and plugged in, yet doing nothing
const isIdle = (rack: Rack, server: Server) => server.contractId === null && !server.fault && !rack.compute && !rack.ai && linkOf(rack) !== null;
const idle = (s: GameState) => servers(s).filter(({ rack, server }) => isIdle(rack, server)).length;
const brokenMiner = (r: Rack) => !!r.compute && r.servers.some((x) => x.contractId === null && (x.fault?.kind === "freeze" || x.fault?.kind === "part"));
const warm = (r: Rack) => !!(r.warm || r.hot);
const slow = (r: Rack) => !!r.slow;
const mostIdle = (s: GameState) => racks(s).reduce<Rack | undefined>((best, r) => {
  const n = r.servers.filter((x) => isIdle(r, x)).length;
  return n > 0 && (!best || n > best.servers.filter((x) => isIdle(best, x)).length) ? r : best;
}, undefined);

// In the order they are checked: the first due one is shown.
export const TIPS: Tip[] = [
  { id: "rack", accent: "cold", target: "#bottom .group.tools", when: (s) => s.contracts.length === 0 && racks(s).length > 0 },
  { id: "fault", accent: "alert", target: "#right .messages", when: (s) => s.mails.length > 0 },
  { id: "warm", accent: "heat", target: "#view", rack: (s) => racks(s).find(warm), when: (s) => racks(s).some(warm) },
  { id: "slow", accent: "alert", target: "#view", rack: (s) => racks(s).find(slow), when: (s) => racks(s).some(slow) },
  { id: "event", accent: "heat", target: "#right", when: (s) => s.event !== undefined },
  { id: "invest", accent: "cold", target: "#left", when: (s) => soldServers(s) >= UPGRADES.monitoring.unlock },
  { id: "compute", accent: "cold", target: "#view", rack: mostIdle, when: (s) => s.contracts.length > 0 && idle(s) >= 2 && !racks(s).some((r) => r.compute) },
  { id: "market", accent: "cold", target: '[data-stat="market"]', when: (s) => racks(s).some((r) => r.compute) },
  { id: "computeFault", accent: "alert", target: "#view", rack: (s) => racks(s).find(brokenMiner), when: (s) => racks(s).some(brokenMiner) },
  { id: "marketLow", accent: "heat", target: '[data-stat="market"]', when: (s) => servers(s).some(({ rack, server }) => computing(rack, server) && s.market.coins[coinOf(rack)].price < COMPUTE.lowPrice) },
];

export function nextTip(state: GameState, seen: ReadonlySet<string>): Tip | null {
  return TIPS.find((t) => !seen.has(t.id) && t.when(state)) ?? null;
}

const KEY = "uptime.tips";

export function loadSeen(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveSeen(seen: ReadonlySet<string>): void {
  localStorage.setItem(KEY, JSON.stringify([...seen]));
}
