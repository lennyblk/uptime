import { SERVERS } from "../data/equipment";
import { NET } from "../data/network";
import { floodGbps } from "./events";
import { rackRect, switchRect, type Rect } from "./geometry";
import type { GameState, Rack, Refusal, Room, Switch } from "./state";

// Where a rack's cable goes: 0 for the network box, a switch's id, or null when
// unplugged. Saves made before cabling have no value: the box.
export const linkOf = (r: Rack): number | null => (r.link === undefined ? 0 : r.link);

const switchOf = (room: Room, target: number | null) => room.switches.find((s) => s.id === target);
export const portsOf = (room: Room, target: number): number =>
  target === 0 ? NET.boxPorts : switchOf(room, target)?.upgraded ? NET.upgrade.ports : NET.switchPorts;
export const uplinkCapacity = (sw: Switch): number => (sw.upgraded ? NET.upgrade.uplink : NET.uplink);
export const portsUsed = (room: Room, target: number): number => room.racks.filter((r) => linkOf(r) === target).length;

export function upgradeSwitch(state: GameState, sw: Switch): Refusal | null {
  if (sw.upgraded) return null;
  if (state.cash < NET.upgrade.price) return "cash";
  state.cash -= NET.upgrade.price;
  sw.upgraded = true;
  return null;
}

// Plugs a rack into the box (0) or a switch, or unplugs it (null).
export function connect(room: Room, rack: Rack, target: number | null): Refusal | null {
  if (linkOf(rack) === target) return null;
  if (target !== null && portsUsed(room, target) >= portsOf(room, target)) return "no-port";
  rack.link = target;
  return null;
}

// What a rack's working servers ask of its cable: those under contract, and
// in a compute rack the free ones too.
export function rackGbps(rack: Rack): number {
  let sum = 0;
  for (const s of rack.servers) if ((s.contractId !== null || rack.compute || rack.ai) && !s.fault) sum += NET.gbps[s.kind];
  return sum;
}

export const linkCapacity = (room: Room, rack: Rack): number =>
  linkOf(rack) === 0 ? NET.boxLink : switchOf(room, linkOf(rack))?.upgraded ? NET.upgrade.link : NET.switchLink;

// What actually runs down a rack's cable: its clients' traffic and any attack.
export const cableGbps = (state: GameState, rack: Rack): number => rackGbps(rack) + floodGbps(state, rack);

export function uplinkGbps(state: GameState, room: Room, switchId: number): number {
  return room.racks.filter((r) => linkOf(r) === switchId).reduce((n, r) => n + cableGbps(state, r), 0);
}

// Is what a rack sends more than its cable, or its switch's uplink, can carry?
export function isSlow(state: GameState, room: Room, rack: Rack): boolean {
  const link = linkOf(rack);
  if (link === null) return false;
  const own = cableGbps(state, rack);
  if (own > linkCapacity(room, rack) + 1e-9) return true;
  return link !== 0 && own > 0 && uplinkGbps(state, room, link) > uplinkCapacity(switchOf(room, link)!) + 1e-9;
}

const centre = (r: Rect): [number, number] => [r.x + r.w / 2, r.y + r.h / 2];
const dots = (a: Rect, b: Rect) => Math.abs(centre(a)[0] - centre(b)[0]) + Math.abs(centre(a)[1] - centre(b)[1]);

// How long a server takes to answer: the cable from the box to its rack (through
// its switch), then down the rack: the cable comes in at the top, so every U
// stacked above the server is in the way.
export function latencyMs(room: Room, rack: Rack, serverId: number): number {
  const sw = room.switches.find((s) => s.id === rack.link);
  const length = sw ? dots(room.net, switchRect(sw)) + dots(switchRect(sw), rackRect(rack)) : dots(room.net, rackRect(rack));
  let above = 0;
  for (let i = rack.servers.length - 1; i >= 0 && rack.servers[i]!.id !== serverId; i--) above += SERVERS[rack.servers[i]!.kind].u;
  return length * NET.msPerDot + (sw ? NET.msPerHop : 0) + above * NET.msPerU;
}

// Moves a server to another place in its rack (index 0 is the bottom). Order
// is latency: the cable comes in at the top.
export function reorderServer(rack: Rack, serverId: number, index: number): boolean {
  const i = rack.servers.findIndex((s) => s.id === serverId);
  if (i < 0) return false;
  const to = Math.max(0, Math.min(rack.servers.length - 1, index));
  if (to === i) return false;
  const [server] = rack.servers.splice(i, 1);
  rack.servers.splice(to, 0, server!);
  return true;
}

// Swaps a server with its neighbour: by 1 is up, -1 is down.
export function moveInRack(rack: Rack, serverId: number, by: 1 | -1): boolean {
  const i = rack.servers.findIndex((s) => s.id === serverId);
  const j = i + by;
  if (i < 0 || j < 0 || j >= rack.servers.length) return false;
  [rack.servers[i], rack.servers[j]] = [rack.servers[j]!, rack.servers[i]!];
  return true;
}
