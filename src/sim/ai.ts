import { AI, AI_MARKETS, AI_NAME_HEADS, AI_NAME_TAILS, type AiKind, type AiPrice } from "../data/ai";
import { aiDemandBoost } from "./staff";
import { serverPerf } from "./parts";
import { CONTRACTS } from "../data/contracts";
import { COIN_IDS } from "../data/compute";
import { bestCoin, computeEstimate, setCompute } from "./compute";
import { NET } from "../data/network";
import type { Refusal } from "./actions";
import { powered } from "./events";
import { linkOf } from "./network";
import { random } from "./random";
import type { AiProduct, GameState, Rack, Server } from "./state";
import { soldServers } from "./upgrades";

// A server serves a product when it is free, healthy, in a rack given to it, plugged in.
export const serving = (rack: Rack, s: Server): boolean => rack.ai !== undefined && s.contractId === null && !s.fault && linkOf(rack) !== null;

export const productOf = (state: GameState, rack: Rack): AiProduct | undefined => (rack.ai === undefined ? undefined : state.ai.products.find((p) => p.id === rack.ai));

const racksOf = (state: GameState) => state.site.rooms.flatMap((r) => r.racks);

// Subscribers one rack can serve right now for its product: heat and a full cable cut it as for a client.
export function rackAiCapacity(state: GameState, rack: Rack, kind: AiKind | undefined = productOf(state, rack)?.kind): number {
  if (!kind || !powered(state)) return 0;
  const share = rack.hot ? CONTRACTS.throttledRatio : rack.slow ? NET.slowEarns : 1;
  let sum = 0;
  for (const s of rack.servers) if (s.contractId === null && !s.fault && linkOf(rack) !== null) sum += AI_MARKETS[kind].capacity[s.kind] * serverPerf(s);
  return sum * share;
}

// What a product can serve, less what training is taking.
export function aiCapacity(state: GameState, p: AiProduct): number {
  let sum = 0;
  for (const rack of racksOf(state)) if (rack.ai === p.id) sum += rackAiCapacity(state, rack, p.kind);
  return p.training ? sum * (1 - AI.trainingTakes) : sum;
}

// How many would subscribe at this price, model and reputation, given time.
export function aiDemand(state: GameState, p: AiProduct, price: AiPrice = p.price): number {
  const days = Math.max(0, state.minute - p.since) / 1440;
  const word = Math.min(AI.wordOfMouthMax, 1 + days * AI.wordOfMouthPerDay);
  const rep = Math.max(0.3, state.reputation / 100);
  return AI_MARKETS[p.kind].baseDemand * word * rep * AI.pull[price] * (1 + (p.level - 1) * AI.levelPull) * (1 + aiDemandBoost(state));
}

export const perUserHour = (kind: AiKind, price: AiPrice): number => AI_MARKETS[kind].month[price] / AI.hoursPerMonth;

// € per hour from one product: those served pay, those waiting do not.
export const productPerHour = (state: GameState, p: AiProduct): number => Math.min(p.users, aiCapacity(state, p)) * perUserHour(p.kind, p.price);

export function aiPerHour(state: GameState): number {
  return state.ai.products.reduce((sum, p) => sum + productPerHour(state, p), 0);
}

// How loaded a product is: above 1, people wait and leave.
export function aiLoad(state: GameState, p: AiProduct): number {
  const cap = aiCapacity(state, p);
  return cap > 0 ? p.users / cap : p.users > 0 ? Infinity : 0;
}

// A made-up tech name nobody else in the game uses yet.
function freshName(state: GameState): string {
  const taken = new Set(state.ai.products.map((p) => p.name));
  for (let i = 0; i < 50; i++) {
    const name = AI_NAME_HEADS[Math.floor(random(state) * AI_NAME_HEADS.length)]! + AI_NAME_TAILS[Math.floor(random(state) * AI_NAME_TAILS.length)]!;
    if (!taken.has(name)) return name;
  }
  return `${AI_NAME_HEADS[0]}${state.ai.products.length + 1}`;
}

export function canLaunch(state: GameState, kind: AiKind): Refusal | null {
  if (state.ai.products.some((p) => p.kind === kind)) return "locked";
  if (soldServers(state) < AI.unlock) return "locked";
  if (state.cash < AI_MARKETS[kind].launchPrice) return "cash";
  return null;
}

