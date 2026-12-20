import { CONFIG } from "../data/config";
import { BASE_PARTS } from "../data/parts";
import { inside, taken } from "./actions";
import { createMarket } from "./market";
import { createRecruits, techsToStaff } from "./staff";
import type { GameState, Room } from "./state";

const GAME = "uptime";
const FORMER_NAMES = ["provider-manager"]; // the game's name in older saves
const VERSION = 8;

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
  // 2 → 3: a bigger network box, with a port for each cable. It grows around
  // its centre where the floor is free, and keeps its old size otherwise.
  2: (s) => ({ ...s, site: { ...s.site, rooms: s.site.rooms.map((room: Room) => ({ ...room, net: grownBox(room) })) } }),
  // 3 → 4: a team of named people instead of a count of technicians.
  3: ({ techs, techBusy: _b, ...s }) => {
    const ids = { rng: Number.isFinite(s.rng) ? s.rng : 1, nextId: s.nextId };
    const staff = techsToStaff(ids, Number.isInteger(techs) ? techs : 0);
    return { ...s, nextId: ids.nextId, staff, recruits: createRecruits(ids.rng) };
  },
  // 4 → 5: the AI platform, not launched yet.
  4: (s) => ({ ...s, ai: { launched: false, since: 0, price: "mid", users: 0, level: 1, training: null, history: [], earned: 0 } }),
  // 5 → 6: several AI services, one per market. A platform already running
  // becomes a chat assistant, and its racks serve it.
  5: (s) => {
    const old = s.ai ?? {};
    const id = s.nextId;
    const products = old.launched ? [{ id, kind: "llm", name: "Nexora", since: old.since ?? 0, price: old.price ?? "mid", users: old.users ?? 0, level: old.level ?? 1, training: old.training ?? null, history: old.history ?? [], earned: old.earned ?? 0 }] : [];
    const rooms = s.site.rooms.map((room: Room) => ({
      ...room,
      racks: room.racks.map((r) => {
        const { ai, ...rest } = r as Room["racks"][number] & { ai?: unknown };
        return (ai as unknown) === true && old.launched ? { ...rest, ai: id } : rest;
      }),
    }));
    return { ...s, nextId: old.launched ? id + 1 : id, ai: { products }, site: { ...s.site, rooms } };
  },
  6: (s) => ({ ...s, shop: { web: { ...BASE_PARTS }, storage: { ...BASE_PARTS }, gpu: { ...BASE_PARTS } } }),
  // client sizes open with the best count of servers under contract: today's counts
  7: (s) => {
    let sold = 0;
    for (const room of s.site.rooms) for (const r of room.racks) for (const x of r.servers) if (x.contractId !== null) sold++;
    return { ...s, stats: { ...s.stats, peakSold: sold }, stock: [], siteDev: 0 };
  },
};

function grownBox(room: Room): Room["net"] {
  const { w, h } = CONFIG.network;
  const old = room.net;
  if (old.w >= w && old.h >= h) return old;
  const box = { x: Math.round(old.x + old.w / 2 - w / 2), y: Math.round(old.y + old.h / 2 - h / 2), w, h };
  const fits = (b: Room["net"]) => inside(room, b) && !taken(room, b, [{ kind: "fixture", which: "net" }]);
  if (fits(box)) return box;
  // against a wall: slide it in
  const slid = { ...box, x: Math.max(0, Math.min(room.w - w, box.x)), y: Math.max(0, Math.min(room.h - h, box.y)) };
  return fits(slid) ? slid : old;
}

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
    return { ...s, repEvents: s.repEvents ?? [], mails: s.mails ?? [], monitoring: s.monitoring ?? false, spares: s.spares ?? 0, staff: s.staff ?? [], recruits: s.recruits ?? createRecruits(s.rng), autoSupport: s.autoSupport ?? false, ups: s.ups ?? 0, antiDdos: s.antiDdos ?? false, nextEventAt: s.nextEventAt ?? 0, goalsDone: s.goalsDone ?? [], stats: s.stats ?? { goodReplies: 0, happyEnds: 0, cleanMinutes: 0, cutsHeld: 0 }, contracts, site: { ...s.site, rooms } };
  } catch {
    return null;
  }
}
