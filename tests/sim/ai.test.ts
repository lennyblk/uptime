import { expect, test } from "vitest";
import { AI, AI_KINDS, AI_MARKETS, type AiKind } from "../../src/data/ai";
import { CONTRACTS } from "../../src/data/contracts";
import { addServer, placeRack } from "../../src/sim/actions";
import { aiCapacity, aiDemand, aiLoad, aiPerHour, launchAi, perUserHour, productPerHour, setAi, stepAi, trainAi } from "../../src/sim/ai";
import { setCompute } from "../../src/sim/compute";
import { netPerHour, offerEstimate } from "../../src/sim/contracts";
import { deserialize, serialize } from "../../src/sim/save";
import { createGameState, type AiProduct, type GameState } from "../../src/sim/state";

// a game with enough clients to launch, and one plugged-in rack of free GPUs
function game(gpus = 2): GameState {
  const s = createGameState(5);
  s.cash = 1e7;
  s.reputation = 100;
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  for (let i = 0; i < gpus; i++) addServer(s, room, 21, 21, "gpu");
  room.racks[0]!.link = 0;
  room.racks[0]!.servers.push(...Array.from({ length: AI.unlock }, (_, i) => ({ id: 800 + i, kind: "web" as const, contractId: 999 })));
  return s;
}
const rack = (s: GameState) => s.site.rooms[0]!.racks[0]!;
const run = (s: GameState, minutes: number) => { for (let i = 0; i < minutes; i++) { s.minute++; stepAi(s); } };
const launch = (s: GameState, kind: AiKind = "llm"): AiProduct => launchAi(s, kind) as AiProduct;

test("one service per market, each with a made-up name, launched once enough clients are signed", () => {
  const s = game();
  rack(s).servers = rack(s).servers.filter((x) => x.contractId === null);
  expect(launchAi(s, "llm")).toBe("locked");
  const ok = game();
  const cash = ok.cash;
  const llm = launch(ok);
  expect(ok.cash).toBe(cash - AI_MARKETS.llm.launchPrice);
  expect(llm.name).toMatch(/^[A-Z][a-z]+$/);
  expect(launchAi(ok, "llm")).toBe("locked");
  const others = (["image", "compute", "voice"] as const).map((k) => launch(ok, k));
  expect(new Set([llm, ...others].map((p) => p.name)).size).toBe(4);
  expect(ok.ai.products.map((p) => p.kind)).toEqual(["llm", "image", "compute", "voice"]);
});

test("a rack serves one service, or mines, never both", () => {
  const s = game(2);
  const llm = launch(s);
  const img = launch(s, "image");
  expect(aiCapacity(s, llm)).toBe(0);
  setAi(rack(s), llm.id);
  expect(aiCapacity(s, llm)).toBe(2 * AI_MARKETS.llm.capacity.gpu);
  setAi(rack(s), img.id);
  expect(aiCapacity(s, llm)).toBe(0);
  expect(aiCapacity(s, img)).toBe(2 * AI_MARKETS.image.capacity.gpu);
  rack(s).servers[0]!.fault = { kind: "freeze", since: s.minute, until: null };
  expect(aiCapacity(s, img)).toBe(AI_MARKETS.image.capacity.gpu);
  setCompute(s, rack(s), true);
  expect(rack(s).ai).toBeUndefined();
  setAi(rack(s), llm.id);
  expect(rack(s).compute).toBeUndefined();
  // its servers are not offered to clients
  expect(offerEstimate(s, { id: 1, client: "x", kind: "gpu", count: 1, perHour: 120, days: 1, expiresAt: 0, sla: false }).missing).toBe(1);
});

test("subscribers come towards the market, pay for what is served, and the money counts in the net", () => {
  const s = game(3);
  const p = launch(s);
  setAi(rack(s), p.id);
  run(s, 24 * 60);
  expect(p.users).toBeGreaterThan(aiDemand(s, p) * 0.8);
  expect(aiLoad(s, p)).toBeLessThan(1);
  expect(productPerHour(s, p)).toBeCloseTo(p.users * perUserHour("llm", "mid"), 6);
  expect(aiPerHour(s)).toBe(productPerHour(s, p));
  expect(p.earned).toBeGreaterThan(0);
  expect(p.history.length).toBeGreaterThanOrEqual(23);
  const before = netPerHour(s);
  setAi(rack(s), null);
  expect(netPerHour(s)).toBeLessThan(before);
});

test("a cheaper price draws more people, a dearer one fewer; a better model draws more", () => {
  const s = game();
  const p = launch(s);
  expect(aiDemand(s, p, "low")).toBeGreaterThan(aiDemand(s, p, "mid"));
  expect(aiDemand(s, p, "high")).toBeLessThan(aiDemand(s, p, "mid"));
  const mid = aiDemand(s, p);
  p.level = 3;
  expect(aiDemand(s, p)).toBeGreaterThan(mid);
  p.level = 1;
  s.minute += 1440 * 100;
  expect(aiDemand(s, p)).toBeCloseTo(mid * AI.wordOfMouthMax, 6);
});

