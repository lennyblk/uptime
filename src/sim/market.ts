import { COIN_IDS, COINS, COMPUTE, type CoinId } from "../data/compute";
import { random } from "./random";
import type { Candle, CoinState, Market } from "./state";

// One minute of one coin: a random walk pulled back towards 1, kept in bounds.
// A new candle opens on the hour.
function moveCoin(market: Market, id: CoinId, newHour: boolean): void {
  const c = COINS[id];
  const s = market.coins[id];
  const before = s.price;
  const next = before + (1 - before) * c.pull + (random(market) * 2 - 1) * c.step;
  s.price = Math.min(c.max, Math.max(c.min, next));
  s.trend = s.trend * COMPUTE.trendKeep + (s.price - before) * (1 - COMPUTE.trendKeep);
  const last = s.candles[s.candles.length - 1];
  if (newHour || !last) {
    s.candles.push({ o: before, h: Math.max(before, s.price), l: Math.min(before, s.price), c: s.price });
    if (s.candles.length > COMPUTE.historyHours) s.candles.splice(0, s.candles.length - COMPUTE.historyHours);
  } else {
    last.h = Math.max(last.h, s.price);
    last.l = Math.min(last.l, s.price);
    last.c = s.price;
  }
}

export function stepMarket(market: Market, minute: number): void {
  for (const id of COIN_IDS) moveCoin(market, id, minute % 60 === 0);
}

// A market with a week of made-up history, the same for the same seed.
export function createMarket(seed: number): Market {
  const coin = (): CoinState => ({ price: 1, trend: 0, candles: [] });
  const market: Market = { rng: (seed ^ 0x5bd1e995) | 0, coins: { vlt: coin(), nbx: coin(), frt: coin() } };
  for (let m = 0; m < COMPUTE.seedHours * 60; m++) stepMarket(market, m);
  return market;
}

// Candles of `hours` hours each, built from the hourly ones, the last one possibly partial.
export function groupCandles(hourly: readonly Candle[], hours: number): Candle[] {
  if (hours <= 1) return hourly.slice();
  const out: Candle[] = [];
  // aligned on the end so the newest group is the open one
  const start = hourly.length % hours;
  for (let i = start === 0 ? 0 : start - hours; i < hourly.length; i += hours) {
    const part = hourly.slice(Math.max(0, i), i + hours);
    if (part.length === 0) continue;
    out.push({ o: part[0]!.o, c: part[part.length - 1]!.c, h: Math.max(...part.map((x) => x.h)), l: Math.min(...part.map((x) => x.l)) });
  }
  return out;
}

// Price change over the last `hours` hours, as a share (0.05 = +5 %).
export function changeOver(s: CoinState, hours: number): number {
  const from = s.candles[Math.max(0, s.candles.length - hours)]?.o ?? s.price;
  return from > 0 ? s.price / from - 1 : 0;
}
