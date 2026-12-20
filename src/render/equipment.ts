import { NET } from "../data/network";
import { COINS } from "../data/compute";
import { coinOf } from "../sim/compute";
import { linkOf, portsOf, portsUsed, uplinkCapacity, uplinkGbps } from "../sim/network";
import { CLIM, RACK, SERVERS, type ServerKind } from "../data/equipment";
import { fmtKw, fmtTemp, t } from "../i18n";
import { objectAt, type Refusal } from "../sim/actions";
import { switchRect, climRect, rackRect, type Rect } from "../sim/geometry";
import { isThrottled, isWarm, rackTemp } from "../sim/heat";
import { rackKw, rackU } from "../sim/power";
import type { GameState, Switch, Clim, Rack, Room } from "../sim/state";
import { toolOrigin, type Tool } from "../ui/tool";
import { DOT, toScreen, type Camera } from "./camera";
import { FONT, PALETTE as P } from "./palette";
import { fitText, roundRect } from "./shapes";

export const SERVER_COLOR: Record<ServerKind, string> = { web: P.web, storage: P.storage, gpu: P.gpu };

// Each server as a slice of the rack's height (0 = bottom, 1 = top), sized by its U.
export function serverBands(rack: Rack): { kind: ServerKind; from: number; to: number; contractId: number | null; serverId: number }[] {
  let u = 0;
  return rack.servers.map((s) => {
    const from = u / RACK.u;
    u += SERVERS[s.kind].u;
    return { kind: s.kind, from, to: u / RACK.u, contractId: s.contractId, serverId: s.id };
  });
}

// Screen box of a footprint, inset a little so neighbours never touch visually.
function box(cam: Camera, r: Rect, inset: number): [number, number, number, number] {
  const ds = DOT * cam.zoom;
  const [sx, sy] = toScreen(cam, r.x, r.y);
  const p = inset * ds;
  return [sx + p, sy + p, r.w * ds - 2 * p, r.h * ds - 2 * p];
}

function fontPx(cam: Camera): number {
  return Math.round(11 * Math.min(1.3, cam.zoom * 1.1));
}

function setFont(ctx: CanvasRenderingContext2D, px: number): void {
  ctx.font = `${px}px ${FONT}`;
  ctx.textBaseline = "middle";
}

// A line with a label on the left and a value on the right. The label falls
// back to shorter forms, then the value is dropped, so they never overlap.
function pair(
  ctx: CanvasRenderingContext2D, left: number, right: number, y: number,
  labels: string[], labelColor: string, value: string, valueColor: string,
): void {
  const room = right - left;
  const gap = 6;
  const vw = ctx.measureText(value).width;
  let label = labels.find((l) => ctx.measureText(l).width + gap + vw <= room);
  let showValue = true;
  if (label === undefined) {
    showValue = false;
    label = labels.find((l) => ctx.measureText(l).width <= room);
  }
  if (label !== undefined) {
    ctx.fillStyle = labelColor;
    ctx.fillText(label, left, y);
  }
  if (showValue) {
    ctx.fillStyle = valueColor;
    ctx.textAlign = "right";
    ctx.fillText(value, right, y);
    ctx.textAlign = "left";
  }
}

// The well of a rack's servers, in screen pixels.
function slotArea(cam: Camera, rack: Rack): { sx: number; sy: number; sw: number; sh: number } {
  const [x, y, w, h] = box(cam, rackRect(rack), 0.25);
  const fs = fontPx(cam);
  const pad = Math.max(2, DOT * cam.zoom * 0.35);
  const margin = fs >= 8 ? fs + pad : pad * 0.5; // header and footer
  return { sx: x + pad, sy: y + margin, sw: w - 2 * pad, sh: h - 2 * margin };
}

// The server drawn under a screen height in a rack, if any.
export function serverAt(cam: Camera, rack: Rack, screenY: number): number | null {
  const { sy, sh } = slotArea(cam, rack);
  const up = 1 - (screenY - sy - 2) / (sh - 4); // bands stack from the bottom
  return serverBands(rack).find((b) => up >= b.from && up < b.to)?.serverId ?? null;
}

