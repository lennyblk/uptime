import { CONFIG } from "../data/config";
import type { ServerKind } from "../data/equipment";
import type { CoinId } from "../data/compute";
import type { Rect } from "./geometry";
import { createMarket } from "./market";
import { createRecruits } from "./staff";
import type { AiKind, AiPrice } from "../data/ai";
import type { Role } from "../data/staff";
import type { Tier } from "../data/contracts";
import { BASE_PARTS, type PartKind, type Parts } from "../data/parts";

// Why an action was refused, in the order the checks run.
export type Refusal = "outside" | "occupied" | "cash" | "power" | "no-rack" | "rack-full" | "locked" | "no-port";

// Why a server is off. freeze and part are breakdowns; reboot and move are the
// player's own doing. until: when it serves again, null while nobody has acted.
export interface Fault {
  kind: "freeze" | "part" | "reboot" | "move" | "swap" | "install"; // move, swap, install: planned pauses
  since: number;
  until: number | null;
  part?: PartKind; // for a dead part: which one
}

export interface Server {
  id: number;
  kind: ServerKind;
  contractId: number | null;
  fault?: Fault;
  parts?: Parts; // absent: base parts
}

// x, y: top-left corner on the floor, in dots.
export interface Rack {
  id: number;
  no: number; // number shown to the player: rack 1, 2, ...
  x: number;
  y: number;
  servers: Server[];
  hot: boolean; // last known throttled state, to log only changes
  warm?: boolean; // last known "getting warm" state, same use
  watchdog?: boolean; // hung servers reboot by themselves
  link?: number | null; // see sim/network.ts linkOf
  slow?: boolean; // last known "network saturated" state
  firewall?: boolean;
  compute?: boolean; // its free servers mine, never serve a contract
  coin?: CoinId; // what they mine
  ai?: number; // id of the player's AI product its free servers serve
}

// The player's own AI services, one per market.
export interface AiPlatform {
  products: AiProduct[];
}
export interface AiProduct {
  id: number;
  kind: AiKind;
  name: string; // made up at launch
  since: number; // minute launched
  price: AiPrice;
  users: number; // subscribers
  level: number; // model version, 1..5
  training: { level: number; until: number } | null;
  history: { users: number; perHour: number; cap: number }[]; // hourly
  earned: number;
}

export interface Switch {
  id: number;
  no: number; // number shown to the player
  upgraded?: boolean;
  x: number;
  y: number;
}

export interface Clim {
  id: number;
  x: number;
  y: number;
  removedKw: number; // heat removed during the last step, in kW
  fault?: Fault;
}

export interface Room {
  id: number;
  w: number; // floor size in dots
  h: number;
  cw: number; // heat grid size in cells
  ch: number;
  net: Rect; // network box: requests come in here
  power: Rect; // power cabinet: the grid connection comes in here
  temp: Float32Array; // per heat cell
  scratch: Float32Array;
  racks: Rack[];
  clims: Clim[];
  switches: Switch[];
  nextRackNo: number;
}

export type LogCode = Refusal | "rack-slow" | "rack-warm" | "rack-hot" | "rack-ok" | "offer-new" | "contract-signed" | "contract-late" | "contract-done" | "save-failed"
  | "mail-good" | "mail-bad" | "server-freeze" | "server-part" | "server-fixed" | "clim-fault" | "clim-fixed" | "contract-down" | "contract-lost" | "offer-gone" | "event-heatwave" | "event-powercut" | "event-ddos" | "event-spike" | "event-end" | "goal-done" | "order";

export type RepCause = "down" | "missing" | "hot" | "good" | "done" | "done-bad" | "lost" | "caught" | "firm" | "ignored" | "haggle" | "slow";

export interface RepEvent {
  minute: number;
  client: string;
  cause: RepCause;
  delta: number;
}

export interface LogEntry {
  minute: number;
  code: LogCode;
  ref: number; // number of the object concerned as the player sees it (rack no), 0 if none
  name?: string; // name shown with the line, e.g. a contract's client
}

export type MailTopic = "freeze" | "part" | "slow";

// A client writing to support. Whether there is anything wrong (real) and which
// server (serverId) are never shown: finding out is the player's job.
export interface Mail {
  id: number;
  contractId: number;
  topic: MailTopic;
  serverId: number | null;
  real: boolean;
  sentAt: number;
  handled: boolean; // answered "on it", waiting for the fix
}

export type EventKind = "heatwave" | "powercut" | "ddos" | "spike";

// Announced at its creation, in force from startsAt to endsAt.
export interface GameEvent {
  kind: EventKind;
  startsAt: number;
  endsAt: number;
  contractId: number | null; // the client concerned, if only one is
}

export interface Site {
  capKw: number;
  rooms: Room[];
}

// A client's request, waiting for the player's answer.
export interface Offer {
  id: number;
  client: string;
  kind: ServerKind;
  count: number; // dedicated servers asked for
  perHour: number; // what the whole contract pays per hour when fully served
  days: number;
  expiresAt: number; // game minute
  negotiated?: boolean; // the price was already haggled
  maxMs?: number; // asks for servers answering within this
  sla?: boolean; // asks for 99.9 %: pays more, punishes outages much harder
  tier?: Tier; // the client's size; absent: small
}

