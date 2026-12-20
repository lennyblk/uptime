import { expect, test } from "vitest";
import { COIN_IDS, COINS, COMPUTE } from "../../src/data/compute";
import { CONTRACTS } from "../../src/data/contracts";
import { NET } from "../../src/data/network";
import { bestCoin, computeEstimate, computePerHour, rackComputePerHour, setCompute, stepCompute } from "../../src/sim/compute";
import { createMarket, groupCandles, stepMarket } from "../../src/sim/market";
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

test("no coin ever pays a server more than 80 % of what a client pays", () => {
  for (const id of COIN_IDS) {
    for (const kind of ["web", "storage", "gpu"] as const) {
      expect(COINS[id].yieldPerHour[kind] * COINS[id].max, `${id} ${kind}`).toBeLessThanOrEqual(CONTRACTS.perServerHour[kind] * 0.8 + 1e-9);
    }
  }
});

test("a new game starts with a week of hourly candles for every coin", () => {
  const s = createGameState(5);
  for (const id of COIN_IDS) {
    expect(s.market.coins[id].candles).toHaveLength(COMPUTE.seedHours);
    for (const c of s.market.coins[id].candles) {
      expect(c.h).toBeGreaterThanOrEqual(Math.max(c.o, c.c));
      expect(c.l).toBeLessThanOrEqual(Math.min(c.o, c.c));
    }
  }
  expect(createGameState(5).market).toEqual(s.market);
});

test("prices wander within each coin's bounds, keep two weeks of candles, and never touch the game's own random numbers", () => {
  const m = createMarket(4);
  const lo: Record<string, number> = {}, hi: Record<string, number> = {};
  for (let minute = 1; minute <= 30 * 1440; minute++) {
    stepMarket(m, minute);
    for (const id of COIN_IDS) {
      lo[id] = Math.min(lo[id] ?? 9, m.coins[id].price);
      hi[id] = Math.max(hi[id] ?? 0, m.coins[id].price);
    }
  }
  for (const id of COIN_IDS) {
    expect(lo[id]).toBeGreaterThanOrEqual(COINS[id].min);
    expect(hi[id]).toBeLessThanOrEqual(COINS[id].max);
    expect(hi[id]! - lo[id]!).toBeGreaterThan(0.15);
    expect(m.coins[id].candles).toHaveLength(COMPUTE.historyHours);
  }
  // the wild coin moves more than the steady one
  expect(hi.nbx! - lo.nbx!).toBeGreaterThan(hi.vlt! - lo.vlt!);
  const s = createGameState(8);
  const rng = s.rng;
  for (let i = 0; i < 100; i++) { s.minute++; stepCompute(s); }
  expect(s.rng).toBe(rng);
});

test("candles group into 4 h and daily ones, the newest group being the open one", () => {
  const hourly = Array.from({ length: 10 }, (_, i) => ({ o: i, h: i + 0.5, l: i - 0.5, c: i + 0.2 }));
  const four = groupCandles(hourly, 4);
  expect(four).toHaveLength(3);
  expect(four[0]).toEqual({ o: 0, h: 1.5, l: -0.5, c: 1.2 }); // the first two hours
  expect(four[2]).toEqual({ o: 6, h: 9.5, l: 5.5, c: 9.2 });
  expect(groupCandles(hourly, 1)).toEqual(hourly);
});

test("a mining rack's free servers earn by its coin's price; others, unplugged or broken ones do not", () => {
  const s = createGameState();
  const r = rack(s, ["web", "web", "storage"]);
  r.coin = "vlt";
  s.market.coins.vlt.price = 1.2;
  const y = COINS.vlt.yieldPerHour;
  const full = (2 * y.web + y.storage) * 1.2;
  expect(rackComputePerHour(s, r)).toBeCloseTo(full, 9);
  r.servers[0]!.fault = { kind: "freeze", since: 0, until: null };
  expect(rackComputePerHour(s, r)).toBeCloseTo(full - y.web * 1.2, 9);
  r.servers[0]!.contractId = 999;
  delete r.servers[0]!.fault;
  expect(rackComputePerHour(s, r)).toBeCloseTo(full - y.web * 1.2, 9); // a client's server is not mining
  r.link = null;
  expect(rackComputePerHour(s, r)).toBe(0);
  r.link = 0;
  setCompute(s, r, false);
  expect(rackComputePerHour(s, r)).toBe(0);
});

test("a rack starts mining the coin that pays it most, unless told which", () => {
  const s = createGameState();
  for (const id of COIN_IDS) s.market.coins[id].price = 1;
  const gpus = rack(s, ["gpu"], false);
  const disks = rack(s, ["storage", "storage"], false);
  const webs = rack(s, ["web", "web"], false);
  expect(bestCoin(s, gpus)).toBe("nbx");
  expect(bestCoin(s, disks)).toBe("frt");
  expect(bestCoin(s, webs)).toBe("vlt");
  setCompute(s, gpus, true);
  expect(gpus.coin).toBe("nbx");
  setCompute(s, webs, true, "frt");
  expect(webs.coin).toBe("frt");
  expect(computeEstimate(s, disks, "frt")).toBeCloseTo(2 * COINS.frt.yieldPerHour.storage, 9);
});

test("heat and a full cable cut mining as they cut a client's pay", () => {
  const s = createGameState();
  const r = rack(s, ["gpu"]);
  r.coin = "nbx";
  s.market.coins.nbx.price = 1;
  r.hot = true;
  expect(rackComputePerHour(s, r)).toBeCloseTo(COINS.nbx.yieldPerHour.gpu * CONTRACTS.throttledRatio, 9);
  r.hot = false;
  r.slow = true;
  expect(rackComputePerHour(s, r)).toBeCloseTo(COINS.nbx.yieldPerHour.gpu * NET.slowEarns, 9);
});

test("mining is paid every minute, counted for the goal and in the hourly figure", () => {
  const s = createGameState();
  const r = rack(s, ["gpu"]);
  r.coin = "nbx";
  const before = s.cash;
  const withMining = netPerHour(s);
  stepCompute(s);
  const earned = (COINS.nbx.yieldPerHour.gpu * s.market.coins.nbx.price) / 60;
  expect(s.cash - before).toBeCloseTo(earned, 9);
  expect(s.stats.computeEarned).toBeCloseTo(earned, 9);
  setCompute(s, r, false);
  expect(withMining - netPerHour(s)).toBeGreaterThan(0);
});

test("contracts never take a mining rack's servers, nor count them as free or as spares", () => {
  const s = createGameState();
  const miner = rack(s, ["web", "web", "web"]);
  s.offers.push({ id: s.nextId++, client: "x", kind: "web", count: 2, perHour: 44, days: 2, expiresAt: s.minute + 60 });
  expect(offerEstimate(s, s.offers[0]!).missing).toBe(2);
  expect(hasSpare(s, "web")).toBe(false);
  signOffer(s, s.offers[0]!.id);
  expect(miner.servers.every((x) => x.contractId === null)).toBe(true);
  setCompute(s, miner, false);
  s.minute++;
  stepContracts(s);
  expect(miner.servers.filter((x) => x.contractId !== null)).toHaveLength(2);
});

test("mining servers load their rack's cable", () => {
  const s = createGameState();
  const r = rack(s, ["web", "storage"]);
  expect(rackGbps(r)).toBeCloseTo(NET.gbps.web + NET.gbps.storage, 9);
  setCompute(s, r, false);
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
