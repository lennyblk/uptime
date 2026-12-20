import { expect, test } from "vitest";
import { CONTRACTS } from "../../src/data/contracts";
import { SERVERS } from "../../src/data/equipment";
import { BASE_PARTS, PARTS, type Parts } from "../../src/data/parts";
import { addServer, placeRack, removeServer } from "../../src/sim/actions";
import { rackComputePerHour } from "../../src/sim/compute";
import { contractStatus } from "../../src/sim/contracts";
import { repairServer } from "../../src/sim/faults";
import { kwOf, perfOf, priceOf, replacePrice, swapPart } from "../../src/sim/parts";
import { rackKw } from "../../src/sim/power";
import { deserialize, serialize } from "../../src/sim/save";
import { createGameState, type GameState } from "../../src/sim/state";

const best: Parts = { cpu: 3, ram: 3, disk: 3, psu: 3 };
function game(): GameState {
  const s = createGameState(3);
  s.cash = 1e6;
  s.site.capKw = 1000;
  placeRack(s, s.site.rooms[0]!, 20, 20);
  s.site.rooms[0]!.racks[0]!.link = 0;
  return s;
}
const rack = (s: GameState) => s.site.rooms[0]!.racks[0]!;

test("base parts are the server as it always was", () => {
  for (const k of ["web", "storage", "gpu"] as const) {
    expect(perfOf(k, BASE_PARTS)).toBe(1);
    expect(kwOf(k, BASE_PARTS)).toBeCloseTo(SERVERS[k].kw, 9);
    expect(priceOf(k, BASE_PARTS)).toBe(SERVERS[k].price);
  }
});

test("better parts cost more and do more; each kind leans on its own parts", () => {
  expect(perfOf("web", { ...BASE_PARTS, cpu: 3 })).toBeGreaterThan(perfOf("web", { ...BASE_PARTS, disk: 3 }));
  expect(perfOf("storage", { ...BASE_PARTS, disk: 3 })).toBeGreaterThan(perfOf("storage", { ...BASE_PARTS, cpu: 3 }));
  expect(priceOf("gpu", best)).toBeGreaterThan(SERVERS.gpu.price * 2);
  expect(kwOf("gpu", { ...BASE_PARTS, cpu: 3 })).toBeGreaterThan(SERVERS.gpu.kw);
  expect(kwOf("gpu", { ...BASE_PARTS, psu: 3 })).toBeLessThan(SERVERS.gpu.kw);
  // an upgrade pays back, but slower than a whole new server
  for (const k of ["web", "storage", "gpu"] as const) {
    const parts: Parts = { ...BASE_PARTS, [k === "storage" ? "disk" : "cpu"]: 2 };
    const upgrade = (priceOf(k, parts) - SERVERS[k].price) / ((perfOf(k, parts) - 1) * CONTRACTS.perServerHour[k]);
    const server = SERVERS[k].price / CONTRACTS.perServerHour[k];
    expect(upgrade, k).toBeGreaterThan(server);
    expect(upgrade, k).toBeLessThan(server * 2);
  }
});

test("servers are bought with the shop's parts, draw their power and are refunded their worth", () => {
  const s = game();
  const room = s.site.rooms[0]!;
  s.shop.gpu = best;
  const cash = s.cash;
  addServer(s, room, 21, 21, "gpu");
  expect(s.cash).toBe(cash - priceOf("gpu", best));
  expect(rack(s).servers[0]!.parts).toEqual(best);
  expect(rackKw(rack(s))).toBeCloseTo(kwOf("gpu", best), 9);
  s.shop.web = { ...BASE_PARTS };
  addServer(s, room, 21, 21, "web");
  expect(rack(s).servers[1]!.parts).toBeUndefined();
  const before = s.cash;
  removeServer(s, rack(s), rack(s).servers[0]!.id);
  expect(s.cash).toBeGreaterThan(before + SERVERS.gpu.price * 0.5);
});

