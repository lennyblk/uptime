import { graceOf } from "../../src/sim/contracts";
import { expect, test } from "vitest";
import { CONTRACTS } from "../../src/data/contracts";
import { FAULTS } from "../../src/data/faults";
import { addServer, placeRack } from "../../src/sim/actions";
import { contractStatus, isTidy, signOffer, stepContracts } from "../../src/sim/contracts";
import { moveServer, repairServer, stepFaults } from "../../src/sim/faults";
import { createGameState, type GameState } from "../../src/sim/state";
import { stepMails } from "../../src/sim/mails";

const racks = (s: GameState) => s.site.rooms[0]!.racks;
// Two racks; `split` puts one web server in each, then a two-server contract is signed.
function game(split: boolean): GameState {
  const s = createGameState(2);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  placeRack(s, room, 40, 20);
  addServer(s, room, 21, 21, "web");
  addServer(s, room, split ? 41 : 21, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 2, perHour: 30, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 500);
  s.minute += Math.max(...s.contracts.map(graceOf)) + 1;
  return s;
}

test("a contract gathered in as few racks as possible is tidy and pays more", () => {
  const tidy = game(false), split = game(true);
  expect(isTidy(tidy, tidy.contracts[0]!)).toBe(true);
  expect(isTidy(split, split.contracts[0]!)).toBe(false);
  expect(contractStatus(tidy, tidy.contracts[0]!).perHourNow).toBeCloseTo(30 * (1 + CONTRACTS.tidyBonus), 6);
  expect(contractStatus(split, split.contracts[0]!).perHourNow).toBe(30);
});

test("new servers go where their contract already is", () => {
  const s = createGameState(2);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  placeRack(s, room, 40, 20);
  addServer(s, room, 41, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 2, perHour: 30, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 500);
  addServer(s, room, 21, 21, "web"); // a free one, listed first
  addServer(s, room, 41, 21, "web");
  stepContracts(s);
  expect(racks(s)[0]!.servers[0]!.contractId).toBeNull();
  expect(racks(s)[1]!.servers.every((x) => x.contractId === 500)).toBe(true);
});

test("repairs go twice as fast on a tidy contract", () => {
  for (const [split, minutes] of [[false, FAULTS.rebootMinutes * FAULTS.tidyRepairFactor], [true, FAULTS.rebootMinutes]] as const) {
    const s = game(split);
    const x = racks(s)[0]!.servers[0]!;
    x.fault = { kind: "freeze", since: s.minute, until: null };
    repairServer(s, racks(s)[0]!, x.id);
    expect(x.fault.until).toBe(s.minute + minutes);
  }
});

test("rebooting a healthy server takes it down for nothing, with no client message", () => {
  const s = game(true);
  const x = racks(s)[0]!.servers[0]!;
  expect(repairServer(s, racks(s)[0]!, x.id)).toBeNull();
  expect(x.fault).toMatchObject({ kind: "reboot", until: s.minute + FAULTS.rebootMinutes });
  expect(contractStatus(s, s.contracts[0]!)).toMatchObject({ down: 1, perHourNow: 15 });
  stepMails(s);
  expect(s.mails.filter((m) => m.real)).toEqual([]);
});

test("moving a server pauses it, then it serves again from its new rack", () => {
  const s = game(true);
  const [a, b] = [racks(s)[0]!, racks(s)[1]!];
  const id = a.servers[0]!.id;
  expect(moveServer(s, a, id, b)).toBeNull();
  expect(a.servers).toHaveLength(0);
  expect(contractStatus(s, s.contracts[0]!)).toMatchObject({ down: 0, perHourNow: 15 * (1 + CONTRACTS.tidyBonus), penaltyPerHour: 0 });
  const mood = s.contracts[0]!.satisfaction;
  stepContracts(s);
  expect(s.contracts[0]!.satisfaction).toBeGreaterThanOrEqual(mood);
  s.minute += FAULTS.moveMinutes;
  stepFaults(s);
  expect(b.servers.find((x) => x.id === id)!.fault).toBeUndefined();
});

test("a server cannot move into a full rack, nor while broken", () => {
  const s = game(true);
  const [a, b] = [racks(s)[0]!, racks(s)[1]!];
  const room = s.site.rooms[0]!;
  addServer(s, room, 41, 21, "gpu");
  addServer(s, room, 41, 21, "storage");
  addServer(s, room, 41, 21, "web");
  expect(moveServer(s, a, a.servers[0]!.id, b)).toBe("rack-full");
  a.servers[0]!.fault = { kind: "part", since: s.minute, until: null };
  expect(moveServer(s, a, a.servers[0]!.id, b)).toBe("occupied");
});
