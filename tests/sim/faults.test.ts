import { graceOf } from "../../src/sim/contracts";
import { expect, test } from "vitest";
import { CONTRACTS } from "../../src/data/contracts";
import { FAULTS, SATISFACTION } from "../../src/data/faults";
import { addServer, placeClim, placeRack } from "../../src/sim/actions";
import { contractStatus, signOffer, stepContracts } from "../../src/sim/contracts";
import { repairClim, repairServer, stepFaults } from "../../src/sim/faults";
import { stepHeat } from "../../src/sim/heat";
import { createGameState, type GameState } from "../../src/sim/state";

// A game with one web contract served by two servers, past its grace period.
function served(): GameState {
  const s = createGameState(11);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  addServer(s, room, 21, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 2, perHour: 30, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 500);
  s.minute += Math.max(...s.contracts.map(graceOf)) + 1;
  return s;
}
const rackOf = (s: GameState) => s.site.rooms[0]!.racks[0]!;
const run = (s: GameState, n: number) => { for (let i = 0; i < n; i++) { s.minute++; stepContracts(s); } };
const freeze = (s: GameState) => { rackOf(s).servers[0]!.fault = { kind: "freeze", since: s.minute, until: null }; };

test("servers under contract break down now and then, free ones never", () => {
  const s = served();
  const spare = createGameState(11);
  placeRack(spare, spare.site.rooms[0]!, 20, 20);
  addServer(spare, spare.site.rooms[0]!, 21, 21, "web");
  for (let i = 0; i < 60 * 24 * 90; i++) { s.minute++; stepFaults(s); spare.minute++; stepFaults(spare); }
  expect(rackOf(s).servers.every((x) => x.fault)).toBe(true);
  expect(s.log.some((e) => e.code.startsWith("server-"))).toBe(false); // the journal never gives it away
  expect(rackOf(spare).servers[0]!.fault).toBeUndefined();
});

test("nothing breaks during the grace period after signing", () => {
  const s = served();
  s.minute -= CONTRACTS.graceMinutes + 1;
  for (let i = 0; i < CONTRACTS.graceMinutes; i++) { s.minute++; stepFaults(s); }
  expect(rackOf(s).servers.some((x) => x.fault)).toBe(false);
});

test("a reboot is free and takes time; a dead part is paid", () => {
  const s = served();
  const rack = rackOf(s);
  freeze(s);
  const cash = s.cash;
  expect(repairServer(s, rack, rack.servers[0]!.id)).toBeNull();
  expect(s.cash).toBe(cash);
  const reboot = FAULTS.rebootMinutes * FAULTS.tidyRepairFactor; // gathered in one rack
  expect(rack.servers[0]!.fault!.until).toBe(s.minute + reboot);
  s.minute += reboot;
  stepFaults(s);
  expect(rack.servers[0]!.fault).toBeUndefined();

  rack.servers[0]!.fault = { kind: "part", since: s.minute, until: null };
  s.cash = 10;
  expect(repairServer(s, rack, rack.servers[0]!.id)).toBe("cash");
  s.cash = 1000;
  expect(repairServer(s, rack, rack.servers[0]!.id)).toBeNull();
  expect(s.cash).toBe(1000 - FAULTS.partPrice.web);
});

test("a down server earns nothing at once, and costs penalties after the tolerance", () => {
  const s = served();
  const c = s.contracts[0]!;
  freeze(s);
  expect(contractStatus(s, c)).toMatchObject({ down: 1, penaltyPerHour: 0 });
  expect(contractStatus(s, c).perHourNow).toBeCloseTo(15 * (1 + CONTRACTS.tidyBonus), 6);
  s.minute += FAULTS.toleranceMinutes + 1;
  expect(contractStatus(s, c).penaltyPerHour).toBe(15 * CONTRACTS.penaltyRatio);
});

test("satisfaction falls while down, recovers after, and reputation says why", () => {
  const s = served();
  const c = s.contracts[0]!;
  expect(c.satisfaction).toBe(SATISFACTION.start);
  freeze(s);
  run(s, 240);
  expect(c.satisfaction).toBeCloseTo(SATISFACTION.start + (4 * SATISFACTION.perDownHour) / 2, 6); // one server of two
  expect(s.repEvents.at(-1)).toMatchObject({ client: "veloce", cause: "down" });
  expect(s.repEvents.at(-1)!.delta).toBeLessThan(0);
  delete rackOf(s).servers[0]!.fault;
  const low = c.satisfaction;
  run(s, 120);
  expect(c.satisfaction).toBeGreaterThan(low);
});

test("a fed-up client leaves, frees the servers and costs reputation", () => {
  const s = served();
  freeze(s);
  s.contracts[0]!.satisfaction = SATISFACTION.leaveBelow + 0.05;
  const rep = s.reputation;
  run(s, 1);
  expect(s.contracts).toHaveLength(0);
  expect(rackOf(s).servers.every((x) => x.contractId === null)).toBe(true);
  expect(s.reputation).toBeLessThan(rep + SATISFACTION.repLeft + 0.1);
  expect(s.log.at(-1)).toMatchObject({ code: "contract-lost", name: "veloce" });
});

test("how a contract ends depends on how happy the client is", () => {
  for (const [satisfaction, delta] of [[90, SATISFACTION.repHappy], [60, SATISFACTION.repOk], [30, SATISFACTION.repUnhappy]] as const) {
    const s = served();
    s.contracts[0]!.satisfaction = satisfaction;
    s.contracts[0]!.endsAt = s.minute + 1;
    run(s, 1);
    expect(s.repEvents.at(-1)!.delta).toBe(delta);
  }
});

test("a broken clim stops cooling until it is repaired", () => {
  const s = served();
  const room = s.site.rooms[0]!;
  placeClim(s, room, 30, 22);
  const clim = room.clims[0]!;
  room.temp.fill(40);
  clim.fault = { kind: "part", since: s.minute, until: null };
  stepHeat(room);
  expect(clim.removedKw).toBe(0);
  const cash = s.cash;
  expect(repairClim(s, clim)).toBeNull();
  expect(s.cash).toBe(cash - FAULTS.climPrice);
  s.minute += FAULTS.climRepairMinutes;
  stepFaults(s);
  stepHeat(room);
  expect(clim.removedKw).toBeGreaterThan(0);
});
