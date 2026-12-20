import { expect, test } from "vitest";
import { STAFF, type Role } from "../../src/data/staff";
import { BASE_PARTS } from "../../src/data/parts";
import { addServer, placeRack } from "../../src/sim/actions";
import { makeOffer, signOffer } from "../../src/sim/contracts";
import { priceOf } from "../../src/sim/parts";
import { aiDemandBoost, hire, marketingPay, offerBoost, siteLevel, stepStaff } from "../../src/sim/staff";
import { createGameState, type GameState } from "../../src/sim/state";

// a company with enough clients to hire, a plugged rack, money
function game(): GameState {
  const s = createGameState(4);
  s.cash = 1e6;
  s.site.capKw = 1000;
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  placeRack(s, room, 40, 20);
  room.racks[0]!.link = 0;
  room.racks[1]!.servers.push(...Array.from({ length: STAFF.unlock }, (_, i) => ({ id: 800 + i, kind: "storage" as const, contractId: 999 })));
  return s;
}
function staffer(s: GameState, role: Role) {
  s.recruits.list = [{ name: "Sam Colin", role, speed: 3, reliability: 5, stamina: 3, years: 4, wage: 40 }];
  expect(hire(s, 0)).toBeNull();
  return s.staff[s.staff.length - 1]!;
}
const run = (s: GameState, minutes: number) => { for (let i = 0; i < minutes; i++) { s.minute++; stepStaff(s); } };

test("the buyer orders what a signed contract lacks, with the shop's parts; it arrives later", () => {
  const s = game();
  staffer(s, "buyer");
  s.shop.web = { ...BASE_PARTS, cpu: 2 };
  s.offers.push({ id: 900, client: "veloce", kind: "web", count: 3, perHour: 100, days: 3, expiresAt: s.minute + 60 });
  signOffer(s, 900);
  const cash = s.cash;
  run(s, STAFF.delay.buyer + 2);
  expect(s.stock).toHaveLength(3);
  expect(s.stock.every((d) => d.contractId === s.contracts[0]!.id && d.kind === "web" && d.parts.cpu === 2)).toBe(true);
  expect(s.cash).toBe(cash - 3 * priceOf("web", s.shop.web));
  expect(s.stock[0]!.readyAt).toBeGreaterThan(s.minute);
  // nothing ordered twice
  run(s, 30);
  expect(s.stock).toHaveLength(3);
});

test("the assembler installs delivered servers into a plugged rack, where the contract picks them up", () => {
  const s = game();
  staffer(s, "buyer");
  staffer(s, "assembler");
  s.offers.push({ id: 900, client: "veloce", kind: "web", count: 2, perHour: 100, days: 3, expiresAt: s.minute + 60 });
  signOffer(s, 900);
  run(s, 6 * 60);
  expect(s.stock).toHaveLength(0);
  const web = s.site.rooms[0]!.racks[0]!.servers.filter((x) => x.kind === "web");
  expect(web).toHaveLength(2);
  expect(web.every((x) => x.fault?.kind === "install" && x.fault.until! <= s.minute)).toBe(true); // installed, done
});

test("without an assembler, a delivered server is placed by hand for free", () => {
  const s = game();
  s.stock.push({ id: 1, kind: "web", parts: { ...BASE_PARTS, ram: 3 }, contractId: null, readyAt: s.minute });
  const cash = s.cash;
  expect(addServer(s, s.site.rooms[0]!, 21, 21, "web").ok).toBe(true);
  expect(s.cash).toBe(cash);
  expect(s.stock).toHaveLength(0);
  expect(s.site.rooms[0]!.racks[0]!.servers.at(-1)!.parts?.ram).toBe(3);
});

test("marketing brings more and better paid offers; developers build the site level by level", () => {
  const s = game();
  expect(offerBoost(s)).toBe(0);
  const before = makeOffer({ ...structuredClone(s) }).perHour;
  staffer(s, "marketing");
  expect(offerBoost(s)).toBeGreaterThan(0);
  expect(marketingPay(s)).toBeGreaterThan(0);
  expect(aiDemandBoost(s)).toBeGreaterThan(0);
  expect(makeOffer({ ...structuredClone(s) }).perHour).toBeGreaterThan(before);
  staffer(s, "dev");
  expect(siteLevel(s)).toBe(0);
  run(s, 3 * 24 * 60);
  expect(siteLevel(s)).toBeGreaterThanOrEqual(2);
});