function drawRack(ctx: CanvasRenderingContext2D, room: Room, rack: Rack, cam: Camera, state: "none" | "hover" | "selected", clients: Clients, picked: number | null): void {
  const ds = DOT * cam.zoom;
  const [x, y, w, h] = box(cam, rackRect(rack), 0.25);
  const hot = isThrottled(room, rack);
  const warm = !hot && isWarm(room, rack);
  const fs = fontPx(cam);
  const text = fs >= 8;
  const pad = Math.max(2, ds * 0.35);

  roundRect(ctx, x, y, w, h, 6 * cam.zoom);
  ctx.fillStyle = P.panel;
  ctx.fill();
  ctx.strokeStyle = state === "selected" ? P.hi : hot ? P.alert : warm ? P.heat : state === "hover" ? P.txt : P.line2;
  ctx.lineWidth = state === "selected" ? 2 : 1;
  ctx.stroke();
  const sold = rack.servers.flatMap((s) => (s.contractId === null ? [] : [clients.get(s.contractId)]));
  // a mining rack wears a gold frame, a platform one a lime frame
  if ((rack.compute || rack.ai) && state !== "selected" && !hot) {
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = rack.ai ? P.ai : P.gold;
    ctx.lineWidth = 1;
    roundRect(ctx, x, y, w, h, 6 * cam.zoom);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (sold.length > 0 && sold.every((c) => c?.grouped) && state !== "selected" && !hot) {
    ctx.save();
    ctx.shadowColor = P.cold;
    ctx.shadowBlur = 14 * cam.zoom;
    ctx.strokeStyle = P.cold;
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, h, 6 * cam.zoom);
    ctx.stroke();
    ctx.restore();
  }

  if (text) {
    setFont(ctx, fs);
    const temp = rackTemp(room, rack);
    const auto = `${rack.compute ? " €" : ""}${rack.ai ? " IA" : ""}${rack.watchdog ? " ↻" : ""}${rack.firewall ? " ⛨" : ""}`;
    pair(ctx, x + pad, x + w - pad, y + pad / 2 + fs / 2,
      [t("log.rack", { n: rack.no }), t("log.rackShort", { n: rack.no })], P.hi,
      hot || warm ? `⚠ ${fmtTemp(temp)}` : fmtTemp(temp), hot ? P.alert : warm ? P.heat : P.dim);
    pair(ctx, x + pad, x + w - pad, y + h - pad / 2 - fs / 2,
      [`${rackU(rack)}/${RACK.u}U${auto}`, `${rackU(rack)}U${auto}`], P.dim,
      fmtKw(rackKw(rack)), hot ? P.alert : P.dim);
  }

  // the slots: an empty well with each server as a coloured band, bottom up
  const { sx, sy, sw, sh } = slotArea(cam, rack);
  roundRect(ctx, sx, sy, sw, sh, 3 * cam.zoom);
  ctx.fillStyle = P.bg;
  ctx.fill();
  ctx.strokeStyle = P.line;
  ctx.lineWidth = 1;
  ctx.stroke();
  const inner = sh - 4;
  const blink = Math.floor(performance.now() / 400) % 2 === 0;
  const gap = inner / RACK.u > 3 ? 1 : 0;
  // a server under contract is solid and names its client; a free one is only outlined
  for (const b of serverBands(rack)) {
    const top = sy + 2 + inner * (1 - b.to);
    const bh = Math.max(1, inner * (b.to - b.from) - gap);
    const contract = b.contractId === null ? undefined : clients.get(b.contractId);
    const client = contract?.client;
    const color = SERVER_COLOR[b.kind];
    const fault = rack.servers.find((s) => s.id === b.serverId)?.fault;
    const mining = (rack.compute || rack.ai) && client === undefined && !fault && linkOf(rack) !== null;
    const tint = rack.ai ? P.ai : P.gold;
    if (mining) {
      // at work: gold (lime for the platform), with stripes running across it
      ctx.save();
      ctx.beginPath();
      ctx.rect(sx + 2, top, sw - 4, bh);
      ctx.clip();
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = tint;
      ctx.fillRect(sx + 2, top, sw - 4, bh);
      ctx.globalAlpha = 0.14;
      const step = Math.max(8, 11 * cam.zoom);
      const run = ((performance.now() / 40) % step);
      ctx.strokeStyle = tint;
      ctx.lineWidth = Math.max(1, step / 5);
      ctx.beginPath();
      for (let k = -bh - step; k < sw + bh; k += step) {
        ctx.moveTo(sx + k + run, top + bh);
        ctx.lineTo(sx + k + run + bh, top);
      }
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = tint;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 2.5, top + 0.5, sw - 5, Math.max(0, bh - 1));
      ctx.globalAlpha = 1;
      ctx.fillStyle = color; // its kind, on the edge
      ctx.fillRect(sx + 2, top, Math.max(2, sw * 0.05), bh);
    } else if (client !== undefined) {
      ctx.globalAlpha = fault && fault.until !== null ? 0.45 : 1; // off: rebooting or moving
      ctx.fillStyle = color;
      ctx.fillRect(sx + 2, top, sw - 4, bh);
      ctx.globalAlpha = 1;
    } else {
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = color;
      ctx.fillRect(sx + 2, top, sw - 4, bh);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(sx + 2.5, top + 0.5, sw - 5, Math.max(0, bh - 1));
    }
    // the label shrinks to what fits: kind · client #n, client #n, then #n alone,
    // which stays readable far out so a contract can be spotted without zooming
    const bandFs = Math.min(Math.max(fs, 8), Math.floor(bh - 2));
    if (bandFs >= 6) {
      ctx.fillStyle = client !== undefined ? P.bg : mining ? tint : color;
      setFont(ctx, bandFs);
      const room = sw - 4 - Math.max(2, pad * 0.6) * 2;
      const x0 = sx + 2 + Math.max(2, pad * 0.6);
      const kind = t(`short.${b.kind}`);
      const tag = contract ? `#${contract.no}` : "";
      const coin = rack.ai ? t("ai.short") : COINS[coinOf(rack)].ticker;
      const options = contract ? [`${kind} · ${client} ${tag}`, `${client} ${tag}`, tag]
        : mining ? [`${kind} · ${t(rack.ai ? "ai.serving" : "card.computing")} ${coin}`, `${t(rack.ai ? "ai.serving" : "card.computing")} ${coin}`, coin]
        : text ? [kind] : [];
      const label = options.find((o) => ctx.measureText(o).width <= room);
      if (label) ctx.fillText(label, x0, top + bh / 2);
    }
    // tidiness, for contracts of several servers: a solid edge when gathered
    // (flashing white when it has just become so), a broken amber frame when not
    if (contract?.grouped !== undefined) {
      if (contract.grouped) {
        ctx.fillStyle = P.hi;
        ctx.fillRect(sx + 2, top, Math.max(2, sw * 0.05), bh);
        if (contract.flash > 0) {
          ctx.globalAlpha = 0.7 * contract.flash;
          ctx.fillRect(sx + 2, top, sw - 4, bh);
          ctx.globalAlpha = 1;
        }
      } else {
        ctx.strokeStyle = P.heat;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 2]);
        ctx.strokeRect(sx + 2.5, top + 0.5, sw - 5, Math.max(0, bh - 1));
        ctx.setLineDash([]);
      }
    }
    if (b.serverId === picked) {
      ctx.strokeStyle = P.hi;
      ctx.lineWidth = 2;
      ctx.strokeRect(sx + 1, top - 1, sw - 2, bh + 2);
    }
    // the fault light at the end of the server, as on real hardware
    if (fault && (fault.until !== null || blink)) {
      const r = Math.max(2.5, Math.min(bh * 0.32, 6));
      ctx.beginPath();
      ctx.arc(sx + sw - 2 - r - 1, top + bh / 2, r, 0, Math.PI * 2);
      ctx.fillStyle = fault.until === null ? P.alert : P.heat;
      ctx.fill();
      ctx.strokeStyle = P.bg;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
}

