import { expect, test } from "vitest";
import { COMPUTE } from "../../src/data/compute";
import { CONTRACTS } from "../../src/data/contracts";
import { NET } from "../../src/data/network";
import { computePerHour, rackComputePerHour, setCompute, stepCompute, stepMarket } from "../../src/sim/compute";
import { hasSpare, netPerHour, offerEstimate, signOffer, stepContracts } from "../../src/sim/contracts";
import { stepFaults } from "../../src/sim/faults";
import { rackGbps } from "../../src/sim/network";
import { createGameState, type GameState, type Rack } from "../../src/sim/state";
import type { ServerKind } from "../../src/data/equipment";

function rack(s: GameState, kinds: ServerKind[], compute = true): Rack {
  const r: Rack = { id: s.nextId++, no: 1, x: 10, y: 10, hot: false, link: 0, servers: kinds.map((kind) => ({ id: s.nextId++, kind, contractId: null })) };
  if (compute) r.compute = true;
  s.site.rooms[0]!.racks.push(r);
  return r;
}

test("mining never pays more than 80 % of what a client pays", () => {
  for (const kind of ["web", "storage", "gpu"] as const) {
    expect(COMPUTE.yieldPerHour[kind] * COMPUTE.market.max).toBeLessThanOrEqual(CONTRACTS.perServerHour[kind] * 0.8 + 1e-9);
  }
});

test("the market wanders, pulled back to normal, within its bounds, the same for the same seed", () => {
  const a = createGameState(4), b = createGameState(4);
  let lo = 1, hi = 1;
  for (let i = 0; i < 20000; i++) {
    stepMarket(a);
    stepMarket(b);
    lo = Math.min(lo, a.market.price);
    hi = Math.max(hi, a.market.price);
  }
  expect(lo).toBeGreaterThanOrEqual(COMPUTE.market.min);
  expect(hi).toBeLessThanOrEqual(COMPUTE.market.max);
  expect(hi - lo).toBeGreaterThan(0.2); // it does move
  expect(b.market).toEqual(a.market);
});

test("a mining rack's free servers earn by the price; others, unplugged or broken ones do not", () => {
  const s = createGameState();
  const r = rack(s, ["web", "web", "storage"]);
  s.market.price = 1.2;
  const full = (2 * COMPUTE.yieldPerHour.web + COMPUTE.yieldPerHour.storage) * 1.2;
  expect(rackComputePerHour(s, r)).toBeCloseTo(full, 9);
  r.servers[0]!.fault = { kind: "freeze", since: 0, until: null };
  expect(rackComputePerHour(s, r)).toBeCloseTo(full - COMPUTE.yieldPerHour.web * 1.2, 9);
  r.servers[0]!.contractId = 999;
  delete r.servers[0]!.fault;
  expect(rackComputePerHour(s, r)).toBeCloseTo(full - COMPUTE.yieldPerHour.web * 1.2, 9); // a client's server is not mining
  r.link = null;
  expect(rackComputePerHour(s, r)).toBe(0);
  r.link = 0;
  setCompute(r, false);
  expect(rackComputePerHour(s, r)).toBe(0);
});

test("heat and a full cable cut mining as they cut a client's pay", () => {
  const s = createGameState();
  const r = rack(s, ["gpu"]);
  s.market.price = 1;
  r.hot = true;
  expect(rackComputePerHour(s, r)).toBeCloseTo(COMPUTE.yieldPerHour.gpu * CONTRACTS.throttledRatio, 9);
  r.hot = false;
  r.slow = true;
  expect(rackComputePerHour(s, r)).toBeCloseTo(COMPUTE.yieldPerHour.gpu * NET.slowEarns, 9);
});

test("mining is paid every minute, counted for the goal and in the hourly figure", () => {
  const s = createGameState();
  rack(s, ["gpu"]);
  const before = s.cash;
  const perHour = netPerHour(s);
  stepCompute(s);
  const earned = (COMPUTE.yieldPerHour.gpu * s.market.price) / 60;
  expect(s.cash - before).toBeCloseTo(earned, 9);
  expect(s.stats.computeEarned).toBeCloseTo(earned, 9);
  expect(computePerHour(s)).toBeGreaterThan(0);
  expect(netPerHour(s) - perHour).toBeCloseTo(computePerHour(s) - COMPUTE.yieldPerHour.gpu, 6); // only the price moved
});

test("contracts never take a mining rack's servers, nor count them as free or as spares", () => {
  const s = createGameState();
  const miner = rack(s, ["web", "web", "web"]);
  s.offers.push({ id: s.nextId++, client: "x", kind: "web", count: 2, perHour: 44, days: 2, expiresAt: s.minute + 60 });
  expect(offerEstimate(s, s.offers[0]!).missing).toBe(2);
  expect(hasSpare(s, "web")).toBe(false);
  signOffer(s, s.offers[0]!.id);
  expect(miner.servers.every((x) => x.contractId === null)).toBe(true);
  setCompute(miner, false);
  s.minute++;
  stepContracts(s);
  expect(miner.servers.filter((x) => x.contractId !== null)).toHaveLength(2);
});

test("mining servers load their rack's cable", () => {
  const s = createGameState();
  const r = rack(s, ["web", "storage"]);
  expect(rackGbps(r)).toBeCloseTo(NET.gbps.web + NET.gbps.storage, 9);
  setCompute(r, false);
  expect(rackGbps(r)).toBe(0);
});

test("mining servers break down, at half the rate, and free servers elsewhere never do", () => {
  const s = createGameState(9);
  const miner = rack(s, Array(8).fill("web"));
  const idle = rack(s, Array(8).fill("web"), false);
  let broke = 0;
  for (let i = 0; i < 200000; i++) {
    s.minute++;
    stepFaults(s);
    for (const x of miner.servers) if (x.fault) { broke++; delete x.fault; }
  }
  expect(idle.servers.every((x) => !x.fault)).toBe(true);
  // 8 servers × 200000 / 60 hours × (1/200 + 1/800) × 0.5, with the fleet factor
  const expected = ((8 * 200000) / 60) * (1 / 200 + 1 / 800) * COMPUTE.faultFactor * 1.08;
  expect(broke).toBeGreaterThan(expected * 0.7);
  expect(broke).toBeLessThan(expected * 1.3);
});
