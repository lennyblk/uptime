import { FIRST_NAMES, LAST_NAMES, ROLES, STAFF, type Role } from "../data/staff";
import { RACK, SERVERS, type ServerKind } from "../data/equipment";
import { serversByContract } from "./contracts";
import { pushLog } from "./log";
import { linkOf } from "./network";
import { kwOf, priceOf, setParts } from "./parts";
import { canDraw, rackU } from "./power";
import { UPGRADES } from "../data/upgrades";
import type { Refusal } from "./actions";
import { repairClim, repairServer } from "./faults";
import { replyMail } from "./mails";
import { random } from "./random";
import type { Delivery, Employee, GameState, Person, Rack, Recruits, Room, Server } from "./state";
import { soldServers } from "./upgrades";

// A person's stars: mostly 2 to 4, now and then a 1 or a 5.
function stars(rng: { rng: number }): number {
  const r = random(rng);
  return r < 0.08 ? 1 : r < 0.3 ? 2 : r < 0.68 ? 3 : r < 0.92 ? 4 : 5;
}

export function wageOf(p: Pick<Person, "role" | "speed" | "reliability" | "stamina">): number {
  const w = STAFF.wage[p.role];
  return w.base + w.perStar * (p.speed + p.reliability + p.stamina);
}

function person(rng: { rng: number }, role?: Role): Person {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random(rng) * list.length)]!;
  const p = {
    name: `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`,
    role: role ?? pick(ROLES),
    speed: stars(rng),
    reliability: stars(rng),
    stamina: stars(rng),
    years: 0,
    wage: 0,
  } satisfies Person;
  p.years = Math.max(1, p.speed + p.reliability + p.stamina - 4 + Math.floor(random(rng) * 4));
  // a little room around the going rate: some ask more than they are worth
  p.wage = Math.round(wageOf(p) * (0.9 + random(rng) * 0.2));
  return p;
}

// Four profiles: a tech, a support, one of the other jobs, and anyone.
const OTHERS: Role[] = ["buyer", "assembler", "marketing", "dev"];
function draw(r: Recruits): void {
  r.list = [person(r, "tech"), person(r, "support"), person(r, OTHERS[Math.floor(random(r) * OTHERS.length)]!), person(r)];
}

export function createRecruits(seed: number): Recruits {
  const r: Recruits = { rng: seed ^ 0x2c1b3c6d, day: -1, list: [] };
  draw(r);
  return r;
}

// New profiles every game day.
export function freshRecruits(state: GameState): void {
  const day = Math.floor(state.minute / 1440);
  if (state.recruits.day === day) return;
  state.recruits.day = day;
  draw(state.recruits);
}

export function refreshRecruits(state: GameState): Refusal | null {
  if (state.cash < STAFF.refreshPrice) return "cash";
  state.cash -= STAFF.refreshPrice;
  draw(state.recruits);
  return null;
}

export function hire(state: GameState, index: number): Refusal | null {
  const p = state.recruits.list[index];
  if (!p) return null;
  if (soldServers(state) < STAFF.unlock) return "locked";
  if (state.cash < STAFF.hireFee) return "cash";
  state.cash -= STAFF.hireFee;
  state.staff.push({ ...p, id: state.nextId++, xp: 0, fatigue: 0, busyUntil: state.minute, resting: false, job: null });
  state.recruits.list.splice(index, 1);
  return null;
}

export function fire(state: GameState, id: number): void {
  state.staff = state.staff.filter((e) => e.id !== id);
}

export const levelOf = (e: Employee): number => Math.min(STAFF.maxLevel, 1 + Math.floor(e.xp / STAFF.levelXp));

// Minutes this person waits before taking a job: speed, experience and fatigue.
export function delayOf(e: Employee): number {
  return STAFF.delay[e.role] * (1 - (e.speed - 3) * STAFF.speedStep) * (1 - (levelOf(e) - 1) * STAFF.levelStep) * (1 + (e.fatigue / 100) * STAFF.fatigue.slowdownAt100);
}

export const staffPerHour = (state: GameState): number => state.staff.reduce((sum, e) => sum + e.wage, 0);

const working = (state: GameState, e: Employee) => !e.resting && state.minute >= e.busyUntil;

function tire(e: Employee, share: number): void {
  e.xp += 1;
  e.fatigue = Math.min(STAFF.rest.from, e.fatigue + (STAFF.fatigue.base - STAFF.fatigue.perStar * e.stamina) * share);
  if (e.fatigue >= STAFF.rest.from) e.resting = true;
}

