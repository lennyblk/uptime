import { marketingPay, offerBoost, siteLevel, staffPerHour } from "./staff";
import { STAFF } from "../data/staff";
import { soldServers } from "./upgrades";
import { kwOf, priceOf, serverPerf } from "./parts";
import { aiPerHour } from "./ai";
import { CONFIG } from "../data/config";
import { CLIENT_TIERS, CONTRACTS, TIERS, type Tier } from "../data/contracts";
import { FAULTS, SATISFACTION } from "../data/faults";
import { RACK, SERVERS, type ServerKind } from "../data/equipment";
import { UPGRADES } from "../data/upgrades";
import { RENT, EVENTS } from "../data/events";
import { NET } from "../data/network";
import { computePerHour } from "./compute";
import { powered, running, silencedSince } from "./events";
import { latencyMs, linkOf } from "./network";
import { pushLog } from "./log";
import { random } from "./random";
import { usedKw } from "./power";
import { upkeepPerHour } from "./upgrades";
import { changeRep } from "./reputation";
import type { Contract, GameState, Offer, Rack, Server } from "./state";

const DAY = 1440;
const KINDS: ServerKind[] = ["web", "storage", "gpu"];

export { random };

const pick = <T>(state: GameState, list: readonly T[]): T => list[Math.floor(random(state) * list.length)]!;

// The client sizes open to the company: those its best count of servers
// under contract has reached.
export const openTiers = (state: GameState): Tier[] => TIERS.filter((t) => state.stats.peakSold >= CLIENT_TIERS[t].unlock);

// The next size to reach, if any, and how far the company is from it.
export function nextTier(state: GameState): { tier: Tier; need: number; have: number } | null {
  const t = TIERS.find((x) => state.stats.peakSold < CLIENT_TIERS[x].unlock);
  return t ? { tier: t, need: CLIENT_TIERS[t].unlock, have: state.stats.peakSold } : null;
}

// Mostly the biggest clients open: the newest size weighs most, small ones fade.
function drawTier(state: GameState): Tier {
  const open = openTiers(state);
  const weights = open.map((_, i) => (i + 1) ** 2);
  let r = random(state) * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < open.length; i++) if ((r -= weights[i]!) < 0) return open[i]!;
  return open[open.length - 1]!;
}

// After signing, time to bring the servers online: more for big contracts.
export const graceOf = (c: { count: number }): number => CONTRACTS.graceMinutes + c.count * CONTRACTS.gracePerServer;
export const inGraceOf = (state: GameState, c: { signedAt: number; count: number }): boolean => state.minute <= c.signedAt + graceOf(c);

// A new offer; better reputation brings bigger contracts within a client size.
export function makeOffer(state: GameState): Offer {
  const tier = drawTier(state);
  const spec = CLIENT_TIERS[tier];
  const kind = pick(state, KINDS);
  const [lo, hi] = spec.count[kind];
  const top = lo + Math.round(((hi - lo) * state.reputation) / 100);
  const count = lo + Math.floor(random(state) * (top - lo + 1));
  const [d0, d1] = spec.days;
  const id = state.nextId++;
  const client = pick(state, spec.clients);
  const days = d0 + Math.floor(random(state) * (d1 - d0 + 1));
  const sla = random(state) < spec.sla;
  const { chance, maxMs: [m0, m1], pay } = NET.demand;
  const fast = kind === "web" && random(state) < chance;
  const perHour = Math.round(count * CONTRACTS.perServerHour[kind] * spec.pay * (1 + marketingPay(state)) * (sla ? UPGRADES.sla.pay : 1) * (fast ? pay : 1));
  const offer: Offer = { id, client, kind, count, perHour, days, expiresAt: state.minute + CONTRACTS.replyMinutes, sla, tier };
  if (fast) offer.maxMs = m0 + Math.floor(random(state) * (m1 - m0 + 1));
  return offer;
}

function addOffer(state: GameState, o: Offer): void {
  state.offers.push(o);
  pushLog(state, "offer-new", o.id, o.client);
}

// Makes sure an offer is waiting, for the tutorial: a small web one.
export function ensureOffer(state: GameState): void {
  if (state.offers.length > 0) return;
  const count = 2;
  addOffer(state, { ...makeOffer(state), kind: "web", count, perHour: count * CONTRACTS.perServerHour.web, sla: false, maxMs: undefined });
}

const roomOf = (state: GameState, rack: Rack) => state.site.rooms.find((r) => r.racks.includes(rack))!;

