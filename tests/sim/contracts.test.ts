import { NET } from "../../src/data/network";
import { expect, test } from "vitest";
import { CONFIG } from "../../src/data/config";
import { CLIENT_TIERS, CONTRACTS } from "../../src/data/contracts";
import { UPGRADES } from "../../src/data/upgrades";
import { SATISFACTION } from "../../src/data/faults";
import { addServer, placeRack } from "../../src/sim/actions";
import {
  ensureOffer,
  graceOf,
  nextTier,
  contractStatus,
  makeOffer,
  netPerHour,
  offerEstimate,
  refuseOffer,
  signOffer,
  stepContracts,
} from "../../src/sim/contracts";
import { createGameState, type GameState, type Offer } from "../../src/sim/state";

function offer(s: GameState, o: Partial<Offer> = {}): Offer {
  const full: Offer = { id: s.nextId++, client: "test", kind: "web", count: 2, perHour: 30, days: 2, expiresAt: s.minute + 60, ...o };
  s.offers.push(full);
  return full;
}
const run = (s: GameState, n: number) => { for (let i = 0; i < n; i++) { s.minute++; stepContracts(s); } };

test("offers are drawn from the data, sized by reputation, and paid per server", () => {
  const s = createGameState(7);
  for (let i = 0; i < 50; i++) {
    const o = makeOffer(s);
    expect(o.tier).toBe("small"); // nothing bigger is open yet
    const [lo, hi] = CLIENT_TIERS.small.count[o.kind];
    expect(o.count).toBeGreaterThanOrEqual(lo);
    expect(o.count).toBeLessThanOrEqual(hi);
    expect(o.perHour).toBe(Math.round(o.count * CONTRACTS.perServerHour[o.kind] * (o.sla ? UPGRADES.sla.pay : 1) * (o.maxMs ? NET.demand.pay : 1)));
    expect(o.days).toBeGreaterThanOrEqual(CLIENT_TIERS.small.days[0]);
    expect(o.expiresAt).toBe(s.minute + CONTRACTS.replyMinutes);
  }
});

test("the same seed gives the same offers", () => {
  const a = createGameState(3), b = createGameState(3);
  expect(makeOffer(a)).toEqual(makeOffer(b));
});

test("offers keep coming, up to the max, and expire unanswered", () => {
  const s = createGameState(5);
  run(s, 3000);
  expect(s.offers.length).toBeGreaterThan(0);
  expect(s.offers.length).toBeLessThanOrEqual(CONTRACTS.maxOffers);
  for (const o of s.offers) expect(o.expiresAt).toBeGreaterThan(s.minute);
  expect(s.log.some((e) => e.code === "offer-new")).toBe(true);
});

test("the estimate tells power, missing servers, their cost, margin and payback", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web"); // one free web server already
  const e = offerEstimate(s, offer(s, { kind: "web", count: 3, perHour: 45 }));
  expect(e.kw).toBeCloseTo(3 * 0.35, 6);
  expect(e.missing).toBe(2);
  expect(e.buyCost).toBe(2 * 1200);
  expect(e.marginPerHour).toBeCloseTo(45 - 3 * 0.35 * CONFIG.kwhPrice, 6);
  expect(e.paybackHours).toBeCloseTo(2400 / e.marginPerHour, 6);
});

test("signing turns an offer into a contract and takes free servers of its kind", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  for (const k of ["web", "storage", "web", "web"] as const) addServer(s, room, 21, 21, k);
  const o = offer(s, { kind: "web", count: 2 });
  expect(signOffer(s, o.id)).toBe(true);
  expect(s.offers.map((x) => x.id)).not.toContain(o.id);
  const c = s.contracts[0]!;
  expect(c.endsAt).toBe(s.minute + o.days * 1440);
  expect(room.racks[0]!.servers.filter((x) => x.contractId === c.id)).toHaveLength(2);
  expect(room.racks[0]!.servers.find((x) => x.kind === "storage")!.contractId).toBeNull();
  expect(s.log.at(-1)!.code).toBe("contract-signed");
  expect(signOffer(s, o.id)).toBe(false);
});

test("refusing removes the offer", () => {
  const s = createGameState();
  const o = offer(s);
  refuseOffer(s, o.id);
  expect(s.offers).toHaveLength(0);
});

test("a served contract earns its rate and raises reputation", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  addServer(s, room, 21, 21, "web");
  signOffer(s, offer(s, { count: 2, perHour: 30 }).id);
  const cash = s.cash, rep = s.reputation;
  run(s, 60);
  expect(s.cash - cash).toBeCloseTo(30 * (1 + CONTRACTS.tidyBonus), 4); // both in one rack
  expect(s.reputation).toBeGreaterThan(rep);
  expect(contractStatus(s, s.contracts[0]!)).toMatchObject({ assigned: 2, hot: 0 });
});

