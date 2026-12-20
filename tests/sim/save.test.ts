import { expect, test } from "vitest";
import { placeRack } from "../../src/sim/actions";
import { gameOver } from "../../src/sim/outcome";
import { deserialize, migrate, serialize } from "../../src/sim/save";
import { createGameState } from "../../src/sim/state";
import { step } from "../../src/sim/step";

test("a saved game loads back identical and keeps simulating the same way", () => {
  const s = createGameState(7);
  placeRack(s, s.site.rooms[0]!, 50, 50);
  s.site.rooms[0]!.racks[0]!.servers.push({ id: 99, kind: "gpu", contractId: null });
  for (let i = 0; i < 300; i++) step(s);
  const back = deserialize(serialize(s))!;
  expect(back.site.rooms[0]!.temp).toBeInstanceOf(Float32Array);
  expect(back.site.rooms[0]!.scratch).toHaveLength(back.site.rooms[0]!.temp.length);
  expect(back.offers).toEqual(s.offers);
  for (let i = 0; i < 300; i++) (step(s), step(back));
  expect(serialize(back)).toBe(serialize(s));
});

test("a file that is not a save is rejected", () => {
  const good = JSON.parse(serialize(createGameState()));
  const broken = [
    "", "nope", "null", "{}", JSON.stringify({ ...good, version: 99 }),
    JSON.stringify({ ...good, game: "other" }),
    JSON.stringify({ ...good, state: { ...good.state, cash: "a lot" } }),
    JSON.stringify({ ...good, state: { ...good.state, site: { capKw: 1, rooms: [] } } }),
    JSON.stringify({ ...good, state: { ...good.state, site: { capKw: 1, rooms: [{ ...good.state.site.rooms[0], temp: [1] }] } } }),
  ];
  for (const text of broken) expect(deserialize(text), text.slice(0, 80)).toBeNull();
});

test("a save from before the game was renamed still loads", () => {
  const s = createGameState(3);
  const old = JSON.stringify({ ...JSON.parse(serialize(s)), game: "provider-manager" });
  expect(serialize(deserialize(old)!)).toBe(serialize(s));
});

test("an old save is brought up to date one version at a time", () => {
  const steps = { 1: (s: any) => ({ ...s, b: s.a * 2 }), 2: (s: any) => ({ ...s, c: s.b + 1 }) };
  expect(migrate({ a: 5 }, 1, steps, 3)).toEqual({ a: 5, b: 10, c: 11 });
  expect(migrate({ b: 1 }, 2, steps, 3)).toEqual({ b: 1, c: 2 });
  expect(migrate({ a: 1 }, 3, steps, 3)).toEqual({ a: 1 });
  expect(migrate({}, 4, steps, 3)).toBeNull(); // made by a newer game
  expect(migrate({}, 0, steps, 3)).toBeNull();
  expect(migrate({}, "1", steps, 3)).toBeNull();
  expect(migrate({}, 1, { 2: steps[2] }, 3)).toBeNull(); // a step is missing
});

test("the game is lost on bankruptcy or on reputation zero", () => {
  const s = createGameState();
  expect(gameOver(s)).toBeNull();
  s.cash = 0;
  expect(gameOver(s)).toBeNull();
  s.cash = -0.01;
  expect(gameOver(s)).toBe("cash");
  s.cash = 10;
  s.reputation = 0;
  expect(gameOver(s)).toBe("reputation");
});

test("a save from before mining gets a market and loses the old help flags", () => {
  const s = createGameState(2);
  const v1 = JSON.parse(serialize(s));
  delete v1.state.market;
  delete v1.state.stats.computeEarned;
  v1.state.rackSeen = true;
  v1.version = 1;
  const back = deserialize(JSON.stringify(v1))!;
  expect(back.market.coins.vlt.candles.length).toBeGreaterThan(0);
  expect(back.stats.computeEarned).toBe(0);
  expect("rackSeen" in back).toBe(false);
  expect(JSON.parse(serialize(back))).toEqual(JSON.parse(serialize(s)));
});

test("an old save's network box grows around its centre where the floor is free, and stays as it was otherwise", async () => {
  const { MIGRATIONS } = await import("../../src/sim/save");
  const room = (racks: unknown[]) => ({ w: 400, h: 225, net: { x: 198, y: 109, w: 4, h: 6 }, power: { x: 190, y: 108, w: 5, h: 8 }, racks, clims: [], switches: [] });
  const grown = MIGRATIONS[2]!({ site: { rooms: [room([])] } }).site.rooms[0].net;
  expect(grown).toEqual({ x: 198, y: 107, w: 5, h: 10 });
  const blocked = MIGRATIONS[2]!({ site: { rooms: [room([{ id: 1, x: 198, y: 116, servers: [] }])] } }).site.rooms[0].net;
  expect(blocked).toEqual({ x: 198, y: 109, w: 4, h: 6 });
});

test("an old save's technicians become named people on the team, average at everything", () => {
  const s = createGameState(4);
  const v3 = JSON.parse(serialize(s));
  delete v3.state.staff;
  delete v3.state.recruits;
  v3.state.techs = 2;
  v3.state.techBusy = [0, 0];
  v3.version = 3;
  const back = deserialize(JSON.stringify(v3))!;
  expect(back.staff).toHaveLength(2);
  for (const e of back.staff) expect([e.role, e.speed, e.reliability, e.stamina, e.wage]).toEqual(["tech", 3, 3, 3, 60]);
  expect(new Set(back.staff.map((e) => e.id)).size).toBe(2);
  expect(back.recruits.list).toHaveLength(4);
  expect("techs" in back).toBe(false);
});