// Launches a service on a market not served yet; returns it, or why not.
export function launchAi(state: GameState, kind: AiKind): Refusal | AiProduct {
  const no = canLaunch(state, kind);
  if (no) return no;
  state.cash -= AI_MARKETS[kind].launchPrice;
  const p: AiProduct = { id: state.nextId++, kind, name: freshName(state), since: state.minute, price: "mid", users: 0, level: 1, training: null, history: [], earned: 0 };
  state.ai.products.push(p);
  return p;
}

export function setAiPrice(p: AiProduct, price: AiPrice): void {
  p.price = price;
}

// Trains the next model version: costs money, and part of the capacity until done.
export function trainAi(state: GameState, p: AiProduct): Refusal | null {
  const next = AI.levels[p.level];
  if (p.training || !next) return null;
  if (state.cash < next.price) return "cash";
  state.cash -= next.price;
  p.training = { level: p.level + 1, until: state.minute + next.hours * 60 };
  return null;
}

// Gives a rack to a product, or takes it back. A rack mines or serves one product, never both.
export function setAi(rack: Rack, productId: number | null): void {
  if (productId === null) {
    delete rack.ai;
    return;
  }
  rack.ai = productId;
  delete rack.compute;
}

function stepProduct(state: GameState, p: AiProduct): void {
  if (p.training && state.minute >= p.training.until) {
    p.level = p.training.level;
    p.training = null;
  }
  const cap = aiCapacity(state, p);
  const demand = aiDemand(state, p);
  const load = cap > 0 ? p.users / cap : p.users > 0 ? 2 : 0;
  if (load > 1) p.users -= p.users * Math.min(1, load - 1) * AI.overloadLeave;
  else if (p.users < demand) p.users += (demand - p.users) * AI.joinRate;
  if (p.users > demand) p.users -= (p.users - demand) * AI.leaveRate;
  p.users = Math.max(0, p.users);
  const earned = productPerHour(state, p) / 60;
  state.cash += earned;
  p.earned += earned;
  if (state.minute % 60 === 0) {
    p.history.push({ users: Math.round(p.users), perHour: Math.round(productPerHour(state, p)), cap: Math.round(cap) });
    if (p.history.length > AI.historyHours) p.history.shift();
  }
}

export function stepAi(state: GameState): void {
  for (const p of state.ai.products) stepProduct(state, p);
}

// A plan for the racks with free servers: each service gets seats for its
// market and a margin, from the racks that serve it best, as long as that pays
// more than mining them; every other rack mines. Racks under contract only,
// or unplugged, are left alone.
export const AUTO_MARGIN = 1.15;
export function autoAssign(state: GameState): { rackId: number; productId: number | null }[] {
  const products = state.ai.products;
  const racks = racksOf(state).filter((r) => linkOf(r) !== null && r.servers.some((s) => s.contractId === null));
  const need = new Map(products.map((p) => [p.id, aiDemand(state, p) * AUTO_MARGIN * (p.training ? 1 / (1 - AI.trainingTakes) : 1)]));
  const plan = new Map<number, number | null>(racks.map((r) => [r.id, null]));
  const value = (r: Rack, p: AiProduct) => Math.min(rackAiCapacity(state, r, p.kind), need.get(p.id)!) * perUserHour(p.kind, p.price);
  // biggest racks first, so a few racks do the work
  const left = [...racks];
  while (left.length > 0) {
    let best: { i: number; p: AiProduct; v: number } | null = null;
    left.forEach((r, i) => {
      for (const p of products) {
        const v = value(r, p);
        if (v > 0 && (!best || v > best.v)) best = { i, p, v };
      }
    });
    if (!best) break;
    const { i, p, v } = best as { i: number; p: AiProduct; v: number };
    const r = left[i]!;
    left.splice(i, 1);
    if (v <= mineValue(state, r)) continue;
    plan.set(r.id, p.id);
    need.set(p.id, need.get(p.id)! - rackAiCapacity(state, r, p.kind));
  }
  return racks.map((r) => ({ rackId: r.id, productId: plan.get(r.id) ?? null }));
}

// What a rack would earn mining its best coin, to weigh against serving.
function mineValue(state: GameState, r: Rack): number {
  return Math.max(0, ...COIN_IDS.map((id) => computeEstimate(state, r, id)));
}

// Carries out a plan: racks for a service serve it, the others mine their best coin.
export function applyAiPlan(state: GameState, plan: { rackId: number; productId: number | null }[]): void {
  const racks = racksOf(state);
  for (const { rackId, productId } of plan) {
    const r = racks.find((x) => x.id === rackId);
    if (!r) continue;
    if (productId !== null) setAi(r, productId);
    else if (!r.compute) { setAi(r, null); setCompute(state, r, true, bestCoin(state, r)); }
  }
}
