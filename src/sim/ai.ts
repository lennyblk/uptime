import { AI, type AiPrice } from "../data/ai";
import { CONTRACTS } from "../data/contracts";
import { NET } from "../data/network";
import type { Refusal } from "./actions";
import { powered } from "./events";
import { linkOf } from "./network";
import type { AiPlatform, GameState, Rack, Server } from "./state";
import { soldServers } from "./upgrades";

export function createAi(): AiPlatform {
  return { launched: false, since: 0, price: "mid", users: 0, level: 1, training: null, history: [], earned: 0 };
}

// A server serves the platform when it is free, healthy, in a platform rack that is plugged in.
export const serving = (rack: Rack, s: Server): boolean => !!rack.ai && s.contractId === null && !s.fault && linkOf(rack) !== null;

// Subscribers one rack can serve right now: heat and a full cable cut it as for a client.
export function rackAiCapacity(state: GameState, rack: Rack): number {
  if (!rack.ai || !powered(state)) return 0;
  const share = rack.hot ? CONTRACTS.throttledRatio : rack.slow ? NET.slowEarns : 1;
  let sum = 0;
  for (const s of rack.servers) if (serving(rack, s)) sum += AI.capacity[s.kind];
  return sum * share;
}

// What the platform can serve, less what training is taking.
export function aiCapacity(state: GameState): number {
  let sum = 0;
  for (const room of state.site.rooms) for (const rack of room.racks) sum += rackAiCapacity(state, rack);
  return state.ai.training ? sum * (1 - AI.trainingTakes) : sum;
}

// How many would subscribe at this price, model and reputation, given time.
export function aiDemand(state: GameState, price: AiPrice = state.ai.price): number {
  const ai = state.ai;
  if (!ai.launched) return 0;
  const days = Math.max(0, state.minute - ai.since) / 1440;
  const word = Math.min(AI.wordOfMouthMax, 1 + days * AI.wordOfMouthPerDay);
  const rep = Math.max(0.3, state.reputation / 100);
  return AI.baseDemand * word * rep * AI.price[price].pull * (1 + (ai.level - 1) * AI.levelPull);
}

export const perUserHour = (price: AiPrice): number => AI.price[price].month / AI.hoursPerMonth;

// € per hour: those served pay, those waiting do not.
export function aiPerHour(state: GameState): number {
  const ai = state.ai;
  if (!ai.launched) return 0;
  return Math.min(ai.users, aiCapacity(state)) * perUserHour(ai.price);
}

// How loaded the service is: above 1, people wait and leave.
export function aiLoad(state: GameState): number {
  const cap = aiCapacity(state);
  return cap > 0 ? state.ai.users / cap : state.ai.users > 0 ? Infinity : 0;
}

export function launchAi(state: GameState): Refusal | null {
  if (state.ai.launched) return null;
  if (soldServers(state) < AI.unlock) return "locked";
  if (state.cash < AI.launchPrice) return "cash";
  state.cash -= AI.launchPrice;
  state.ai.launched = true;
  state.ai.since = state.minute;
  return null;
}

export function setAiPrice(state: GameState, price: AiPrice): void {
  state.ai.price = price;
}

// Trains the next model version: costs money, and part of the capacity until done.
export function trainAi(state: GameState): Refusal | null {
  const ai = state.ai;
  const next = AI.levels[ai.level];
  if (!ai.launched || ai.training || !next) return null;
  if (state.cash < next.price) return "cash";
  state.cash -= next.price;
  ai.training = { level: ai.level + 1, until: state.minute + next.hours * 60 };
  return null;
}

// Gives a rack to the platform, or takes it back. A rack mines or serves the platform, not both.
export function setAi(rack: Rack, on: boolean): void {
  if (!on) {
    delete rack.ai;
    return;
  }
  rack.ai = true;
  delete rack.compute;
}

export function stepAi(state: GameState): void {
  const ai = state.ai;
  if (!ai.launched) return;
  if (ai.training && state.minute >= ai.training.until) {
    ai.level = ai.training.level;
    ai.training = null;
  }
  const cap = aiCapacity(state);
  const demand = aiDemand(state);
  const load = cap > 0 ? ai.users / cap : ai.users > 0 ? 2 : 0;
  if (load > 1) ai.users -= ai.users * Math.min(1, load - 1) * AI.overloadLeave;
  else if (ai.users < demand) ai.users += (demand - ai.users) * AI.joinRate;
  if (ai.users > demand) ai.users -= (ai.users - demand) * AI.leaveRate;
  ai.users = Math.max(0, ai.users);
  const earned = aiPerHour(state) / 60;
  state.cash += earned;
  ai.earned += earned;
  if (state.minute % 60 === 0) {
    ai.history.push({ users: Math.round(ai.users), perHour: Math.round(aiPerHour(state)), cap: Math.round(cap) });
    if (ai.history.length > AI.historyHours) ai.history.shift();
  }
}