// Techs: one repair at a time, the oldest breakdown first, once it has waited
// as long as they take to react.
function repairs(state: GameState): void {
  const jobs: { since: number; what: Employee["job"]; start: () => { until: number; slow: (m: number) => void } | null }[] = [];
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      for (const server of rack.servers) {
        const f = server.fault;
        if (!f || f.until !== null) continue;
        jobs.push({
          since: f.since,
          what: { kind: "rack", no: rack.no },
          start: () => (repairServer(state, rack, server.id) ? null : { until: server.fault!.until!, slow: (m) => { server.fault!.until! += m; } }),
        });
      }
    }
    for (const clim of room.clims) {
      const f = clim.fault;
      if (!f || f.until !== null) continue;
      jobs.push({ since: f.since, what: { kind: "clim", no: 0 }, start: () => (repairClim(state, clim) ? null : { until: clim.fault!.until!, slow: (m) => { clim.fault!.until! += m; } }) });
    }
  }
  if (jobs.length === 0) return;
  jobs.sort((a, b) => a.since - b.since);
  for (const e of state.staff) {
    if (e.role !== "tech" || !working(state, e)) continue;
    const wait = delayOf(e);
    for (let k = 0; k < jobs.length; k++) {
      if (state.minute < jobs[k]!.since + wait) break;
      const job = jobs.splice(k, 1)[0]!;
      const started = job.start(); // null: cannot pay the part, try the next one
      if (!started) { k--; continue; }
      let until = started.until;
      if (random(state) < (5 - e.reliability) * STAFF.botchPerMissingStar) {
        started.slow(STAFF.botchMinutes);
        until += STAFF.botchMinutes;
      }
      e.busyUntil = until;
      e.job = job.what;
      tire(e, 1);
      break;
    }
  }
}

// Support: one mail at a time. With monitoring the answer is always right;
// without, it is a guess, better with reliability.
function answers(state: GameState): void {
  for (const e of state.staff) {
    if (e.role !== "support" || !working(state, e)) continue;
    const m = state.mails.find((x) => !x.handled && state.minute >= x.sentAt + delayOf(e));
    if (!m) continue;
    const right = state.monitoring || random(state) < STAFF.guess.base + STAFF.guess.perStar * e.reliability;
    const truth = m.real ? "ack" : "deny";
    replyMail(state, m.id, right ? truth : m.real ? "deny" : "ack");
    e.busyUntil = state.minute + 5;
    e.job = { kind: "mail", no: 0 };
    tire(e, STAFF.fatigue.mailShare);
  }
}

// What one person brings to a job that runs all the time: 1 for 9 stars at
// level 1, more with stars and experience.
const strength = (e: Employee): number => ((e.speed + e.reliability + e.stamina) / 9) * (1 + (levelOf(e) - 1) * STAFF.levelStep * 2);
const sumOf = (state: GameState, role: Role) => state.staff.filter((e) => e.role === role && !e.resting).reduce((s, e) => s + strength(e), 0);

// The website's level, 0 to 5, from the developers' work so far.
export function siteLevel(state: GameState): number {
  let lv = 0;
  for (let i = 1; i < STAFF.siteLevels.length; i++) if (state.siteDev >= STAFF.siteLevels[i]!) lv = i;
  return lv;
}

// Marketing and the website: more offers, better paid, more AI users.
export const offerBoost = (state: GameState): number => sumOf(state, "marketing") * STAFF.marketing.offers + siteLevel(state) * STAFF.site.offers;
export const marketingPay = (state: GameState): number => sumOf(state, "marketing") * STAFF.marketing.pay;
export const aiDemandBoost = (state: GameState): number => sumOf(state, "marketing") * STAFF.marketing.aiDemand + siteLevel(state) * STAFF.site.aiDemand;

// Marketing and developers work steadily: experience with the hours, and a
// slow fatigue that a night's quiet makes up for.
function steady(state: GameState): void {
  for (const e of state.staff) {
    if ((e.role !== "marketing" && e.role !== "dev") || e.resting) continue;
    if (e.role === "dev") state.siteDev += (strength(e) * STAFF.dev.pointsPerHour) / 60;
    if (state.minute % 240 === 0) tire(e, 0.3);
  }
}

const kindsU = (kind: ServerKind) => SERVERS[kind].u;

