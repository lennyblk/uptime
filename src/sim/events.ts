import { inGraceOf } from "./contracts";
import { CONTRACTS } from "../data/contracts";
import { EVENTS } from "../data/events";
import { NET } from "../data/network";
import { pushLog } from "./log";
import { random } from "./random";
import type { EventKind, GameState, Rack, Refusal } from "./state";

const KINDS: EventKind[] = ["heatwave", "powercut", "ddos", "spike"];
const between = (state: GameState, [lo, hi]: [number, number]) => lo + Math.floor(random(state) * (hi - lo + 1));

// The event going on now, not merely announced.
export function running(state: GameState, kind: EventKind): boolean {
  const e = state.event;
  return !!e && e.kind === kind && state.minute >= e.startsAt && state.minute < e.endsAt;
}

// The floor is still being vented after a heat wave.
export const airing = (state: GameState): boolean =>
  state.heatwaveOverAt !== undefined && state.minute < state.heatwaveOverAt + EVENTS.heatwave.airing.minutes;

export function powered(state: GameState): boolean {
  return !running(state, "powercut") || state.minute < state.event!.startsAt + state.ups * EVENTS.upsMinutes;
}

// The racks holding a contract's servers.
const racksOf = (state: GameState, contractId: number) =>
  state.site.rooms.flatMap((room) => room.racks.filter((r) => r.servers.some((s) => s.contractId === contractId)));

// Is an attack on this contract stopped? By the site-wide filter, or by a
// firewall on every one of its racks.
export function shielded(state: GameState, contractId: number): boolean {
  if (state.antiDdos) return true;
  const racks = racksOf(state, contractId);
  return racks.length > 0 && racks.every((r) => r.firewall);
}

// Gbit/s an attack is pouring onto a rack's cable right now.
export function floodGbps(state: GameState, rack: Rack): number {
  const e = state.event;
  if (!e || !running(state, "ddos") || state.antiDdos || rack.firewall || e.contractId === null) return 0;
  const hit = racksOf(state, e.contractId);
  return hit.includes(rack) ? NET.ddosGbps / hit.length : 0;
}

// Since when an event keeps a contract's servers from answering, or null.
export function silencedSince(state: GameState, contractId: number): number | null {
  if (!powered(state)) return state.event!.startsAt + state.ups * EVENTS.upsMinutes;
  if (running(state, "ddos") && state.event!.contractId === contractId && !shielded(state, contractId)) return state.event!.startsAt;
  return null;
}

export function filterAttack(state: GameState): Refusal | null {
  if (!running(state, "ddos")) return null;
  const { filterPrice, filterMinutes } = EVENTS.ddos;
  if (state.cash < filterPrice) return "cash";
  state.cash -= filterPrice;
  state.event!.endsAt = Math.min(state.event!.endsAt, state.minute + filterMinutes);
  return null;
}

// Servers that lost power abruptly do not all come back on their own.
function afterCut(state: GameState): void {
  const e = state.event!;
  if (e.endsAt <= e.startsAt + state.ups * EVENTS.upsMinutes) return;
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      for (const s of rack.servers) {
        if (s.contractId !== null && !s.fault && random(state) < EVENTS.powercut.freezeChance) {
          s.fault = { kind: "freeze", since: state.minute, until: null };
        }
      }
    }
  }
}

function schedule(state: GameState, targets: number[]): void {
  const kind = KINDS[Math.floor(random(state) * KINDS.length)]!;
  const startsAt = state.minute + EVENTS[kind].lead;
  const needsTarget = kind === "ddos" || kind === "spike";
  state.event = {
    kind,
    startsAt,
    endsAt: startsAt + between(state, EVENTS[kind].lasts),
    contractId: needsTarget ? targets[Math.floor(random(state) * targets.length)]! : null,
  };
  pushLog(state, `event-${kind}`);
}

export function stepEvents(state: GameState): void {
  const e = state.event;
  if (e) {
    const gone = e.contractId !== null && !state.contracts.some((c) => c.id === e.contractId);
    if (state.minute < e.endsAt && !gone) return;
    if (e.kind === "powercut") {
      if (e.endsAt <= e.startsAt + state.ups * EVENTS.upsMinutes) state.stats.cutsHeld += 1;
      afterCut(state);
    }
    if (e.kind === "heatwave") state.heatwaveOverAt = state.minute;
    delete state.event;
    pushLog(state, "event-end");
    state.nextEventAt = 0;
    return;
  }
  // like breakdowns, events only trouble a business that is running
  const targets = state.contracts.filter((c) => !inGraceOf(state, c)).map((c) => c.id);
  if (targets.length === 0) return;
  if (!state.nextEventAt) state.nextEventAt = state.minute + between(state, EVENTS.everyMinutes);
  else if (state.minute >= state.nextEventAt) schedule(state, targets);
}
