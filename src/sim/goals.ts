import { pushLog } from "./log";
import type { GameState } from "./state";

export interface Goal {
  id: string;
  target: number;
  reward: number;
  value(state: GameState): number; // how far the player is
}

const servers = (s: GameState) => s.site.rooms.flatMap((r) => r.racks.flatMap((k) => k.servers.map((x) => ({ x, rack: k }))));
const sold = (s: GameState) => servers(s).filter((v) => v.x.contractId !== null).length;
const complete = (s: GameState) => s.contracts.filter((c) => servers(s).filter((v) => v.x.contractId === c.id).length >= c.count);
// a contract of four servers or more, all in one rack
const gathered = (s: GameState) =>
  s.contracts.some((c) => {
    const mine = servers(s).filter((v) => v.x.contractId === c.id);
    return c.count >= 4 && mine.length === c.count && new Set(mine.map((v) => v.rack.id)).size === 1;
  });
const automations = (s: GameState) =>
  (s.staff.some((e) => e.role === "tech") ? 1 : 0) + (s.autoSupport ? 1 : 0) + (s.site.rooms.some((r) => r.racks.some((k) => k.watchdog)) ? 1 : 0);

// In the order they are offered; three are open at a time.
export const GOALS: Goal[] = [
  { id: "first-contract", target: 1, reward: 1000, value: (s) => s.contracts.length },
  { id: "serve", target: 1, reward: 1000, value: (s) => complete(s).length },
  { id: "reply", target: 1, reward: 800, value: (s) => s.stats.goodReplies },
  { id: "sold-8", target: 8, reward: 2000, value: sold },
  { id: "clients-3", target: 3, reward: 2000, value: (s) => complete(s).length },
  { id: "gathered", target: 1, reward: 1500, value: (s) => (gathered(s) ? 1 : 0) },
  { id: "happy-end", target: 1, reward: 3000, value: (s) => s.stats.happyEnds },
  { id: "clean-day", target: 24, reward: 3000, value: (s) => Math.floor(s.stats.cleanMinutes / 60) },
  { id: "reputation-70", target: 70, reward: 4000, value: (s) => Math.floor(s.reputation) },
  { id: "automate", target: 1, reward: 3000, value: automations },
  { id: "compute", target: 5000, reward: 3000, value: (s) => Math.floor(s.stats.computeEarned) },
  { id: "sold-20", target: 20, reward: 5000, value: sold },
  { id: "cut-held", target: 1, reward: 4000, value: (s) => s.stats.cutsHeld },
  { id: "sold-40", target: 40, reward: 10000, value: sold },
];

export function activeGoals(state: GameState): Goal[] {
  return GOALS.filter((g) => !state.goalsDone.includes(g.id)).slice(0, 3);
}

export function stepGoals(state: GameState): void {
  const clean = state.contracts.length > 0 && state.contracts.every((c) => !c.late);
  state.stats.cleanMinutes = clean ? state.stats.cleanMinutes + 1 : 0;
  for (const g of activeGoals(state)) {
    if (g.value(state) < g.target) continue;
    state.goalsDone.push(g.id);
    state.cash += g.reward;
    pushLog(state, "goal-done", g.reward);
  }
}
