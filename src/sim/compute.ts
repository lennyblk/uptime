import { CONTRACTS } from "../data/contracts";
import { COMPUTE } from "../data/compute";
import { NET } from "../data/network";
import { powered } from "./events";
import { linkOf } from "./network";
import { random } from "./random";
import type { GameState, Rack, Server } from "./state";

// A server works for the market when it is free, healthy, in a compute rack
// that is plugged in. Its rack's heat and cable cut its pay as for a client.
export const computing = (rack: Rack, s: Server): boolean => !!rack.compute && s.contractId === null && !s.fault && linkOf(rack) !== null;

// What one rack makes from compute right now, € per hour.
export function rackComputePerHour(state: GameState, rack: Rack, price = state.market.price): number {
  if (!rack.compute || !powered(state)) return 0;
  const share = rack.hot ? CONTRACTS.throttledRatio : rack.slow ? NET.slowEarns : 1;
  let sum = 0;
  for (const s of rack.servers) if (computing(rack, s)) sum += COMPUTE.yieldPerHour[s.kind];
  return sum * price * share;
}

// What a rack would make as a compute rack, at the current price: shown
// before the player switches it.
export const computeEstimate = (state: GameState, rack: Rack): number => rackComputePerHour(state, { ...rack, compute: true });

export function computePerHour(state: GameState): number {
  let sum = 0;
  for (const room of state.site.rooms) for (const rack of room.racks) sum += rackComputePerHour(state, rack);
  return sum;
}

// One minute of the market: a random walk pulled back towards 1, kept in bounds.
export function stepMarket(state: GameState): void {
  const m = COMPUTE.market;
  const before = state.market.price;
  const next = before + (m.start - before) * m.pull + (random(state) * 2 - 1) * m.step;
  state.market.price = Math.min(m.max, Math.max(m.min, next));
  state.market.trend = state.market.trend * m.trendKeep + (state.market.price - before) * (1 - m.trendKeep);
}

export function stepCompute(state: GameState): void {
  stepMarket(state);
  const earned = computePerHour(state) / 60;
  state.cash += earned;
  state.stats.computeEarned += earned;
}

// Turns a rack into a compute rack or back. Free, at any time.
export function setCompute(rack: Rack, on: boolean): void {
  if (on) rack.compute = true;
  else delete rack.compute;
}