test("servers bought after signing are picked up; missing ones cost penalties after the grace period", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  signOffer(s, offer(s, { count: 1, perHour: 15 }).id);
  const cash = s.cash, rep = s.reputation;
  run(s, graceOf(s.contracts[0]!));
  expect(s.cash).toBe(cash); // grace: nothing earned, nothing lost
  expect(s.reputation).toBe(rep);
  run(s, 60);
  expect(s.cash).toBeCloseTo(cash - 15 * CONTRACTS.penaltyRatio, 4);
  expect(s.reputation).toBeLessThan(rep);
  expect(s.contracts[0]!.late).toBe(true);
  expect(s.log.filter((e) => e.code === "contract-late")).toHaveLength(1);
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  run(s, 1);
  expect(contractStatus(s, s.contracts[0]!).assigned).toBe(1);
  expect(s.contracts[0]!.late).toBe(false);
});

test("a server in a throttled rack earns half", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  signOffer(s, offer(s, { count: 1, perHour: 60 }).id);
  room.racks[0]!.hot = true;
  const cash = s.cash;
  run(s, 60);
  expect(s.cash - cash).toBeCloseTo(60 * CONTRACTS.throttledRatio, 4);
});

test("an ended contract frees its servers and gives reputation", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  signOffer(s, offer(s, { count: 1, days: 2 }).id);
  const rep = s.reputation;
  run(s, 2 * 1440);
  expect(s.contracts).toHaveLength(0);
  expect(room.racks[0]!.servers[0]!.contractId).toBeNull();
  expect(s.reputation).toBeGreaterThan(rep + SATISFACTION.repHappy - 0.01);
  expect(s.log.some((e) => e.code === "contract-done")).toBe(true);
});

test("net per hour is revenue minus electricity and penalties", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  signOffer(s, offer(s, { count: 1, perHour: 15 }).id);
  expect(netPerHour(s)).toBeCloseTo(15 - 0.35 * CONFIG.kwhPrice, 6);
});

test("reputation stays between 0 and 100", () => {
  const s = createGameState();
  s.reputation = 0.5;
  signOffer(s, offer(s, { count: 4, perHour: 60, days: 7 }).id);
  run(s, 2000);
  expect(s.reputation).toBe(0);
});

test("signed contracts are numbered 1, 2, 3 for the player", () => {
  const s = createGameState();
  signOffer(s, offer(s).id);
  signOffer(s, offer(s).id);
  expect(s.contracts.map((c) => c.no)).toEqual([1, 2]);
});

test("an offer can be called in at once, small and cheap, only when none is waiting", () => {
  const s = createGameState();
  ensureOffer(s);
  ensureOffer(s);
  expect(s.offers).toHaveLength(1);
  expect(s.offers[0]).toMatchObject({ kind: "web", count: 2, perHour: 2 * CONTRACTS.perServerHour.web, expiresAt: s.minute + CONTRACTS.replyMinutes });
  expect(s.log.at(-1)).toMatchObject({ code: "offer-new", name: s.offers[0]!.client });
});

test("bigger clients open with the company's best count of servers, ask for more and pay more each", () => {
  const s = createGameState(11);
  s.reputation = 100;
  s.stats.peakSold = CLIENT_TIERS.global.unlock;
  const seen = new Map<string, number>();
  for (let i = 0; i < 400; i++) {
    const o = makeOffer(s);
    seen.set(o.tier!, (seen.get(o.tier!) ?? 0) + 1);
    const spec = CLIENT_TIERS[o.tier!];
    expect(o.count).toBeGreaterThanOrEqual(spec.count[o.kind][0]);
    expect(o.count).toBeLessThanOrEqual(spec.count[o.kind][1]);
    expect(spec.clients).toContain(o.client);
  }
  // the newest size comes most, small ones fade but remain
  expect(seen.get("global")!).toBeGreaterThan(seen.get("big")!);
  expect(seen.get("big")!).toBeGreaterThan(seen.get("small")!);
  expect(seen.get("small")!).toBeGreaterThan(0);
  expect(CLIENT_TIERS.global.pay).toBeGreaterThan(CLIENT_TIERS.big.pay);
  // a big contract gets more time to come online
  expect(graceOf({ count: 40 })).toBeGreaterThan(graceOf({ count: 2 }) + 3 * 60);
});

test("the best count of servers under contract is kept, and never goes down", () => {
  const s = createGameState(2);
  s.stats.peakSold = 20;
  stepContracts(s);
  expect(s.stats.peakSold).toBe(20);
  expect(nextTier(s)).toEqual({ tier: "big", need: CLIENT_TIERS.big.unlock, have: 20 });
});
