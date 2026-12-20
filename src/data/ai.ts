import type { ServerKind } from "./equipment";

// The player's own AI services, one per market: racks given to one serve its
// subscribers, who pay a monthly price. More pay than clients when full, but
// the subscribers have to come, and they leave when the service is slow.
export type AiPrice = "low" | "mid" | "high";
export const AI_PRICES: AiPrice[] = ["low", "mid", "high"];

export type AiKind = "llm" | "image" | "compute" | "voice";
export const AI_KINDS: AiKind[] = ["llm", "image", "compute", "voice"];

export interface AiMarket {
  launchPrice: number;
  capacity: Record<ServerKind, number>; // subscribers one free server can serve
  month: Record<AiPrice, number>; // € per subscriber and month
  baseDemand: number; // the market at level 1, mid price, reputation 100, before word of mouth
}

export const AI_MARKETS: Record<AiKind, AiMarket> = {
  // a chat assistant: a big market, GPUs do the work
  llm: { launchPrice: 15000, capacity: { web: 480, storage: 160, gpu: 5760 }, month: { low: 15, mid: 30, high: 60 }, baseDemand: 4000 },
  // pictures on demand: fewer people, they pay more, storage keeps the images
  image: { launchPrice: 20000, capacity: { web: 160, storage: 480, gpu: 3840 }, month: { low: 20, mid: 40, high: 80 }, baseDemand: 2200 },
  // raw compute for companies: few, demanding, well paying customers
  compute: { launchPrice: 25000, capacity: { web: 64, storage: 96, gpu: 640 }, month: { low: 120, mid: 250, high: 500 }, baseDemand: 700 },
  // speech to text and back: light work, plain web servers do it well
  voice: { launchPrice: 10000, capacity: { web: 1440, storage: 480, gpu: 3840 }, month: { low: 8, mid: 15, high: 30 }, baseDemand: 5000 },
};

export const AI = {
  unlock: 10, // servers under contract before the first launch
  hoursPerMonth: 30 * 24,
  pull: { low: 1.7, mid: 1, high: 0.45 } as Record<AiPrice, number>, // how much each price draws people
  wordOfMouthPerDay: 0.25, // a market grows this much a day since launch...
  wordOfMouthMax: 3, // ...up to this many times its first size
  levelPull: 0.45, // each model level above 1 draws this much more
  // each minute, this share of the gap to the market is closed (people come or go)
  joinRate: 0.0025,
  leaveRate: 0.0008,
  overloadLeave: 0.006, // per minute, times how far over capacity
  // model versions: what training to each costs, how long, and the share of capacity it takes meanwhile
  levels: [
    { price: 0, hours: 0 },
    { price: 20000, hours: 12 },
    { price: 50000, hours: 24 },
    { price: 120000, hours: 48 },
    { price: 300000, hours: 72 },
  ],
  trainingTakes: 0.4,
  historyHours: 7 * 24,
} as const;

// Made-up product names, put together from two halves.
export const AI_NAME_HEADS = ["Nex", "Quil", "Vek", "Lum", "Or", "Zen", "Hal", "Syn", "Kor", "Mir", "Astr", "Vel", "Ter", "Cor", "Pix", "Sol", "Kai", "Dax", "Ely", "Fen"];
export const AI_NAME_TAILS = ["ora", "on", "tra", "io", "is", "ex", "ia", "um", "ar", "ix", "en", "yx"];