function allServers(state: GameState): { server: Server; rack: Rack }[] {
  const out: { server: Server; rack: Rack }[] = [];
  for (const room of state.site.rooms) for (const rack of room.racks) for (const server of rack.servers) out.push({ server, rack });
  return out;
}

type Placed = { server: Server; rack: Rack };

// Every server under contract, by contract id: one pass over the site instead
// of one per contract, which grew with the square of the site.
export function serversByContract(state: GameState): Map<number, Placed[]> {
  const out = new Map<number, Placed[]>();
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      for (const server of rack.servers) {
        if (server.contractId === null) continue;
        const list = out.get(server.contractId);
        if (list) list.push({ server, rack });
        else out.set(server.contractId, [{ server, rack }]);
      }
    }
  }
  return out;
}

const serversOf = (state: GameState, c: Contract): Placed[] => serversByContract(state).get(c.id) ?? [];

export interface Estimate {
  kw: number; // power (and heat) the servers add
  missing: number; // servers to buy, after using the free ones
  buyCost: number;
  marginPerHour: number; // what it pays minus the servers' electricity
  paybackHours: number | null; // time to earn back buyCost, null if nothing to buy
}

export function offerEstimate(state: GameState, o: Offer): Estimate {
  const parts = state.shop[o.kind];
  const free = allServers(state).filter((x) => x.server.kind === o.kind && x.server.contractId === null && !x.rack.compute && !x.rack.ai).length;
  const stocked = state.stock.filter((d) => d.kind === o.kind && d.contractId === null).length;
  const missing = Math.max(0, o.count - free - stocked);
  const kw = o.count * kwOf(o.kind, parts);
  const marginPerHour = o.perHour - kw * CONFIG.kwhPrice;
  const buyCost = missing * priceOf(o.kind, parts);
  return { kw, missing, buyCost, marginPerHour, paybackHours: buyCost > 0 && marginPerHour > 0 ? buyCost / marginPerHour : null };
}

// Gives each contract free servers of its kind until it has what it asked for.
function assign(state: GameState): void {
  const servers = allServers(state);
  // an assignment only ever hands free servers to the contract being served,
  // so what the others hold is still right when their turn comes
  const owned = serversByContract(state);
  for (const c of state.contracts) {
    const mine = owned.get(c.id) ?? [];
    let have = mine.length;
    if (have >= c.count) continue;
    // tidy first: racks already holding the contract, then those with the most free of its kind
    const free = new Map<Rack, number>();
    for (const x of servers) if (x.server.kind === c.kind && x.server.contractId === null && !x.rack.compute && !x.rack.ai && linkOf(x.rack) !== null) free.set(x.rack, (free.get(x.rack) ?? 0) + 1);
    const rank = (r: Rack) => (mine.some((m) => m.rack === r) ? 100 : 0) + (free.get(r) ?? 0);
    for (const x of [...servers].sort((a, b) => rank(b.rack) - rank(a.rack))) {
      if (have >= c.count) break;
      if (x.server.kind === c.kind && x.server.contractId === null && !x.rack.compute && !x.rack.ai && linkOf(x.rack) !== null) {
        x.server.contractId = c.id;
        have++;
      }
    }
  }
}

export function signOffer(state: GameState, id: number): boolean {
  const i = state.offers.findIndex((o) => o.id === id);
  if (i < 0) return false;
  const [o] = state.offers.splice(i, 1);
  const { expiresAt: _, ...rest } = o!;
  state.contracts.push({ ...rest, no: state.nextContractNo++, signedAt: state.minute, endsAt: state.minute + o!.days * DAY, late: false, satisfaction: SATISFACTION.start });
  assign(state);
  pushLog(state, "contract-signed", o!.id, o!.client);
  return true;
}

export function refuseOffer(state: GameState, id: number): void {
  state.offers = state.offers.filter((o) => o.id !== id);
}

export interface ContractStatus {
  assigned: number;
  down: number; // assigned servers broken down or rebooting
  tidy: boolean; // gathered in as few racks as its servers need
  overdue: number; // down for longer than the client tolerates
  hot: number; // working servers in a throttled rack
  slow: number; // working servers answering slowly (network saturated), hot ones apart
  perHourNow: number; // what it pays at the moment
  penaltyPerHour: number;
}

// Gathered: every server is there, in no more racks than their size calls for.
export function isTidy(state: GameState, c: Contract, mine = serversOf(state, c)): boolean {
  return mine.length === c.count && new Set(mine.map((x) => x.rack.id)).size <= Math.ceil((c.count * SERVERS[c.kind].u) / RACK.u);
}

