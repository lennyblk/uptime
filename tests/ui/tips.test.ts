import { expect, test } from "vitest";
import { nextTip, TIPS } from "../../src/ui/tips";
import { createGameState, type GameState } from "../../src/sim/state";

const withRack = (s: GameState, compute = false) => {
  s.site.rooms[0]!.racks.push({
    id: s.nextId++, no: 1, x: 10, y: 10, hot: false, link: 0, ...(compute ? { compute: true } : {}),
    servers: [1, 2, 3].map((i) => ({ id: 100 + i, kind: "web" as const, contractId: null })),
  });
  return s.site.rooms[0]!.racks.at(-1)!;
};
const contract = (s: GameState) =>
  s.contracts.push({ id: 50, no: 1, client: "c", kind: "web", count: 1, perHour: 22, days: 2, signedAt: s.minute, endsAt: s.minute + 99, late: false, satisfaction: 100 });

test("every tip has a distinct id", () => {
  expect(new Set(TIPS.map((t) => t.id)).size).toBe(TIPS.length);
});

test("nothing to say on an empty floor", () => {
  expect(nextTip(createGameState(), new Set())).toBeNull();
});

test("idle servers bring the mining tip once the first is gone, then the market one", () => {
  const s = createGameState();
  const r = withRack(s);
  contract(s);
  expect(nextTip(s, new Set())?.id).toBe("compute");
  expect(nextTip(s, new Set(["compute"]))).toBeNull();
  r.compute = true;
  expect(nextTip(s, new Set(["compute"]))?.id).toBe("market");
});

test("a broken miner and a falling price each have their tip", () => {
  const s = createGameState();
  const r = withRack(s, true);
  const seen = new Set(["rack", "market"]);
  r.servers[0]!.fault = { kind: "part", since: 0, until: null };
  expect(nextTip(s, seen)?.id).toBe("computeFault");
  seen.add("computeFault");
  r.coin = "nbx";
  s.market.coins.nbx.price = 0.5;
  expect(nextTip(s, seen)?.id).toBe("marketLow");
});

test("a hot or saturated rack is explained", () => {
  const s = createGameState();
  const r = withRack(s);
  r.warm = true;
  expect(nextTip(s, new Set(["rack"]))?.id).toBe("warm");
  r.warm = false;
  r.slow = true;
  expect(nextTip(s, new Set(["rack"]))?.id).toBe("slow");
});
