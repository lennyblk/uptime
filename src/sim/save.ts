import { createMarket } from "./market";
import type { GameState, Room } from "./state";

const GAME = "uptime";
const FORMER_NAMES = ["provider-manager"]; // the game's name in older saves
const VERSION = 2;

// MIGRATIONS[v] turns a saved state of version v into one of version v + 1.
// When the save format changes: bump VERSION and add the step from the
// previous one, so every save ever made still loads.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Migration = (state: any) => any;
export const MIGRATIONS: Record<number, Migration> = {
  // 1 → 2: compute racks and their market. Which help was shown moved out of
  // the save, to the player's browser (ui/tips.ts).
  1: ({ rackSeen: _r, faultSeen: _f, ...s }) => ({
    ...s,
    stats: { goodReplies: 0, happyEnds: 0, cleanMinutes: 0, cutsHeld: 0, ...s.stats, computeEarned: 0 },
    market: createMarket(Number.isFinite(s.rng) ? s.rng : 1),
  }),
};

// A saved state brought up to the current version, or null if it cannot be.
export function migrate(state: unknown, from: unknown, steps: Record<number, Migration> = MIGRATIONS, to = VERSION): unknown {
  if (typeof from !== "number" || !Number.isInteger(from) || from < 1 || from > to) return null;
  let s = state;
  for (let v = from; v < to; v++) {
    const up = steps[v];
    if (!up) return null;
    s = up(s);
  }
  return s;
}

// The whole game as text. The heat scratch buffer is working memory, not saved.
export function serialize(state: GameState): string {
  const rooms = state.site.rooms.map(({ scratch: _, temp, ...room }) => ({ ...room, temp: Array.from(temp) }));
  return JSON.stringify({ game: GAME, version: VERSION, state: { ...state, site: { ...state.site, rooms } } });
}

// The game held by a save file, or null if the text is not one.
export function deserialize(text: string): GameState | null {
  try {
    const file = JSON.parse(text);
    if (file?.game !== GAME && !FORMER_NAMES.includes(file?.game)) return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = migrate(file.state, file.version) as any;
    if (!s || typeof s !== "object") return null;
    const numbers = [s.minute, s.cash, s.reputation, s.nextId, s.rng, s.nextContractNo, s.site.capKw];
    const lists = [s.log, s.offers, s.contracts, s.site.rooms];
    if (!numbers.every(Number.isFinite) || !lists.every(Array.isArray) || s.site.rooms.length === 0) return null;
    const rooms: Room[] = [];
    for (const r of s.site.rooms) {
      if (!Array.isArray(r.racks) || !Array.isArray(r.clims) || r.temp.length !== r.cw * r.ch) return null;
      rooms.push({ ...r, switches: r.switches ?? [], temp: Float32Array.from(r.temp), scratch: new Float32Array(r.temp.length) });
    }
    // saves made before breakdowns have no satisfaction nor reputation history
    const contracts = s.contracts.map((c: object) => ({ satisfaction: 100, ...c }));
    return { ...s, repEvents: s.repEvents ?? [], mails: s.mails ?? [], monitoring: s.monitoring ?? false, spares: s.spares ?? 0, techs: s.techs ?? 0, techBusy: s.techBusy ?? [], autoSupport: s.autoSupport ?? false, ups: s.ups ?? 0, antiDdos: s.antiDdos ?? false, nextEventAt: s.nextEventAt ?? 0, goalsDone: s.goalsDone ?? [], stats: s.stats ?? { goodReplies: 0, happyEnds: 0, cleanMinutes: 0, cutsHeld: 0 }, contracts, site: { ...s.site, rooms } };
  } catch {
    return null;
  }
}
