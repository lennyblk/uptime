import { climRect, rackRect, switchRect, type Rect } from "../sim/geometry";
import { floodGbps } from "../sim/events";
import { cableGbps, linkCapacity, linkOf, uplinkCapacity, uplinkGbps } from "../sim/network";
import type { GameState, Rack, Room } from "../sim/state";
import { boxPaths, buildNetwork, railPath, pathLength, pathPoint, type BoxEnd, type CableNet, type Pt } from "./cables";
import { DOT, toScreen, type Camera } from "./camera";
import { SERVER_COLOR } from "./equipment";
import { PALETTE as P } from "./palette";

// Every rack has its own network cable, from the network box or from its switch
// (itself cabled to the box); power cables are chained from the cabinet to every
// rack and clim.
interface Cable {
  path: Pt[];
  kind: "rack" | "uplink";
  fromBox: boolean; // starts on a port of the network box
  full: boolean; // asked for more than it carries: this is the bottleneck
  lit: boolean; // belongs to what is selected
}

export interface Links {
  cables: Cable[];
  routes: (Pt[] | null)[]; // indexed like room.racks: from the box to the rack, null when unplugged
  power: CableNet;
}

export function buildLinks(state: GameState, room: Room, selected: number | null = null): Links {
  const cables: Cable[] = [];
  // everything plugged into the box is laid out together, so its ports and lanes never cross
  const direct = room.racks.filter((r) => linkOf(r) === 0);
  const ends: BoxEnd[] = [...room.switches.map((sw) => ({ rect: switchRect(sw), kind: "switch" as const })), ...direct.map((r) => ({ rect: rackRect(r), kind: "rack" as const }))];
  const fromBox = boxPaths(room.net, ends);
  const uplinks = new Map<number, Pt[]>();
  room.switches.forEach((sw, i) => {
    const path = fromBox[i]!;
    uplinks.set(sw.id, path);
    cables.push({ path, kind: "uplink", fromBox: true, full: uplinkGbps(state, room, sw.id) > uplinkCapacity(sw), lit: sw.id === selected });
  });
  const routes = room.racks.map((rack) => {
    const link = linkOf(rack);
    if (link === null) return null;
    const full = cableGbps(state, rack) > linkCapacity(room, rack);
    const lit = rack.id === selected || link === selected;
    if (link === 0) {
      const path = fromBox[room.switches.length + direct.indexOf(rack)]!;
      cables.push({ path, kind: "rack", fromBox: true, full, lit });
      return path;
    }
    const i = room.switches.findIndex((s) => s.id === link);
    const sw = room.switches[i]!;
    const path = railPath(switchRect(sw), rackRect(rack), i + 1);
    cables.push({ path, kind: "rack", fromBox: false, full, lit });
    return [...uplinks.get(sw.id)!, ...path];
  });
  return { cables, routes, power: buildNetwork(room.power, [...room.racks.map(rackRect), ...room.clims.map(climRect)]) };
}

// The cable being laid, from the held end to the pointer.
export function drawCableHint(ctx: CanvasRenderingContext2D, cam: Camera, from: Rect, x: number, y: number): void {
  ctx.save();
  ctx.strokeStyle = P.cold;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  stroke(ctx, cam, [[from.x + from.w / 2, from.y + from.h / 2], [x, y]], 0);
  ctx.restore();
}

function stroke(ctx: CanvasRenderingContext2D, cam: Camera, path: Pt[], shift: number): void {
  const pts = path.map(([x, y]) => toScreen(cam, x + shift, y + shift));
  const bend = 0.8 * DOT * cam.zoom;
  ctx.beginPath();
  ctx.moveTo(...pts[0]!);
  for (let i = 1; i < pts.length - 1; i++) ctx.arcTo(...pts[i]!, ...pts[i + 1]!, bend);
  ctx.lineTo(...pts[pts.length - 1]!);
  ctx.stroke();
}