test("a better server earns more from its client, mines more", () => {
  const s = game();
  const room = s.site.rooms[0]!;
  addServer(s, room, 21, 21, "web");
  rack(s).compute = true;
  const base = rackComputePerHour(s, rack(s));
  rack(s).servers[0]!.parts = { ...BASE_PARTS, cpu: 3 };
  expect(rackComputePerHour(s, rack(s))).toBeCloseTo(base * perfOf("web", { ...BASE_PARTS, cpu: 3 }), 6);
  delete rack(s).compute;
  const server = rack(s).servers[0]!;
  server.contractId = 7;
  const c = { id: 7, client: "x", kind: "web" as const, count: 1, perHour: 22, signedAt: -1e6, endsAt: 1e9, sla: false, satisfaction: 100 };
  s.contracts.push(c as never);
  const paid = contractStatus(s, c as never).perHourNow;
  delete server.parts;
  expect(paid).toBeCloseTo(contractStatus(s, c as never).perHourNow * perfOf("web", { ...BASE_PARTS, cpu: 3 }), 6);
});

test("a part swapped in place costs the new part and takes the server off a while", () => {
  const s = game();
  addServer(s, s.site.rooms[0]!, 21, 21, "storage");
  const server = rack(s).servers[0]!;
  const cash = s.cash;
  expect(swapPart(s, rack(s), server.id, "disk", 3)).toBeNull();
  expect(s.cash).toBe(cash - priceOf("storage", { ...BASE_PARTS, disk: 3 }) + SERVERS.storage.price);
  expect(server.parts?.disk).toBe(3);
  expect(server.fault?.kind).toBe("swap");
  expect(server.fault?.until).toBe(s.minute + PARTS.swapMinutes);
  s.cash = 0;
  delete server.fault;
  expect(swapPart(s, rack(s), server.id, "cpu", 2)).toBe("cash");
});

test("a dead part of a better tier costs more to replace", () => {
  const s = game();
  addServer(s, s.site.rooms[0]!, 21, 21, "web");
  const server = rack(s).servers[0]!;
  server.fault = { kind: "part", part: "cpu", since: 0, until: null };
  const cheap = replacePrice(server);
  server.parts = { ...BASE_PARTS, cpu: 3 };
  expect(replacePrice(server)).toBeGreaterThan(cheap);
  const cash = s.cash;
  repairServer(s, rack(s), server.id);
  expect(s.cash).toBe(cash - replacePrice(server));
  expect(server.fault?.part).toBe("cpu");
});

test("parts and the shop survive a save; an old save gets base parts", () => {
  const s = game();
  s.shop.web = best;
  addServer(s, s.site.rooms[0]!, 21, 21, "web");
  expect(serialize(deserialize(serialize(s))!)).toBe(serialize(s));
  const v6 = JSON.parse(serialize(createGameState(1)));
  v6.version = 6;
  delete v6.state.shop;
  expect(deserialize(JSON.stringify(v6))!.shop.gpu).toEqual(BASE_PARTS);
});

test("all parts changed at once: one bill for the new parts, one longer pause", async () => {
  const { refitServer, refitCost, partPrice } = await import("../../src/sim/parts");
  const s = game();
  addServer(s, s.site.rooms[0]!, 21, 21, "web");
  const server = rack(s).servers[0]!;
  const want: Parts = { cpu: 3, ram: 2, disk: 1, psu: 2 };
  const cost = refitCost(server, want);
  expect(cost.changed).toBe(3);
  expect(cost.price).toBe(Math.round(partPrice("web", "cpu", 3) + partPrice("web", "ram", 2) + partPrice("web", "psu", 2)));
  expect(cost.minutes).toBe(PARTS.swapMinutes + 2 * PARTS.swapExtraMinutes);
  const cash = s.cash;
  expect(refitServer(s, rack(s), server.id, want)).toBeNull();
  expect(s.cash).toBe(cash - cost.price);
  expect(server.parts).toEqual(want);
  expect(server.fault).toMatchObject({ kind: "swap", until: s.minute + cost.minutes });
  // busy: nothing more until it is done
  expect(refitServer(s, rack(s), server.id, BASE_PARTS)).toBeNull();
  expect(server.parts).toEqual(want);
});