// mine: the contract's servers, when the caller already has them.
export function contractStatus(state: GameState, c: Contract, mine = serversOf(state, c)): ContractStatus {
  const silenced = silencedSince(state, c.id); // a power cut or an attack
  const plugged = (x: { rack: Rack }) => linkOf(x.rack) !== null;
  const working = silenced === null ? mine.filter((x) => !x.server.fault && plugged(x)) : [];
  // a move is a planned pause: it earns nothing but upsets nobody
  const broken = silenced === null ? mine.filter((x) => x.server.fault && x.server.fault.kind !== "move" && x.server.fault.kind !== "swap" && x.server.fault.kind !== "install") : mine;
  const unplugged = silenced === null ? mine.filter((x) => !x.server.fault && !plugged(x)) : [];
  const tolerance = c.sla ? UPGRADES.sla.toleranceMinutes : FAULTS.toleranceMinutes;
  const overdue = broken.filter((x) => state.minute - (silenced ?? x.server.fault!.since) > tolerance).length;
  const down = [...broken, ...unplugged];
  const hot = working.filter((x) => x.rack.hot).length;
  // too slow: a saturated cable, or further than the client accepts
  const late = (x: { server: Server; rack: Rack }) =>
    x.rack.slow || (c.maxMs !== undefined && latencyMs(roomOf(state, x.rack), x.rack, x.server.id) > c.maxMs);
  const slow = working.filter((x) => !x.rack.hot && late(x)).length;
  const per = c.perHour / c.count;
  const inGrace = inGraceOf(state, c);
  const missing = inGrace ? 0 : c.count - mine.length;
  const tidy = isTidy(state, c, mine);
  const bonus = tidy && c.count > 1 ? 1 + CONTRACTS.tidyBonus : 1;
  return {
    assigned: mine.length,
    down: down.length,
    tidy,
    overdue,
    hot,
    slow,
    perHourNow: per * working.reduce((sum, x) => sum + serverPerf(x.server) * (x.rack.hot ? CONTRACTS.throttledRatio : late(x) ? NET.slowEarns : 1), 0) * bonus,
    penaltyPerHour: (missing + overdue) * per * (c.sla ? UPGRADES.sla.penaltyRatio : CONTRACTS.penaltyRatio),
  };
}

// Frees a contract's servers and drops it.
function close(state: GameState, c: Contract, mine = serversOf(state, c)): void {
  for (const x of mine) x.server.contractId = null;
  state.contracts.splice(state.contracts.indexOf(c), 1);
}

// What the site makes per hour right now: contract revenue minus electricity and penalties.
export function rentPerHour(state: GameState): number {
  if (state.minute < CONFIG.startMinute + RENT.freeMinutes) return 0;
  const racks = state.site.rooms.reduce((n, room) => n + room.racks.length, 0);
  return RENT.perHour + racks * RENT.perRackHour;
}

// A spare for a traffic spike: a free server of the kind, installed and working.
export function hasSpare(state: GameState, kind: ServerKind): boolean {
  return allServers(state).some((x) => x.server.kind === kind && x.server.contractId === null && !x.rack.compute && !x.rack.ai && !x.server.fault);
}

// Asks for more money. A good reputation helps; a refusal
// loses the offer and costs some of it.
export function haggle(state: GameState, id: number): void {
  const o = state.offers.find((x) => x.id === id);
  if (!o || o.negotiated) return;
  const { base, perReputation, raise } = CONTRACTS.haggle;
  if (random(state) < base + (perReputation * state.reputation) / 100 + siteLevel(state) * STAFF.site.haggle) {
    o.perHour = Math.round(o.perHour * raise);
    o.negotiated = true;
  } else {
    refuseOffer(state, id);
    changeRep(state, CONTRACTS.haggle.repRefused, "haggle", o.client);
    pushLog(state, "offer-gone", o.id, o.client);
  }
}