// Drawn under the equipment, so cables seem to run below the cards.
export function drawLinks(ctx: CanvasRenderingContext2D, cam: Camera, links: Links): void {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(1, 1.5 * cam.zoom);
  ctx.strokeStyle = P.heat;
  ctx.globalAlpha = 0.25;
  for (const s of links.power.segments) stroke(ctx, cam, s, 0.6); // power runs beside the network
  ctx.globalAlpha = 1;
  // plain first, then the selected ones, then the bottlenecks on top of shared rails
  const focus = links.cables.some((c) => c.lit);
  const rank = (c: Cable) => (c.full ? 2 : c.lit ? 1 : 0);
  for (const c of [...links.cables].sort((a, b) => rank(a) - rank(b))) {
    const width = c.kind === "uplink" ? 6 : 3;
    ctx.lineWidth = Math.max(1.5, width * cam.zoom);
    ctx.strokeStyle = c.full ? P.alert : c.lit ? P.cold : P.line2;
    // with a switch or a rack selected, the other cables step back
    ctx.globalAlpha = focus && !c.lit ? 0.18 : 1;
    stroke(ctx, cam, c.path, 0);
  }
  ctx.globalAlpha = 1;
  // the plug in the top of each rack, and the port each cable takes on the box
  const u = DOT * cam.zoom;
  for (const c of links.cables) {
    if (!c.fromBox) continue;
    const [x, y] = toScreen(cam, ...c.path[0]!);
    const side = c.path[1]![0] > c.path[0]![0] ? 1 : -1;
    const ph = (c.kind === "uplink" ? 0.55 : 0.4) * u;
    ctx.fillStyle = c.full ? P.alert : c.lit ? P.cold : P.txt;
    ctx.fillRect(side > 0 ? x - 0.35 * u : x - 0.05 * u, y - ph / 2, 0.4 * u, ph);
  }
  for (const c of links.cables) {
    if (c.kind !== "rack") continue;
    const [x, y] = toScreen(cam, ...c.path[c.path.length - 1]!);
    ctx.fillStyle = c.full ? P.alert : c.lit ? P.cold : P.dim;
    ctx.fillRect(x - 0.6 * u, y - 0.45 * u, 1.2 * u, 0.45 * u);
  }
}

// Requests: dots running from the network box to the servers that answer them.
// Purely visual; the money is counted by the simulation.
interface Packet {
  path: Pt[];
  len: number;
  d: number;
  color: string;
  pace: number; // below 1 on a saturated cable
}

const PER_SERVER_PER_SECOND = 0.5; // packets per contracted server, per real second at ×1
const DOTS_PER_SECOND = 30;
const MAX_PACKETS = 600;

export class Requests {
  private packets: Packet[] = [];
  private dropped = 0; // seconds left of the "requests lost" pulse at the network box

  update(dt: number, speed: number, state: GameState, room: Room, links: Links): void {
    if (speed === 0) return;
    const pace = Math.sqrt(speed);
    for (const p of this.packets) p.d += DOTS_PER_SECOND * p.pace * pace * dt;
    this.packets = this.packets.filter((p) => p.d < p.len);
    this.dropped = Math.max(0, this.dropped - dt);

    const rackIndex = new Map<Rack, number>(room.racks.map((r, i) => [r, i]));
    const chance = PER_SERVER_PER_SECOND * speed * dt;
    for (const rack of room.racks) {
      const route = links.routes[rackIndex.get(rack)!];
      if (!route) continue;
      // an attack: a torrent of red dots down the cable
      const flood = floodGbps(state, rack);
      if (flood > 0 && this.packets.length < MAX_PACKETS && Math.random() < flood * 0.6 * speed * dt) {
        this.packets.push({ path: route, len: pathLength(route), d: 0, color: P.alert, pace: 1.5 });
      }
      for (const s of rack.servers) {
        if (s.contractId === null || this.packets.length >= MAX_PACKETS) continue;
        if (Math.random() < chance) {
          this.packets.push({ path: route, len: pathLength(route), d: 0, color: rack.hot ? P.alert : SERVER_COLOR[s.kind], pace: rack.slow ? 0.35 : 1 });
        }
      }
    }
    // requests for servers a late contract is still missing get nowhere
    for (const c of state.contracts) {
      if (!c.late) continue;
      if (Math.random() < chance * c.count) this.dropped = 0.6;
    }
  }

  draw(ctx: CanvasRenderingContext2D, cam: Camera, room: Room): void {
    const r = Math.max(1.5, 0.3 * DOT * cam.zoom);
    for (const p of this.packets) {
      const [x, y] = pathPoint(p.path, p.d);
      const [sx, sy] = toScreen(cam, x, y);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.dropped > 0) {
      const n = room.net;
      const [cx, cy] = toScreen(cam, n.x + n.w / 2, n.y + n.h / 2);
      ctx.strokeStyle = P.alert;
      ctx.globalAlpha = this.dropped / 0.6;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, (n.h / 2 + 1 + (0.6 - this.dropped) * 3) * DOT * cam.zoom, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}
