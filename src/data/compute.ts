import type { ServerKind } from "./equipment";

// Mining: free servers in a mining rack work for one of three made-up coins.
// A coin's price is an index around 1 (shown as € via `base`). Whatever the
// coin and the price, mining pays at most 80 % of what a client would
// (tests/sim/compute.test.ts).
export type CoinId = "vlt" | "nbx" | "frt";
export const COIN_IDS: CoinId[] = ["vlt", "nbx", "frt"];

export interface Coin {
  name: string;
  ticker: string;
  base: number; // € shown at index 1
  yieldPerHour: Record<ServerKind, number>; // € per server and hour at index 1
  min: number; // bounds of the index
  max: number;
  pull: number; // share of the gap to 1 closed every minute
  step: number; // largest random move in a minute
}

export const COINS: Record<CoinId, Coin> = {
  // steady, made for plain web servers
  vlt: { name: "Voltcoin", ticker: "VLT", base: 12.4, yieldPerHour: { web: 19, storage: 14, gpu: 64 }, min: 0.6, max: 1.4, pull: 0.004, step: 0.012 },
  // wild, made for GPUs
  nbx: { name: "Nebula", ticker: "NBX", base: 318, yieldPerHour: { web: 6, storage: 3, gpu: 84 }, min: 0.3, max: 1.8, pull: 0.005, step: 0.035 },
  // proof of space: storage servers shine
  frt: { name: "Ferrite", ticker: "FRT", base: 2.15, yieldPerHour: { web: 10, storage: 26, gpu: 32 }, min: 0.5, max: 1.5, pull: 0.003, step: 0.02 },
};

export const COMPUTE = {
  faultFactor: 0.5, // a mining server breaks down this much as often as one under contract
  trendKeep: 0.97, // how slowly the shown trend forgets older moves
  lowPrice: 0.6, // below this index a coin is worth a word to the player
  historyHours: 14 * 24, // hourly candles kept
  seedHours: 7 * 24, // made up before the game starts, so the chart is not empty
};
