import { expect, test } from "vitest";
import { AI } from "../../src/data/ai";
import { CONTRACTS } from "../../src/data/contracts";
import { addServer, placeRack } from "../../src/sim/actions";
import { aiCapacity, aiDemand, aiLoad, aiPerHour, launchAi, perUserHour, setAi, stepAi, trainAi } from "../../src/sim/ai";
import { setCompute } from "../../src/sim/compute";
import { netPerHour, offerEstimate } from "../../src/sim/contracts";
import { deserialize, serialize } from "../../src/sim/save";
import { createGameState, type GameState } from "../../src/sim/state";

// a game with enough clients to launch, and one plugged-in rack of free GPUs
function game(gpus = 2): GameState {
  const s = createGameState(5);
  s.cash = 1e6;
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

test("launching needs enough clients and money, once", () => {
  const s = game();
  s.site.rooms[0]!.racks[0]!.servers = s.site.rooms[0]!.racks[0]!.servers.filter((x) => x.contractId === null);
  expect(launchAi(s)).toBe("locked");
  const ok = game();
  const cash = ok.cash;
  expect(launchAi(ok)).toBeNull();
  expect(ok.cash).toBe(cash - AI.launchPrice);
  expect(launchAi(ok)).toBeNull();
  expect(ok.cash).toBe(cash - AI.launchPrice);
});

test("only free, healthy servers of a platform rack serve it, and a rack mines or serves, not both", () => {
  const s = game(2);
  expect(aiCapacity(s)).toBe(0);
  setAi(rack(s), true);
  expect(aiCapacity(s)).toBe(2 * AI.capacity.gpu);
  rack(s).servers[0]!.fault = { kind: "freeze", since: s.minute, until: null };
  expect(aiCapacity(s)).toBe(AI.capacity.gpu);
  setCompute(s, rack(s), true);
  expect(rack(s).ai).toBeUndefined();
  setAi(rack(s), true);
  expect(rack(s).compute).toBeUndefined();
  // its servers are not offered to clients
  expect(offerEstimate(s, { id: 1, client: "x", kind: "gpu", count: 1, perHour: 120, days: 1, expiresAt: 0, sla: false }).missing).toBe(1);
});

test("subscribers come towards the market, pay for what is served, and the money counts in the net", () => {
  const s = game(3);
  setAi(rack(s), true);
  launchAi(s);
  expect(s.ai.users).toBe(0);
  run(s, 24 * 60);
  expect(s.ai.users).toBeGreaterThan(aiDemand(s) * 0.8);
  expect(aiLoad(s)).toBeLessThan(1);
  expect(aiPerHour(s)).toBeCloseTo(s.ai.users * perUserHour("mid"), 6);
  expect(s.ai.earned).toBeGreaterThan(0);
  expect(s.ai.history.length).toBeGreaterThanOrEqual(23);
  const before = netPerHour(s);
  setAi(rack(s), false);
  expect(netPerHour(s)).toBeLessThan(before);
});

test("a cheaper price draws more people, a dearer one fewer; a better model draws more", () => {
  const s = game();
  launchAi(s);
  expect(aiDemand(s, "low")).toBeGreaterThan(aiDemand(s, "mid"));
  expect(aiDemand(s, "high")).toBeLessThan(aiDemand(s, "mid"));
  const mid = aiDemand(s);
  s.ai.level = 3;
  expect(aiDemand(s)).toBeGreaterThan(mid);
  // word of mouth grows it with time, up to a ceiling
  s.ai.level = 1;
  s.minute += 1440 * 100;
  expect(aiDemand(s)).toBeCloseTo(mid * AI.wordOfMouthMax, 6);
});

test("an overloaded service loses subscribers until it can serve them", () => {
  const s = game(1);
  setAi(rack(s), true);
  launchAi(s);
  s.ai.users = 3 * aiCapacity(s);
  const before = s.ai.users;
  run(s, 60);
  expect(s.ai.users).toBeLessThan(before);
  expect(aiPerHour(s)).toBeCloseTo(aiCapacity(s) * perUserHour("mid"), 6);
});

test("training costs money and capacity for a while, then the model is better", () => {
  const s = game(2);
  setAi(rack(s), true);
  launchAi(s);
  const cap = aiCapacity(s);
  const cash = s.cash;
  expect(trainAi(s)).toBeNull();
  expect(s.cash).toBe(cash - AI.levels[1]!.price);
  expect(aiCapacity(s)).toBeCloseTo(cap * (1 - AI.trainingTakes), 6);
  expect(trainAi(s)).toBeNull(); // already training: nothing happens
  expect(s.cash).toBe(cash - AI.levels[1]!.price);
  run(s, AI.levels[1]!.hours * 60);
  expect(s.ai.level).toBe(2);
  expect(s.ai.training).toBeNull();
  expect(aiCapacity(s)).toBe(cap);
});

test("at mid price a full GPU earns more than a client pays, at the risk of finding subscribers", () => {
  expect(AI.capacity.gpu * perUserHour("mid")).toBeGreaterThan(CONTRACTS.perServerHour.gpu);
  expect(AI.capacity.gpu * perUserHour("mid")).toBeLessThan(CONTRACTS.perServerHour.gpu * 1.5);
});

test("the platform survives a save, and an old save gets one not launched", () => {
  const s = game(2);
  setAi(rack(s), true);
  launchAi(s);
  run(s, 120);
  expect(serialize(deserialize(serialize(s))!)).toBe(serialize(s));
  const v4 = JSON.parse(serialize(createGameState(5)));
  delete v4.state.ai;
  v4.version = 4;
  expect(deserialize(JSON.stringify(v4))!.ai.launched).toBe(false);
});
