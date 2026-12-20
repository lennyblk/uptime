import { NET } from "../data/network";
import { COIN_IDS, COINS } from "../data/compute";
import { CONFIG } from "../data/config";
import { CONTRACTS } from "../data/contracts";
import { UPGRADES } from "../data/upgrades";
import { EVENTS } from "../data/events";
import { CLIM, GRID_UPGRADE, RACK, SERVERS } from "../data/equipment";
import { en } from "./en";
import { fr, type Key } from "./fr";

export type Lang = "fr" | "en";
export type { Key };

const DICTS: Record<Lang, Record<Key, string>> = { fr, en };
const LOCALES: Record<Lang, string> = { fr: "fr-FR", en: "en-GB" };

let lang: Lang = "fr";
let fmt = makeFormats("fr");

function makeFormats(l: Lang) {
  const loc = LOCALES[l];
  return {
    eur: new Intl.NumberFormat(loc, { style: "currency", currency: "EUR", maximumFractionDigits: 0 }),
    eurRate: new Intl.NumberFormat(loc, { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    kw: new Intl.NumberFormat(loc, { maximumFractionDigits: 2 }),
    num: new Intl.NumberFormat(loc, { maximumFractionDigits: 1 }),
    delta: new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    temp: new Intl.NumberFormat(loc, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    pct: new Intl.NumberFormat(loc, { style: "percent", maximumFractionDigits: 0 }),
  };
}

export function setLang(l: Lang): void {
  lang = l;
  fmt = makeFormats(l);
}

// First language: the one saved last time, else the browser's if we have it, else english.
export function pickLang(saved: string | null, browser: string): Lang {
  if (saved === "fr" || saved === "en") return saved;
  return browser.toLowerCase().startsWith("fr") ? "fr" : "en";
}

export function getLang(): Lang {
  return lang;
}

// Game numbers quoted in texts, so a balance change never leaves a text behind.
function gameSlots(): Record<string, string> {
  return {
    rackU: `${RACK.u}U`,
    webU: `${SERVERS.web.u}U`,
    storageU: `${SERVERS.storage.u}U`,
    gpuU: `${SERVERS.gpu.u}U`,
    gpuKw: fmtKw(SERVERS.gpu.kw),
    climCool: fmtKw(CLIM.coolKw),
    climKw: fmtKw(CLIM.kw),
    gridKw: fmtKw(GRID_UPGRADE.addKw),
    boxPorts: String(NET.boxPorts),
    switchPorts: String(NET.switchPorts),
    switchLink: `${NET.switchLink} Gbit/s`,
    boxLink: `${NET.boxLink} Gbit/s`,
    warn: `${fmt.kw.format(CONFIG.heat.warnC)} °C`,
    throttle: `${fmt.kw.format(CONFIG.heat.throttleC)} °C`,
    refund: fmtPct(CONFIG.refundRatio * 100),
    startKw: fmtKw(CONFIG.startCapKw),
    grace: `${CONTRACTS.graceMinutes / 60} h`,
    lostRep: fmtPct(CONFIG.lostReputation),
    spareMin: String(UPGRADES.spareReplaceMinutes),
    upsMin: String(EVENTS.upsMinutes),
    techDelay: String(UPGRADES.tech.delayMinutes),
    supportDelay: String(UPGRADES.autoSupport.delayMinutes),
    slaTolerance: String(UPGRADES.sla.toleranceMinutes),
    // the most a mining server can make, as a share of what a client pays
    mineShare: fmtPct(Math.max(...COIN_IDS.flatMap((id) => (["web", "storage", "gpu"] as const).map((k) => (COINS[id].yieldPerHour[k] * COINS[id].max) / CONTRACTS.perServerHour[k]))) * 100),
    coins: COIN_IDS.map((id) => COINS[id].name).join(", "),
  };
}

// A text in the current language; {slot}s are filled from vars, then from the game's numbers.
export function t(key: Key, vars: Record<string, string | number> = {}): string {
  const text = DICTS[lang][key];
  if (!text.includes("{")) return text;
  const slots = gameSlots();
  return text.replace(/\{(\w+)\}/g, (all, name: string) => String(vars[name] ?? slots[name] ?? all));
}

export function fmtEur(v: number): string {
  return fmt.eur.format(v);
}

// A cost or income per game hour, with cents.
export function fmtEurRate(v: number): string {
  return `${fmt.eurRate.format(v)}${DICTS[lang]["unit.perHour"]}`;
}

// Latency, throughput: at most one decimal.
// A coin's price in €, with as many decimals as its size calls for.
export function fmtCoin(v: number): string {
  const digits = v >= 100 ? 1 : v >= 10 ? 2 : 3;
  return new Intl.NumberFormat(LOCALES[lang], { style: "currency", currency: "EUR", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}

export function fmtNum(v: number): string {
  return fmt.num.format(v);
}

// Reputation moves: always one decimal.
export function fmtDelta(v: number): string {
  return fmt.delta.format(v);
}

export function fmtKw(v: number): string {
  return `${fmt.kw.format(v)} kW`;
}

export function fmtTemp(v: number): string {
  return `${fmt.temp.format(v)} °C`;
}

// v is a percentage (0-100), e.g. reputation.
export function fmtPct(v: number): string {
  return fmt.pct.format(v / 100);
}

export function fmtClock(minutes: number): string {
  const m = Math.floor(minutes);
  const day = Math.floor(m / 1440) + 1;
  const hh = String(Math.floor((m % 1440) / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${t("clock.day")}${day} ${hh}:${mm}`;
}
