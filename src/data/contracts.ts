import type { ServerKind } from "./equipment";

// Client sizes. Bigger ones come once the company has held that many servers
// under contract at once (its best so far); they ask for more servers, pay
// more for each, and give more time to bring them online.
export type Tier = "small" | "pme" | "big" | "global";
export const TIERS: readonly Tier[] = ["small", "pme", "big", "global"];
export interface TierSpec {
  unlock: number; // peak servers under contract
  count: Record<ServerKind, [number, number]>; // at reputation 0 and 100
  pay: number; // per server, next to a small client
  days: [number, number];
  sla: number; // chance of asking for 99.9 %
  clients: readonly string[];
}
export const CLIENT_TIERS: Record<Tier, TierSpec> = {
  small: {
    unlock: 0, count: { web: [1, 6], storage: [1, 4], gpu: [1, 3] }, pay: 1, days: [2, 4], sla: 0.25,
    clients: ["atelier moreau", "boulangerie hugo", "cabinet laurent", "studio kappa", "maison garnier", "petit marché", "les éditions lune", "agence brume"],
  },
  pme: {
    unlock: 15, count: { web: [4, 12], storage: [3, 8], gpu: [2, 5] }, pay: 1.5, days: [2, 4], sla: 0.35,
    clients: ["lumen labs", "nord logistique", "orbis santé", "veloce", "pixel forge", "terra data", "quanta ia", "kerno transports"],
  },
  big: {
    unlock: 45, count: { web: [12, 28], storage: [8, 18], gpu: [5, 12] }, pay: 2.2, days: [2, 5], sla: 0.5,
    clients: ["helix group", "banque orbital", "vantor systems", "medisphère", "groupe aurel", "stellane énergie"],
  },
  global: {
    unlock: 110, count: { web: [28, 56], storage: [18, 36], gpu: [12, 24] }, pay: 3, days: [3, 6], sla: 0.7,
    clients: ["novacorp", "atlas cloud", "meridian bank", "kairo motors", "zenith media", "polaris pharma"],
  },
};

// Contract economy. Times are in game minutes; money in euros.
export const CONTRACTS = {
  // what a client pays per dedicated server and per hour
  perServerHour: { web: 36, storage: 52, gpu: 190 } as Record<ServerKind, number>,
  // how many servers an offer asks for, at reputation 0 and 100

  replyMinutes: 6 * 60, // an offer waits this long for an answer
  graceMinutes: 2 * 60, // after signing, time to bring the servers online
  gracePerServer: 6, // plus this many minutes per server asked for
  maxOffers: 4,
  offerEveryMinutes: 150, // mean time between offers at reputation 50
  penaltyRatio: 3, // a missing server costs this many times what it would earn
  breachHours: 24, // a client who leaves is owed this many hours of the contract
  tidyBonus: 0.1, // extra pay when a contract sits in as few racks as it can
  haggle: { base: 0.1, perReputation: 0.8, raise: 1.15, repRefused: -3 }, // chance of a yes, what it adds, what a no costs
  throttledRatio: 0.5, // a server in a throttled rack earns this share
  rep: {
    perMissingHour: -4, // whole contract, like the satisfaction figures
    perDownHour: -2,
    perOverdueHour: -4,
    perHotHour: -1,
    perSlowHour: -1,
    perHealthyContractHour: 0.08,
  },
} as const;
