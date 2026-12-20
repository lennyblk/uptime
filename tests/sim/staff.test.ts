import { graceOf } from "../../src/sim/contracts";
import { expect, test } from "vitest";
import { CONTRACTS } from "../../src/data/contracts";
import { STAFF } from "../../src/data/staff";
import { addServer, placeRack } from "../../src/sim/actions";
import { signOffer } from "../../src/sim/contracts";
import { createRecruits, delayOf, fire, freshRecruits, hire, levelOf, refreshRecruits, stepStaff, wageOf } from "../../src/sim/staff";
import { createGameState, type Employee, type GameState } from "../../src/sim/state";
import { stepUpgrades, upkeepPerHour } from "../../src/sim/upgrades";

function game(sold = 12): GameState {
  const s = createGameState(3);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 1, perHour: 30, days: 30, expiresAt: s.minute + 60, sla: false });
  signOffer(s, 500);
  s.minute += Math.max(...s.contracts.map(graceOf)) + 1;
  if (sold > 1) rack(s).servers.push(...Array.from({ length: sold - 1 }, (_, i) => ({ id: 700 + i, kind: "web" as const, contractId: 999 })));
  return s;
}
const rack = (s: GameState) => s.site.rooms[0]!.racks[0]!;
// someone hired with exactly these stars
function staffer(s: GameState, role: "tech" | "support", speed = 3, reliability = 3, stamina = 3): Employee {
  s.recruits.list = [{ name: "Alix Morel", role, speed, reliability, stamina, years: 5, wage: 30 }];
  expect(hire(s, 0)).toBeNull();
  return s.staff[s.staff.length - 1]!;
}

test("four profiles a day: a tech, a support, one of the other jobs, with stars and a wage that follows them", () => {
  const r = createRecruits(7);
  expect(r.list).toHaveLength(STAFF.candidates);
  expect(r.list[0]!.role).toBe("tech");
  expect(r.list[1]!.role).toBe("support");
  expect(["buyer", "assembler", "marketing", "dev"]).toContain(r.list[2]!.role);
  for (const p of r.list) {
    for (const n of [p.speed, p.reliability, p.stamina]) expect(n >= 1 && n <= 5).toBe(true);
    expect(p.wage).toBeGreaterThanOrEqual(Math.round(wageOf(p) * 0.9) - 1);
    expect(p.wage).toBeLessThanOrEqual(Math.round(wageOf(p) * 1.1) + 1);
  }
  // same seed, same people
  expect(createRecruits(7).list).toEqual(r.list);
  const s = createGameState(7);
  const before = JSON.stringify(s.recruits.list);
  freshRecruits(s);
  const today = JSON.stringify(s.recruits.list);
  freshRecruits(s);
  expect(JSON.stringify(s.recruits.list)).toBe(today);
  s.minute += 1440;
  freshRecruits(s);
  expect(JSON.stringify(s.recruits.list)).not.toBe(today);
  expect(before).toBeTruthy();
});

test("hiring costs a fee, needs enough clients, and the wage counts in the upkeep", () => {
  expect(hire(game(1), 0)).toBe("locked");
  const s = game();
  const cash = s.cash;
  const p = s.recruits.list[0]!;
  expect(hire(s, 0)).toBeNull();
  expect(s.cash).toBe(cash - STAFF.hireFee);
  expect(s.staff[0]!.name).toBe(p.name);
  expect(s.recruits.list).toHaveLength(STAFF.candidates - 1);
  expect(upkeepPerHour(s)).toBe(p.wage);
  fire(s, s.staff[0]!.id);
  expect(s.staff).toEqual([]);
  expect(upkeepPerHour(s)).toBe(0);
  s.cash = 0;
  expect(refreshRecruits(s)).toBe("cash");
});

test("a faster, more seasoned, rested person steps in sooner", () => {
  const s = game();
  const slow = staffer(s, "tech", 1);
  const fast = staffer(s, "tech", 5);
  expect(delayOf(fast)).toBeLessThan(delayOf(slow));
  const d = delayOf(fast);
  fast.xp = STAFF.levelXp * 3;
  expect(levelOf(fast)).toBe(4);
  expect(delayOf(fast)).toBeLessThan(d);
  const rested = delayOf(fast);
  fast.fatigue = 80;
  expect(delayOf(fast)).toBeGreaterThan(rested);
});

test("a tech repairs the oldest breakdown once it has waited long enough, and tires", () => {
  const s = game();
  const e = staffer(s, "tech", 3, 5);
  const [a, b] = rack(s).servers;
  a!.fault = { kind: "freeze", since: s.minute, until: null };
  b!.fault = { kind: "freeze", since: s.minute - 5, until: null };
  stepStaff(s);
  expect(a!.fault.until).toBeNull();
  s.minute += Math.ceil(delayOf(e));
  stepStaff(s);
  expect(b!.fault!.until).not.toBeNull();
  expect(a!.fault.until).toBeNull();
  expect(e.job).toEqual({ kind: "rack", no: rack(s).no });
  expect(e.fatigue).toBeGreaterThan(0);
  expect(e.xp).toBe(1);
});

test("worn out, they rest until fatigue is low again, then work", () => {
  const s = game();
  const e = staffer(s, "tech", 3, 5, 1);
  e.fatigue = STAFF.rest.from - 1;
  rack(s).servers[0]!.fault = { kind: "freeze", since: s.minute - 600, until: null };
  stepStaff(s);
  expect(e.resting).toBe(true);
  rack(s).servers[1]!.fault = { kind: "freeze", since: s.minute - 600, until: null };
  s.minute = e.busyUntil + 1;
  stepStaff(s);
  expect(rack(s).servers[1]!.fault!.until).toBeNull();
  // rested enough (twice the usual recovery), back at work on the waiting breakdown
  let rested = 0;
  while (e.resting && rested < 600) { s.minute++; rested++; stepStaff(s); }
  expect(e.resting).toBe(false);
  expect(rested).toBeLessThanOrEqual(Math.ceil(((STAFF.rest.from - STAFF.rest.until) / (2 * STAFF.recoverPerHour)) * 60) + 1);
  expect(rack(s).servers[1]!.fault!.until).not.toBeNull();
});

test("support answers mails: always right with monitoring", () => {
  const s = game();
  s.monitoring = true;
  const e = staffer(s, "support", 3, 1);
  for (let k = 0; k < 6; k++) {
    s.mails.push({ id: 900 + k, contractId: s.contracts[0]!.id, topic: "slow", serverId: null, real: false, sentAt: s.minute - 60, handled: false });
    const rep = s.reputation;
    s.minute = Math.max(s.minute + 1, e.busyUntil);
    stepStaff(s);
    // a denied false alarm leaves the list and costs no reputation
    expect(s.mails.some((m) => m.id === 900 + k)).toBe(false);
    expect(s.reputation).toBeGreaterThanOrEqual(rep);
  }
});

test("the team works through the game's minute step", () => {
  const s = game();
  const e = staffer(s, "tech");
  rack(s).servers[0]!.fault = { kind: "freeze", since: s.minute - 600, until: null };
  const cash = s.cash;
  stepUpgrades(s);
  expect(rack(s).servers[0]!.fault!.until).not.toBeNull();
  expect(s.cash).toBeCloseTo(cash - e.wage / 60, 6);
});
