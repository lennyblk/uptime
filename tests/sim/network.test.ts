import { expect, test } from "vitest";
import { NET } from "../../src/data/network";
import { silencedSince } from "../../src/sim/events";
import { buyFirewall } from "../../src/sim/upgrades";
import { addServer, demolishAt, placeRack, placeSwitch } from "../../src/sim/actions";
import { contractStatus, signOffer } from "../../src/sim/contracts";
import { connect, isSlow, latencyMs, linkOf, moveInRack } from "../../src/sim/network";
import { createGameState, type GameState } from "../../src/sim/state";
import { step } from "../../src/sim/step";

function racks(n: number): GameState {
  const s = createGameState();
  s.cash = 1e6;
  s.site.capKw = 1000;
  for (let i = 0; i < n; i++) placeRack(s, s.site.rooms[0]!, 2 + i * 8, 2);
  return s;
}
const sign = (s: GameState, kind: "web" | "storage", count: number) => {
  s.offers.push({ id: 900, client: "veloce", kind, count, perHour: count * 10, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 900);
};

test("the box takes the first racks, the next ones wait for a cable", () => {
  const s = racks(NET.boxPorts + 1);
  const room = s.site.rooms[0]!;
  expect(room.racks.map(linkOf)).toEqual([0, 0, 0, 0, null]);
  const last = room.racks.at(-1)!;
  expect(connect(room, last, 0)).toBe("no-port");
  const sw = placeSwitch(s, room, 2, 30);
  expect(sw.ok).toBe(true);
  expect(connect(room, last, sw.ok ? sw.id : -1)).toBeNull();
});

test("servers of an unplugged rack serve nobody", () => {
  const s = racks(1);
  const room = s.site.rooms[0]!;
  addServer(s, room, 3, 3, "web");
  sign(s, "web", 1);
  expect(contractStatus(s, s.contracts[0]!).perHourNow).toBeGreaterThan(0);
  connect(room, room.racks[0]!, null);
  const st = contractStatus(s, s.contracts[0]!);
  expect([st.perHourNow, st.down]).toEqual([0, 1]);
});

test("a full storage rack saturates the box cable but not a switch's", () => {
  const s = racks(1);
  const room = s.site.rooms[0]!;
  const rack = room.racks[0]!;
  for (let i = 0; i < 4; i++) addServer(s, room, 3, 3, "storage");
  sign(s, "storage", 4);
  expect(isSlow(s, room, rack)).toBe(true);
  step(s);
  const st = contractStatus(s, s.contracts[0]!);
  expect(st.slow).toBe(4);
  expect(st.perHourNow).toBeCloseTo(40 * NET.slowEarns * 1.1);
  const sw = placeSwitch(s, room, 2, 30);
  connect(room, rack, sw.ok ? sw.id : -1);
  expect(isSlow(s, room, rack)).toBe(false);
});

test("demolishing a switch moves its racks back to the box when it has room", () => {
  const s = racks(1);
  const room = s.site.rooms[0]!;
  const sw = placeSwitch(s, room, 2, 30);
  connect(room, room.racks[0]!, sw.ok ? sw.id : -1);
  expect(demolishAt(s, room, 3, 31)).toBe(true);
  expect(linkOf(room.racks[0]!)).toBe(0);
});

test("latency grows with cable length, a switch hop and the servers stacked above", () => {
  const s = racks(1);
  const room = s.site.rooms[0]!;
  const rack = room.racks[0]!;
  addServer(s, room, 3, 3, "web");
  addServer(s, room, 3, 3, "gpu");
  const [web, gpu] = rack.servers;
  // the top server is at the end of the cable
  expect(latencyMs(room, rack, web!.id) - latencyMs(room, rack, gpu!.id)).toBeCloseTo(4 * NET.msPerU);
  expect(moveInRack(rack, web!.id, 1)).toBe(true);
  expect(rack.servers.map((x) => x.kind)).toEqual(["gpu", "web"]);
  expect(moveInRack(rack, web!.id, 1)).toBe(false);
  const near = latencyMs(room, rack, web!.id);
  rack.y += 20;
  expect(latencyMs(room, rack, web!.id)).not.toBeCloseTo(near);
});

test("a client asking for low latency is unhappy with a far server", () => {
  const s = racks(1);
  const room = s.site.rooms[0]!;
  addServer(s, room, 3, 3, "web");
  s.offers.push({ id: 900, client: "veloce", kind: "web", count: 1, perHour: 30, days: 30, expiresAt: s.minute + 60, maxMs: 1 });
  signOffer(s, 900);
  expect(contractStatus(s, s.contracts[0]!).slow).toBe(1);
  s.contracts[0]!.maxMs = 100;
  expect(contractStatus(s, s.contracts[0]!).slow).toBe(0);
});

test("an attack floods the target's cables, unless a firewall stands on each", () => {
  const s = racks(1);
  const room = s.site.rooms[0]!;
  const rack = room.racks[0]!;
  addServer(s, room, 3, 3, "web");
  addServer(s, room, 3, 3, "storage");
  sign(s, "web", 1);
  const target = s.contracts[0]!.id;
  s.offers.push({ id: 901, client: "bystander", kind: "storage", count: 1, perHour: 30, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 901);
  s.minute += 24 * 60;
  s.event = { kind: "ddos", startsAt: s.minute, endsAt: s.minute + 120, contractId: target };
  expect(silencedSince(s, target)).toBe(s.minute);
  // the neighbour on the same cable suffers too
  expect(isSlow(s, room, rack)).toBe(true);
  expect(buyFirewall(s, rack)).toBeNull();
  expect(silencedSince(s, target)).toBeNull();
  expect(isSlow(s, room, rack)).toBe(false);
});

test("a server can be dropped anywhere in its rack, order kept for the others", async () => {
  const { reorderServer } = await import("../../src/sim/network");
  const rack = { id: 1, no: 1, x: 0, y: 0, hot: false, servers: [1, 2, 3, 4].map((id) => ({ id, kind: "web" as const, contractId: null })) };
  expect(reorderServer(rack, 1, 3)).toBe(true);
  expect(rack.servers.map((s) => s.id)).toEqual([2, 3, 4, 1]);
  expect(reorderServer(rack, 4, 0)).toBe(true);
  expect(rack.servers.map((s) => s.id)).toEqual([4, 2, 3, 1]);
  expect(reorderServer(rack, 4, 0)).toBe(false);
  expect(reorderServer(rack, 99, 0)).toBe(false);
  expect(reorderServer(rack, 2, 99)).toBe(true);
  expect(rack.servers.map((s) => s.id)).toEqual([4, 3, 1, 2]);
});