test("an overloaded service loses subscribers until it can serve them", () => {
  const s = game(1);
  const p = launch(s);
  setAi(rack(s), p.id);
  p.users = 3 * aiCapacity(s, p);
  const before = p.users;
  run(s, 60);
  expect(p.users).toBeLessThan(before);
  expect(productPerHour(s, p)).toBeCloseTo(aiCapacity(s, p) * perUserHour("llm", "mid"), 6);
});

test("training costs money and capacity for a while, then the model is better", () => {
  const s = game(2);
  const p = launch(s);
  setAi(rack(s), p.id);
  const cap = aiCapacity(s, p);
  const cash = s.cash;
  expect(trainAi(s, p)).toBeNull();
  expect(s.cash).toBe(cash - AI.levels[1]!.price);
  expect(aiCapacity(s, p)).toBeCloseTo(cap * (1 - AI.trainingTakes), 6);
  expect(trainAi(s, p)).toBeNull();
  expect(s.cash).toBe(cash - AI.levels[1]!.price);
  run(s, AI.levels[1]!.hours * 60);
  expect(p.level).toBe(2);
  expect(p.training).toBeNull();
  expect(aiCapacity(s, p)).toBe(cap);
});

test("each market's best server, full at mid price, earns about what a client pays for it", () => {
  for (const kind of AI_KINDS) {
    const m = AI_MARKETS[kind];
    for (const k of ["web", "storage", "gpu"] as const) {
      const earns = m.capacity[k] * perUserHour(kind, "mid");
      expect(earns, `${kind} ${k}`).toBeLessThan(CONTRACTS.perServerHour[k] * 1.5);
    }
    const best = Math.max(...(["web", "storage", "gpu"] as const).map((k) => (m.capacity[k] * perUserHour(kind, "mid")) / CONTRACTS.perServerHour[k]));
    expect(best, kind).toBeGreaterThan(0.6);
  }
});

test("the services survive a save; an old running platform becomes a chat assistant with its racks", () => {
  const s = game(2);
  const p = launch(s);
  setAi(rack(s), p.id);
  run(s, 120);
  expect(serialize(deserialize(serialize(s))!)).toBe(serialize(s));
  const v5 = JSON.parse(serialize(createGameState(5)));
  v5.version = 5;
  v5.state.ai = { launched: true, since: 0, price: "high", users: 1234, level: 2, training: null, history: [], earned: 50 };
  v5.state.site.rooms[0].racks = [{ id: 77, no: 1, x: 20, y: 20, servers: [], hot: false, link: 0, ai: true }];
  const back = deserialize(JSON.stringify(v5))!;
  const [only] = back.ai.products;
  expect(only).toMatchObject({ kind: "llm", price: "high", users: 1234, level: 2, earned: 50 });
  expect(back.site.rooms[0]!.racks[0]!.ai).toBe(only!.id);
  expect(back.nextId).toBe(only!.id + 1);
});

test("auto assignment gives each service the seats its market needs, from the best racks, and the rest mines", async () => {
  const { autoAssign, AUTO_MARGIN } = await import("../../src/sim/ai");
  const s = game(0);
  const room = s.site.rooms[0]!;
  // four racks: three of free GPUs, one of free web servers
  room.racks = [];
  for (let k = 0; k < 4; k++) {
    placeRack(s, room, 20 + k * 8, 20);
    const r = room.racks[k]!;
    for (let i = 0; i < 2; i++) addServer(s, room, 21 + k * 8, 21, k === 3 ? "web" : "gpu");
    r.link = 0;
  }
  room.racks[0]!.servers.push(...Array.from({ length: AI.unlock }, (_, i) => ({ id: 900 + i, kind: "web" as const, contractId: 999 })));
  const llm = launch(s, "llm");
  const voice = launch(s, "voice");
  // mining worth nothing: every seat needed is worth a rack
  for (const c of Object.values(s.market.coins)) c.price = 0.001;
  const plan = autoAssign(s);
  expect(plan).toHaveLength(4);
  for (const { rackId, productId } of plan) setAi(room.racks.find((r) => r.id === rackId)!, productId);
  // enough seats for each market with its margin, not wildly more
  for (const p of [llm, voice]) {
    expect(aiCapacity(s, p), p.kind).toBeGreaterThanOrEqual(aiDemand(s, p) * AUTO_MARGIN * 0.99);
  }
  // a rack left over mines instead (plans say null for it)
  const used = plan.filter((x) => x.productId !== null).length;
  expect(used).toBeLessThanOrEqual(4);
  // when mining pays more than the last few seats, those racks mine
  for (const c of Object.values(s.market.coins)) c.price = 1e6;
  expect(autoAssign(s).every((x) => x.productId === null)).toBe(true);
  // nothing to serve: every rack is left to mining
  s.ai.products = [];
  expect(autoAssign(s).every((x) => x.productId === null)).toBe(true);
});
