import { graceOf } from "../../src/sim/contracts";
import { NET } from "../../src/data/network";
import { expect, test } from "vitest";
import { CONTRACTS } from "../../src/data/contracts";
import { FAULTS } from "../../src/data/faults";
import { UPGRADES } from "../../src/data/upgrades";
import { addServer, placeRack } from "../../src/sim/actions";
import { contractStatus, makeOffer, signOffer } from "../../src/sim/contracts";
import { repairServer } from "../../src/sim/faults";
import { stepFaults } from "../../src/sim/faults";
import { stepMails } from "../../src/sim/mails";
import { netPerHour } from "../../src/sim/contracts";
import { buyAutoSupport, buyMonitoring, buySpare, buyWatchdog, probe, stepUpgrades, upkeepPerHour } from "../../src/sim/upgrades";
import { createGameState, type GameState } from "../../src/sim/state";
import { fire, hire } from "../../src/sim/staff";

function game(sla = false, sold = 12): GameState {
  const s = createGameState(2);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 1, perHour: 30, days: 30, expiresAt: s.minute + 60, sla });
  signOffer(s, 500);
  s.minute += Math.max(...s.contracts.map(graceOf)) + 1;
  // other contracted servers, so the investments are unlocked
  if (sold > 1) rack(s).servers.push(...Array.from({ length: sold - 1 }, (_, i) => ({ id: 700 + i, kind: "web" as const, contractId: 999 })));
  return s;
}
const rack = (s: GameState) => s.site.rooms[0]!.racks[0]!;
const broke = (s: GameState, kind: "freeze" | "part", since = s.minute) => (rack(s).servers[0]!.fault = { kind, since, until: null });

test("a stocked part is used first and fitted faster", () => {
  const s = game();
  expect(buySpare(s)).toBeNull();
  expect(s.spares).toBe(1);
  broke(s, "part");
  const cash = s.cash;
  expect(repairServer(s, rack(s), rack(s).servers[0]!.id)).toBeNull();
  expect(s.cash).toBe(cash);
  expect(s.spares).toBe(0);
  expect(rack(s).servers[0]!.fault!.until).toBe(s.minute + UPGRADES.spareReplaceMinutes);
});

test("monitoring is bought once and tells where the trouble is", () => {
  const s = game();
  broke(s, "freeze");
  const mail = { id: 900, contractId: 500, topic: "freeze" as const, serverId: null, real: false, sentAt: s.minute, handled: false };
  s.cash = 10;
  expect(buyMonitoring(s)).toBe("cash");
  expect(probe(s, mail)).toBeNull();
  s.cash = 5000;
  expect(buyMonitoring(s)).toBeNull();
  expect(buyMonitoring(s)).toBeNull();
  expect(s.cash).toBe(5000 - UPGRADES.monitoring.price);
  expect(probe(s, mail)).toEqual([rack(s).no]);
  delete rack(s).servers[0]!.fault;
  expect(probe(s, mail)).toEqual([]);
});

test("investments unlock as the business grows", () => {
  const s = game(false, 1);
  expect(buyMonitoring(s)).toBe("locked");
  expect(hire(s, 0)).toBe("locked");
  expect(buyAutoSupport(s)).toBe("locked");
});

test("automation costs money every hour, in the net rate too", () => {
  const s = game();
  const before = netPerHour(s);
  expect(upkeepPerHour(s)).toBe(0);
  buyMonitoring(s);
  buyWatchdog(s, rack(s));
  hire(s, 0);
  hire(s, 0);
  buyAutoSupport(s);
  const u = UPGRADES;
  const total = u.monitoring.perHour + u.watchdog.perHour + s.staff[0]!.wage + s.staff[1]!.wage + u.autoSupport.perHour;
  expect(upkeepPerHour(s)).toBe(total);
  expect(netPerHour(s)).toBeCloseTo(before - total, 6);
  const cash = s.cash;
  stepUpgrades(s);
  expect(s.cash).toBeCloseTo(cash - total / 60, 6);
  fire(s, s.staff[0]!.id);
  expect(s.staff).toHaveLength(1);
});

test("an automatic reboot needs monitoring and leaves the client nothing to write about", () => {
  const s = game();
  expect(buyWatchdog(s, rack(s))).toBe("locked");
  buyMonitoring(s);
  expect(buyWatchdog(s, rack(s))).toBeNull();
  broke(s, "freeze");
  stepUpgrades(s);
  stepMails(s);
  expect(rack(s).servers[0]!.fault!.until).not.toBeNull();
  expect(s.mails.filter((m) => m.real)).toEqual([]);
  // a dead part still needs hands
  broke(s, "part");
  stepUpgrades(s);
  stepFaults(s);
  expect(rack(s).servers[0]!.fault!.until).toBeNull();
});

test("automatic support needs monitoring and answers each mail rightly", () => {
  const s = game();
  expect(buyAutoSupport(s)).toBe("locked");
  buyMonitoring(s);
  expect(buyAutoSupport(s)).toBeNull();
  broke(s, "part");
  stepMails(s);
  s.mails.push({ id: 900, contractId: 500, topic: "slow", serverId: null, real: false, sentAt: s.minute, handled: false });
  const rep = s.reputation;
  s.minute += UPGRADES.autoSupport.delayMinutes;
  stepUpgrades(s);
  expect(s.mails.map((m) => [m.real, m.handled])).toEqual([[true, true]]);
  expect(s.reputation).toBeGreaterThan(rep);
});

test("a 99.9 % contract pays penalties much sooner and harder", () => {
  for (const sla of [false, true]) {
    const s = game(sla);
    broke(s, "freeze", s.minute - UPGRADES.sla.toleranceMinutes - 1);
    const per = 30 * (sla ? UPGRADES.sla.penaltyRatio : 0);
    expect(contractStatus(s, s.contracts[0]!).penaltyPerHour).toBe(per);
  }
  expect(UPGRADES.sla.toleranceMinutes).toBeLessThan(FAULTS.toleranceMinutes);
});

test("some offers ask for 99.9 % and pay more", () => {
  const s = createGameState(4);
  const offers = Array.from({ length: 200 }, () => makeOffer(s));
  const sla = offers.filter((o) => o.sla);
  expect(sla.length).toBeGreaterThan(20);
  expect(sla.length).toBeLessThan(120);
  for (const o of sla) expect(o.perHour).toBe(Math.round(o.count * CONTRACTS.perServerHour[o.kind] * UPGRADES.sla.pay * (o.maxMs ? NET.demand.pay : 1)));
});