// A "!" on the corner of broken equipment, blinking until someone takes care of it.
function alarm(ctx: CanvasRenderingContext2D, cam: Camera, r: Rect, repairing: boolean): void {
  if (!repairing && Math.floor(performance.now() / 400) % 2 === 1) return;
  const [x, y] = toScreen(cam, r.x + r.w, r.y);
  const radius = Math.max(8, DOT * cam.zoom * 0.7);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = repairing ? P.heat : P.alert;
  ctx.fill();
  ctx.fillStyle = P.bg;
  setFont(ctx, radius * 1.3);
  const m = ctx.measureText("!").width;
  ctx.fillText("!", x - m / 2, y);
}

function climCenter(cam: Camera, c: Rect): [number, number] {
  return toScreen(cam, c.x + c.w / 2, c.y + c.h / 2);
}

function drawClim(ctx: CanvasRenderingContext2D, c: Clim, cam: Camera, state: "none" | "hover" | "selected"): void {
  const ds = DOT * cam.zoom;
  const [x, y, w, h] = box(cam, climRect(c), 0.15);
  roundRect(ctx, x, y, w, h, 6 * cam.zoom);
  ctx.fillStyle = P.panel;
  ctx.fill();
  ctx.strokeStyle = state === "selected" ? P.hi : P.cold;
  ctx.lineWidth = state === "selected" ? 2 : 1;
  ctx.stroke();

  const fs = fontPx(cam);
  const text = fs >= 8;
  const cx = x + w / 2;
  const cy = text ? y + h * 0.4 : y + h / 2;
  const r = Math.min(w, h) * (text ? 0.26 : 0.32);
  ctx.strokeStyle = P.cold;
  ctx.lineWidth = Math.max(1, cam.zoom * 1.5);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  // three curved blades
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(
      cx + Math.cos(a + 0.6) * r * 0.7, cy + Math.sin(a + 0.6) * r * 0.7,
      cx + Math.cos(a) * r * 0.85, cy + Math.sin(a) * r * 0.85,
    );
  }
  ctx.stroke();
  if (text) {
    setFont(ctx, Math.max(8, fs - 1));
    ctx.fillStyle = P.cold;
    ctx.textAlign = "center";
    fitText(ctx, `${Math.round(c.removedKw)}/${CLIM.coolKw} kW`, cx, y + h - ds * 0.45, w - 4);
    ctx.textAlign = "left";
  }
}