// A signed offer. Its servers are those whose contractId is its id.
export interface Contract extends Omit<Offer, "expiresAt"> {
  no: number; // number shown to the player: contract #1, #2, ...
  signedAt: number;
  endsAt: number;
  late: boolean; // paying penalties: servers missing or down too long
  satisfaction: number; // 0..100
}

export interface GameState {
  minute: number;
  cash: number;
  reputation: number;
  site: Site;
  nextId: number;
  log: LogEntry[];
  offers: Offer[];
  contracts: Contract[];
  repEvents: RepEvent[];
  mails: Mail[];
  monitoring: boolean;
  spares: number; // replacement parts on the shelf
  staff: Employee[]; // the team
  recruits: Recruits; // who could be hired today
  autoSupport: boolean;
  ups: number; // battery sets owned
  antiDdos: boolean;
  event?: GameEvent;
  heatwaveOverAt?: number; // the last heat wave ended then
  nextEventAt: number; // 0: not drawn yet
  goalsDone: string[];
  stats: { goodReplies: number; happyEnds: number; cleanMinutes: number; cutsHeld: number; computeEarned: number; peakSold: number }; // for the goals; peakSold opens client sizes
  stock: Delivery[]; // servers ordered by the buyer: on their way, then waiting to be installed
  siteDev: number; // progress points of the company's website
  market: Market;
  ai: AiPlatform;
  shop: Record<ServerKind, Parts>; // the parts new servers are bought with
  nextContractNo: number;
  rng: number; // seed of the game's random numbers
  lastHour: { revenue: number; penalties: number }; // running € per hour, for display
}

// Someone who could be hired, or is.
// A server bought by the buyer: on its way until readyAt, then in stock until
// someone installs it. contractId: the contract it was bought for.
export interface Delivery {
  id: number;
  kind: ServerKind;
  parts: Parts;
  contractId: number | null;
  readyAt: number;
}

export interface Person {
  name: string;
  role: Role;
  speed: number; // stars, 1 to 5
  reliability: number;
  stamina: number;
  years: number; // of experience, for the profile
  wage: number; // € per hour
}
export interface Employee extends Person {
  id: number;
  xp: number; // jobs done
  fatigue: number; // 0..100
  busyUntil: number;
  resting: boolean;
  job: { kind: "rack" | "clim" | "mail" | "order" | "install"; no: number } | null; // no: rack, or servers ordered
}
export interface Recruits {
  rng: number;
  day: number; // game day these profiles were drawn
  list: Person[];
}

// One hour of a coin's price: open, high, low, close (as an index around 1).
export interface Candle { o: number; h: number; l: number; c: number }

export interface CoinState {
  price: number;
  trend: number; // smoothed recent move, for the arrow
  candles: Candle[]; // one per game hour, oldest first, the last one still open
}

// The coins' prices. They draw from their own random numbers, so the market
// never changes what the rest of the game draws.
export interface Market {
  rng: number;
  coins: Record<CoinId, CoinState>;
}

export function createRoom(id: number): Room {
  const { w, h } = CONFIG.room;
  const cw = Math.ceil(w / CONFIG.heatCell);
  const ch = Math.ceil(h / CONFIG.heatCell);
  const net = CONFIG.network;
  return {
    id,
    w,
    h,
    cw,
    ch,
    // both start near the middle of the floor, the cabinet just left of the network box
    net: { x: Math.floor((w - net.w) / 2), y: Math.floor((h - net.h) / 2), w: net.w, h: net.h },
    power: {
      x: Math.floor((w - net.w) / 2) - CONFIG.power.w - 3,
      y: Math.floor((h - CONFIG.power.h) / 2),
      w: CONFIG.power.w,
      h: CONFIG.power.h,
    },
    temp: new Float32Array(cw * ch).fill(CONFIG.heat.start),
    scratch: new Float32Array(cw * ch),
    racks: [],
    clims: [],
    switches: [],
    nextRackNo: 1,
  };
}

export function createGameState(seed = 1): GameState {
  return {
    minute: CONFIG.startMinute,
    cash: CONFIG.startCash,
    reputation: CONFIG.startReputation,
    site: { capKw: CONFIG.startCapKw, rooms: [createRoom(1)] },
    nextId: 2,
    log: [],
    offers: [],
    contracts: [],
    repEvents: [],
    mails: [],
    monitoring: false,
    spares: 0,
    staff: [],
    recruits: createRecruits(seed),
    autoSupport: false,
    ups: 0,
    antiDdos: false,
    nextEventAt: 0,
    goalsDone: [],
    stats: { goodReplies: 0, happyEnds: 0, cleanMinutes: 0, cutsHeld: 0, computeEarned: 0, peakSold: 0 },
    stock: [],
    siteDev: 0,
    market: createMarket(seed),
    ai: { products: [] },
    shop: { web: { ...BASE_PARTS }, storage: { ...BASE_PARTS }, gpu: { ...BASE_PARTS } },
    nextContractNo: 1,
    rng: seed,
    lastHour: { revenue: 0, penalties: 0 },
  };
}
