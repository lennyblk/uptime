import { SERVERS, type ServerKind } from "../data/equipment";
import { FAULTS } from "../data/faults";
import { BASE_PARTS, PART_KINDS, PARTS, type PartKind, type Parts, type Tier } from "../data/parts";
import { canDraw } from "./power";
import type { GameState, Rack, Refusal, Server } from "./state";

export const partsOf = (s: { parts?: Parts }): Parts => s.parts ?? BASE_PARTS;

// How much work a server does next to a base one of its kind: 1 or more.
export function perfOf(kind: ServerKind, parts: Parts): number {
  let p = 1;
  for (const k of PART_KINDS) p += (parts[k] - 1) * PARTS.perf[kind][k];
  return p;
}
export const serverPerf = (s: Server): number => perfOf(s.kind, partsOf(s));

export function kwOf(kind: ServerKind, parts: Parts): number {
  let f = 1;
  for (const k of PART_KINDS) f += (parts[k] - 1) * PARTS.kw[k];
  return SERVERS[kind].kw * f;
}
export const serverKw = (s: Server): number => kwOf(s.kind, partsOf(s));

// What one part of a tier adds to the server's price.
export function partPrice(kind: ServerKind, part: PartKind, tier: Tier): number {
  const two = SERVERS[kind].price * PARTS.price[part];
  return tier === 1 ? 0 : tier === 2 ? two : two * (1 + PARTS.tier3);
}

export function priceOf(kind: ServerKind, parts: Parts): number {
  let p = SERVERS[kind].price;
  for (const k of PART_KINDS) p += partPrice(kind, k, parts[k]);
  return Math.round(p);
}
export const serverPrice = (s: Server): number => priceOf(s.kind, partsOf(s));

const same = (a: Parts, b: Parts) => PART_KINDS.every((k) => a[k] === b[k]);

// Stores parts on a server only when they differ from the base ones.
export function setParts(s: Server, parts: Parts): void {
  if (same(parts, BASE_PARTS)) delete s.parts;
  else s.parts = { ...parts };
}

// What replacing a dead part costs.
export function replacePrice(s: Server): number {
  const part = s.fault?.part ?? "disk";
  return Math.round(FAULTS.partPrice[s.kind] * PARTS.replace[partsOf(s)[part]]);
}

// The part that dies, by chance; a better power supply breaks less often.
export const partFaultFactor = (s: Server): number => PARTS.psuFaults[partsOf(s).psu];

// Fits a better (or other) part on a server in place: the player pays the
// new part, the old one is not taken back, and a working server is off a while.
export function swapPart(state: GameState, rack: Rack, serverId: number, part: PartKind, tier: Tier): Refusal | null {
  const s = rack.servers.find((x) => x.id === serverId);
  if (!s || s.fault) return null;
  const now = partsOf(s);
  if (now[part] === tier) return null;
  const price = Math.round(partPrice(s.kind, part, tier));
  if (state.cash < price) return "cash";
  const extra = kwOf(s.kind, { ...now, [part]: tier }) - kwOf(s.kind, now);
  if (extra > 0 && !canDraw(state.site, extra)) return "power";
  state.cash -= price;
  setParts(s, { ...now, [part]: tier });
  s.fault = { kind: "swap", since: state.minute, until: state.minute + PARTS.swapMinutes };
  return null;
}