// Where the money comes from and goes, per hour, right now.
export interface MoneyFlow {
  clients: number;
  mining: number;
  penalties: number;
  elec: number;
  rent: number;
  staff: number;
  upkeep: number; // automation, staff excluded
  ai: number; // the player's AI platform
}
export function moneyPerHour(state: GameState): MoneyFlow {
  const staff = staffPerHour(state);
  const flow: MoneyFlow = {
    clients: 0,
    mining: computePerHour(state),
    penalties: 0,
    elec: powered(state) ? usedKw(state.site) * CONFIG.kwhPrice : 0,
    rent: rentPerHour(state),
    staff,
    upkeep: upkeepPerHour(state) - staff,
    ai: aiPerHour(state),
  };
  const owned = serversByContract(state);
  for (const c of state.contracts) {
    const st = contractStatus(state, c, owned.get(c.id) ?? []);
    flow.clients += st.perHourNow;
    flow.penalties += st.penaltyPerHour;
  }
  return flow;
}

export function netPerHour(state: GameState): number {
  const f = moneyPerHour(state);
  return f.clients + f.mining + f.ai - f.penalties - f.elec - f.rent - f.staff - f.upkeep;
}

// One game minute of business: offers come and go, contracts earn, pay
// penalties and move reputation, and ended ones free their servers.
export function stepContracts(state: GameState): void {
  state.offers = state.offers.filter((o) => o.expiresAt > state.minute);
  const chance = ((0.5 + state.reputation / 100) * (1 + offerBoost(state))) / CONTRACTS.offerEveryMinutes;
  if (state.offers.length < CONTRACTS.maxOffers && random(state) < chance) {
    addOffer(state, makeOffer(state));
  }

  assign(state);
  const sold = soldServers(state);
  if (sold > state.stats.peakSold) state.stats.peakSold = sold;
  state.cash -= rentPerHour(state) / 60;
  const R = CONTRACTS.rep;
  const S = SATISFACTION;
  // closing a contract frees only its own servers: the others' lists stay right
  const owned = serversByContract(state);
  for (const c of [...state.contracts]) {
    const mine = owned.get(c.id) ?? [];
    const st = contractStatus(state, c, mine);
    const inGrace = inGraceOf(state, c);
    const missing = inGrace ? 0 : c.count - st.assigned;
    state.cash += (st.perHourNow - st.penaltyPerHour) / 60;
    const late = st.penaltyPerHour > 0;
    if (late && !c.late) pushLog(state, missing > 0 ? "contract-late" : "contract-down", c.id, c.client);
    c.late = late;

    // a traffic spike: a spare absorbs it and is paid for, without one it hurts
    const spiking = running(state, "spike") && state.event!.contractId === c.id;
    const absorbed = spiking && hasSpare(state, c.kind);
    if (absorbed) {
      state.cash += ((c.perHour / c.count) * EVENTS.spike.spareShare) / 60;
      c.satisfaction = Math.min(100, c.satisfaction + EVENTS.spike.mood / 60);
    } else if (spiking) c.satisfaction += EVENTS.spike.moodShort / 60;
    const good = st.assigned === c.count && st.down === 0 && st.hot === 0 && st.slow === 0 && !(spiking && !absorbed);
    const mood = good
      ? S.perGoodHour
      : (missing * S.perMissingHour + st.down * S.perDownHour + st.hot * S.perHotHour + st.slow * S.perSlowHour) / c.count;
    c.satisfaction = Math.max(0, Math.min(100, c.satisfaction + mood / 60));
    const share = (servers: number, perHour: number) => (servers / c.count) * (perHour / 60);
    changeRep(state, share(st.hot, R.perHotHour), "hot", c.client);
    changeRep(state, share(st.slow, R.perSlowHour), "slow", c.client);
    changeRep(state, share(missing, R.perMissingHour), "missing", c.client);
    changeRep(state, share(st.overdue, R.perOverdueHour), "down", c.client);
    // an outage counts against the client's opinion at once, and is shown as such
    if (st.overdue === 0) changeRep(state, share(st.down, R.perDownHour), "down", c.client);
    if (good) changeRep(state, R.perHealthyContractHour / 60, "good", c.client);

    if (c.satisfaction < S.leaveBelow) {
      close(state, c, mine);
      state.cash -= c.perHour * CONTRACTS.breachHours;
      changeRep(state, S.repLeft, "lost", c.client);
      pushLog(state, "contract-lost", c.perHour * CONTRACTS.breachHours, c.client);
    } else if (state.minute >= c.endsAt) {
      close(state, c, mine);
      const rep = c.satisfaction >= S.happy ? S.repHappy : c.satisfaction >= S.unhappy ? S.repOk : S.repUnhappy;
      changeRep(state, rep, rep > 0 ? "done" : "done-bad", c.client);
      if (c.satisfaction >= S.happy) state.stats.happyEnds += 1;
      pushLog(state, "contract-done", c.id, c.client);
    }
  }
}
