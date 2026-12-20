import { expect, test } from "vitest";
import { CONFIG } from "../../src/data/config";
import { createGameState, type Rack, type Server } from "../../src/sim/state";
import { canDraw, rackKw, rackU, usedKw } from "../../src/sim/power";
import type { ServerKind } from "../../src/data/equipment";

let id = 1000;
const srv = (kind: ServerKind): Server => ({ id: id++, kind, contractId: null });
const rack = (x: number, y: number, kinds: ServerKind[]): Rack => ({ id: id++, no: 1, x, y, servers: kinds.map(srv), hot: false });

test("a new game starts with one empty room and the design's values", () => {
  const s = createGameState();
  expect(s.site.rooms).toHaveLength(1);
  const room = s.site.rooms[0]!;
  expect([room.w, room.h]).toEqual([400, 225]);
  // both fixtures start near the middle of the floor, the cabinet left of the network box
  expect(room.net).toEqual({ x: 197, y: 107, w: 5, h: 10 });
  expect(room.power).toEqual({ x: 189, y: 108, w: 5, h: 8 });
  expect(room.temp).toHaveLength(200 * 113);
  expect([...room.temp].every((v) => v === 24)).toBe(true);
  expect(room.racks).toEqual([]);
  expect(room.clims).toEqual([]);
  expect(s.site.capKw).toBe(48);
  expect(s.cash).toBe(CONFIG.startCash);
  expect(s.reputation).toBe(CONFIG.startReputation);
  expect(s.minute).toBe(480);
});

test("rack power and height come from its servers", () => {
  const r = rack(1, 1, ["web", "web", "storage"]);
  expect(rackKw(r)).toBeCloseTo(1.3, 10);
  expect(rackU(r)).toBe(4);
});

test("used power counts servers and clims", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  room.racks.push(rack(1, 1, ["web", "web", "storage"]));
  room.clims.push({ id: id++, x: 5, y: 5, removedKw: 0 }, { id: id++, x: 9, y: 5, removedKw: 0 });
  expect(usedKw(s.site)).toBeCloseTo(11.3, 10);
});

test("drawing exactly up to the cap is allowed, beyond is not", () => {
  const s = createGameState();
  const room = s.site.rooms[0]!;
  for (let i = 0; i < 8; i++) room.clims.push({ id: id++, x: i, y: 0, removedKw: 0 });
  room.racks.push(rack(1, 2, [...Array<ServerKind>(12).fill("web"), "storage"]));
  expect(usedKw(s.site)).toBeCloseTo(44.8, 10);
  expect(canDraw(s.site, 3.2)).toBe(true);
  expect(canDraw(s.site, 3.21)).toBe(false);
});

test("float drift in kW sums does not block an exact fit on the cap", () => {
  const s = createGameState();
  s.site.capKw = 3.5;
  s.site.rooms[0]!.racks.push(rack(1, 1, Array<ServerKind>(9).fill("web")));
  // 9 × 0.35 sums to 3.1500000000000004 in floating point
  expect(canDraw(s.site, 0.35)).toBe(true);
});
