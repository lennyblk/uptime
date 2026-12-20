import type { ServerKind } from "./equipment";

// The player's own AI service: racks given to it serve subscribers, who pay a
// monthly price. More pay than clients when full, but the subscribers have to
// come, and they leave when the service is slow.
export type AiPrice = "low" | "mid" | "high";
export const AI_PRICES: AiPrice[] = ["low", "mid", "high"];

export const AI = {
  unlock: 10, // servers under contract before it can be launched
  launchPrice: 15000,
  hoursPerMonth: 30 * 24,
  // subscribers one free server can serve
  capacity: { web: 400, storage: 150, gpu: 3600 } as Record<ServerKind, number>,
  // € per subscriber and month, and how much each price draws people
  price: { low: { month: 15, pull: 1.7 }, mid: { month: 30, pull: 1 }, high: { month: 60, pull: 0.45 } } as Record<AiPrice, { month: number; pull: number }>,
  // the market at level 1, mid price, reputation 100, before word of mouth
  baseDemand: 4000,
  wordOfMouthPerDay: 0.25, // the market grows this much a day since launch...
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
