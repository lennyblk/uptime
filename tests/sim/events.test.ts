import { graceOf } from "../../src/sim/contracts";
import { expect, test } from "vitest";
import { CONFIG } from "../../src/data/config";
import { CONTRACTS } from "../../src/data/contracts";
import { EVENTS, RENT } from "../../src/data/events";
import { addServer, placeRack } from "../../src/sim/actions";
import { contractStatus, haggle, rentPerHour, signOffer, stepContracts } from "../../src/sim/contracts";
import { filterAttack, powered, stepEvents } from "../../src/sim/events";
import { createGameState, type EventKind, type GameState } from "../../src/sim/state";
import { step } from "../../src/sim/step";

function game(): GameState {
  const s = createGameState(2);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 1, perHour: 30, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 500);
  s.minute += Math.max(...s.contracts.map(graceOf)) + 1;
  return s;
}
const start = (s: GameState, kind: EventKind) => (s.event = { kind, startsAt: s.minute, endsAt: s.minute + 120, contractId: 500 });
const status = (s: GameState) => contractStatus(s, s.contracts[0]!);

test("rent is free the first day, then charged whether or not anything is sold", () => {
  const s = createGameState();
  expect(rentPerHour(s)).toBe(0);
  s.minute += 1440;
  expect(rentPerHour(s)).toBe(RENT.perHour);
  const cash = s.cash;
  step(s);
  expect(cash - s.cash).toBeCloseTo(RENT.perHour / 60, 6);
});

test("events are announced now and then, only once there is business", () => {
  const empty = createGameState(3);
  for (let i = 0; i < 3000; i++) { empty.minute++; stepEvents(empty); }
  expect(empty.event).toBeUndefined();
  const s = game();
  for (let i = 0; i < EVENTS.everyMinutes[1] + 1 && !s.event; i++) { s.minute++; stepEvents(s); }
  expect(s.event).toBeDefined();
});

test("a power cut stops everything once the batteries are flat", () => {
  const s = game();
  start(s, "powercut");
  expect(powered(s)).toBe(false);
  expect(status(s)).toMatchObject({ down: 1, perHourNow: 0 });
  s.ups = 1;
  expect(powered(s)).toBe(true);
  s.minute += EVENTS.upsMinutes;
  expect(powered(s)).toBe(false);
});

test("an attack silences its target, unless filtered or protected", () => {
  const s = game();
  start(s, "ddos");
  expect(status(s).perHourNow).toBe(0);
  const cash = s.cash;
  expect(filterAttack(s)).toBeNull();
  expect(s.cash).toBe(cash - EVENTS.ddos.filterPrice);
  expect(s.event!.endsAt).toBe(s.minute + EVENTS.ddos.filterMinutes);
  s.antiDdos = true;
  expect(status(s).perHourNow).toBe(30);
});

test("a traffic spike pays with a spare server and upsets the client without one", () => {
  for (const spare of [false, true]) {
    const s = game();
    if (spare) addServer(s, s.site.rooms[0]!, 21, 21, "web");
    start(s, "spike");
    s.contracts[0]!.satisfaction = 50;
    const cash = s.cash;
    stepContracts(s);
    expect(s.cash - cash).toBeCloseTo((30 * (spare ? 1 + EVENTS.spike.spareShare : 1)) / 60, 6);
    expect(s.contracts[0]!.satisfaction > 50).toBe(spare);
  }
});

test("haggling raises the price or loses the offer, once", () => {
  const seen = new Set<string>();
  for (let seed = 1; seed <= 40; seed++) {
    const s = createGameState(seed);
    s.offers.push({ id: 500, client: "veloce", kind: "web", count: 2, perHour: 30, days: 3, expiresAt: s.minute + 60 });
    haggle(s, 500);
    if (s.offers.length === 0) {
      seen.add("gone");
      expect(s.reputation).toBe(CONFIG.startReputation + CONTRACTS.haggle.repRefused);
      continue;
    }
    seen.add("raised");
    expect(s.offers[0]!.perHour).toBe(Math.round(30 * CONTRACTS.haggle.raise));
    haggle(s, 500);
    expect(s.offers[0]!.perHour).toBe(Math.round(30 * CONTRACTS.haggle.raise));
  }
  expect([...seen].sort()).toEqual(["gone", "raised"]);
});