function drawRange(ctx: CanvasRenderingContext2D, cam: Camera, c: Rect): void {
  const [cx, cy] = climCenter(cam, c);
  ctx.strokeStyle = P.cold;
  ctx.globalAlpha = 0.7;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, CLIM.range * DOT * cam.zoom, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

// hoverId: equipment under the pointer, outlined and with its clim range shown like the selection's.
// By contract id. grouped: undefined for single-server contracts.
export type Clients = Map<number, { client: string; no: number; grouped?: boolean; flash: number }>;

function drawSwitch(ctx: CanvasRenderingContext2D, game: GameState, room: Room, sw: Switch, cam: Camera, state: "none" | "hover" | "selected"): void {
  const [x, y, w, h] = box(cam, switchRect(sw), 0.15);
  const full = uplinkGbps(game, room, sw.id) > uplinkCapacity(sw);
  roundRect(ctx, x, y, w, h, 5 * cam.zoom);
  ctx.fillStyle = P.panel;
  ctx.fill();
  ctx.strokeStyle = state === "selected" ? P.hi : full ? P.alert : state === "hover" ? P.txt : P.dim;
  ctx.lineWidth = state === "selected" ? 2 : 1;
  ctx.stroke();
  const fs = fontPx(cam);
  if (fs < 8) return;
  setFont(ctx, Math.max(8, fs - 1));
  ctx.textAlign = "center";
  ctx.fillStyle = P.txt;
  fitText(ctx, `switch ${sw.no}${sw.upgraded ? " +" : ""}`, x + w / 2, y + h * 0.35, w - 4);
  ctx.fillStyle = full ? P.alert : P.dim;
  fitText(ctx, `${portsUsed(room, sw.id)}/${portsOf(room, sw.id)}`, x + w / 2, y + h * 0.72, w - 4);
  ctx.textAlign = "left";
}

export function drawEquipment(
  ctx: CanvasRenderingContext2D,
  room: Room,
  cam: Camera,
  selectedId: number | null,
  hoverId: number | null = null,
  clients: Clients = new Map(),
  picked: number | null = null, // the selected server
  game?: GameState,
): void {
  const stateOf = (id: number) => (id === selectedId ? "selected" : id === hoverId ? "hover" : "none");
  for (const r of room.racks) drawRack(ctx, room, r, cam, stateOf(r.id), clients, picked);
  for (const c of room.clims) drawClim(ctx, c, cam, stateOf(c.id));
  if (game) for (const s of room.switches) drawSwitch(ctx, game, room, s, cam, stateOf(s.id));
  // the selected switch's racks are framed, so its reach reads at a glance
  if (room.switches.some((s) => s.id === selectedId)) {
    for (const r of room.racks.filter((x) => linkOf(x) === selectedId)) {
      const [x, y, w, h] = box(cam, rackRect(r), -0.3);
      roundRect(ctx, x, y, w, h, 9 * cam.zoom);
      ctx.strokeStyle = P.cold;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  // a rack with servers and no cable serves nobody: seen from far out
  for (const r of room.racks) if (linkOf(r) === null) alarm(ctx, cam, rackRect(r), false);
  // a broken clim has no client to report it: it gets a mark visible from far out
  for (const c of room.clims) if (c.fault) alarm(ctx, cam, climRect(c), c.fault.until !== null);
  for (const c of room.clims) {
    if (c.id === selectedId || c.id === hoverId) drawRange(ctx, cam, climRect(c));
  }
}

// Where the current build tool would act for a pointer at (px, py) in dots:
// the footprint to place, or the rack that would take the server.
// Cold when allowed, alert when refused.
export function drawGhost(
  ctx: CanvasRenderingContext2D,
  room: Room,
  cam: Camera,
  tool: Tool,
  px: number,
  py: number,
  refusal: Refusal | null,
): void {
  if (tool.kind !== "build" || refusal === "outside") return;
  const color = refusal === null ? P.cold : P.alert;
  let area: Rect | null = null;
  if (tool.item === "rack" || tool.item === "clim" || tool.item === "switch") {
    const [x, y] = toolOrigin(tool, px, py);
    const size = tool.item === "rack" ? RACK : tool.item === "clim" ? CLIM : NET.switch;
    area = { x, y, w: size.w, h: size.h };
  } else {
    const at = objectAt(room, px, py);
    if (at?.kind === "rack") area = rackRect(at.rack);
  }
  if (!area) return;
  if (tool.item === "web" || tool.item === "storage" || tool.item === "gpu") {
    const at = objectAt(room, px, py);
    if (at?.kind === "rack") drawServerPreview(ctx, cam, at.rack, tool.item, refusal === null);
  }
  const [x, y, w, h] = box(cam, area, 0.15);
  roundRect(ctx, x, y, w, h, 6 * cam.zoom);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
  if (tool.item === "clim") drawRange(ctx, cam, area);
}

// The room a server would take in a rack, drawn where it would go: on top of
// the servers already there. When it does not fit, the free space left is
// shown in alert instead, with how much is missing.
export function drawServerPreview(ctx: CanvasRenderingContext2D, cam: Camera, rack: Rack, kind: ServerKind, ok: boolean): void {
  const { sx, sy, sw, sh } = slotArea(cam, rack);
  const inner = sh - 4;
  const used = rackU(rack);
  const u = SERVERS[kind].u;
  const free = RACK.u - used;
  const fits = u <= free;
  const color = fits && ok ? SERVER_COLOR[kind] : P.alert;
  const bottom = sy + 2 + inner * (1 - used / RACK.u);
  const top = sy + 2 + inner * (1 - Math.min(RACK.u, used + u) / RACK.u);
  const bh = bottom - top;
  if (bh > 0) {
    ctx.globalAlpha = 0.25 + 0.15 * Math.sin(performance.now() / 180);
    ctx.fillStyle = color;
    ctx.fillRect(sx + 2, top, sw - 4, bh);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(sx + 2.5, top + 0.5, sw - 5, Math.max(0, bh - 1));
    ctx.setLineDash([]);
  }
  // the label sits in the band when there is room, otherwise on a dark tag at the well's top
  const fs = Math.max(9, fontPx(cam));
  setFont(ctx, fs);
  const label = fits ? t("ghost.u", { u }) : t("ghost.noRoom", { u, free });
  const lw = ctx.measureText(label).width;
  const inside = bh >= fs + 2 && lw <= sw - 8;
  const ly = inside ? top + bh / 2 : sy + fs / 2 + 4;
  const lx = sx + sw / 2 - lw / 2;
  if (!inside) {
    roundRect(ctx, lx - 4, ly - fs / 2 - 3, lw + 8, fs + 6, 3);
    ctx.fillStyle = P.bg;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.fillStyle = inside ? P.hi : color;
  ctx.fillText(label, lx, ly);
}