// Buyers: once a signed contract has waited their reaction time, they order
// the servers it still lacks (free ones and those on the way count), with the
// shop's parts, as many as the cash allows.
function orders(state: GameState): void {
  if (!state.staff.some((e) => e.role === "buyer")) return;
  const owned = serversByContract(state);
  // free servers that a contract can still take count as already there
  const free = new Map<ServerKind, number>();
  for (const room of state.site.rooms) for (const r of room.racks) {
    if (r.compute || r.ai !== undefined) continue;
    for (const x of r.servers) if (x.contractId === null) free.set(x.kind, (free.get(x.kind) ?? 0) + 1);
  }
  const lacking = (x: GameState["contracts"][number]) => x.count - (owned.get(x.id) ?? []).length - state.stock.filter((d) => d.contractId === x.id).length - (free.get(x.kind) ?? 0);
  for (const e of state.staff) {
    if (e.role !== "buyer" || !working(state, e)) continue;
    const c = state.contracts.find((x) => state.minute >= x.signedAt + delayOf(e) && lacking(x) > 0);
    if (!c) continue;
    const need = lacking(c);
    const price = priceOf(c.kind, state.shop[c.kind]);
    const n = Math.min(need, Math.floor(state.cash / price));
    if (n <= 0) continue;
    state.cash -= n * price;
    const slow = random(state) < (5 - e.reliability) * STAFF.delivery.botchPerMissingStar ? 2 : 1;
    const minutes = STAFF.delivery.minutes * (1 - (e.speed - 3) * STAFF.speedStep) * slow;
    for (let i = 0; i < n; i++) state.stock.push({ id: state.nextId++, kind: c.kind, parts: { ...state.shop[c.kind] }, contractId: c.id, readyAt: state.minute + minutes });
    e.busyUntil = state.minute + 10;
    e.job = { kind: "order", no: n };
    tire(e, 0.5);
    pushLog(state, "order", n, c.client);
  }
}

// Where a delivered server goes: a plugged rack that is neither mining nor
// serving an AI, with room and power for it; first one already holding its
// contract, then the fullest, to keep contracts together.
export function rackFor(state: GameState, d: Delivery): { room: Room; rack: Rack } | null {
  let best: { room: Room; rack: Rack; score: number } | null = null;
  const kw = kwOf(d.kind, d.parts);
  if (!canDraw(state.site, kw)) return null;
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      if (rack.compute || rack.ai !== undefined || linkOf(rack) === null || rackU(rack) + kindsU(d.kind) > RACK.u) continue;
      const score = (d.contractId !== null && rack.servers.some((s) => s.contractId === d.contractId) ? 100 : 0) + rackU(rack);
      if (!best || score > best.score) best = { room, rack, score };
    }
  }
  return best;
}

// Puts a delivered server in a rack: it takes the install time to come online.
export function install(state: GameState, d: Delivery, rack: Rack, minutes: number): void {
  state.stock = state.stock.filter((x) => x.id !== d.id);
  const server: Server = { id: state.nextId++, kind: d.kind, contractId: null };
  setParts(server, d.parts);
  if (minutes > 0) server.fault = { kind: "install", since: state.minute, until: state.minute + minutes };
  rack.servers.push(server);
}

// Assemblers: one delivered server at a time, into the best rack for it.
function installs(state: GameState): void {
  for (const e of state.staff) {
    if (e.role !== "assembler" || !working(state, e)) continue;
    const d = state.stock.find((x) => x.readyAt + delayOf(e) <= state.minute && rackFor(state, x));
    if (!d) continue;
    const { rack } = rackFor(state, d)!;
    const minutes = STAFF.installMinutes * (1 - (e.speed - 3) * STAFF.speedStep) * (1 - (levelOf(e) - 1) * STAFF.levelStep);
    install(state, d, rack, minutes);
    e.busyUntil = state.minute + minutes;
    e.job = { kind: "install", no: rack.no };
    tire(e, 0.4);
  }
}

export function stepStaff(state: GameState): void {
  freshRecruits(state);
  for (const e of state.staff) {
    if (state.minute >= e.busyUntil) e.job = null;
    if (e.job === null) e.fatigue = Math.max(0, e.fatigue - (STAFF.recoverPerHour * (e.resting ? 2 : 1)) / 60);
    if (e.resting && e.fatigue <= STAFF.rest.until) e.resting = false;
  }
  repairs(state);
  answers(state);
  orders(state);
  installs(state);
  steady(state);
}

// Older saves counted technicians: they become average people.
export function techsToStaff(state: { rng: number; nextId: number }, techs: number): Employee[] {
  const rng = { rng: state.rng ^ 0x51ed270b };
  return Array.from({ length: techs }, () => {
    const p = person(rng, "tech");
    return { ...p, speed: 3, reliability: 3, stamina: 3, wage: UPGRADES.tech.perHour, id: state.nextId++, xp: 0, fatigue: 0, busyUntil: 0, resting: false, job: null };
  });
}
