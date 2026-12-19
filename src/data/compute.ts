import type { ServerKind } from "./equipment";

// Compute racks: free servers in them work for a market instead of a client.
// Always worth less than a client (see tests/sim/compute.test.ts).
export const COMPUTE = {
  // € per server and per hour at a market price of 1
  yieldPerHour: { web: 11, storage: 8, gpu: 60 } as Record<ServerKind, number>,
  faultFactor: 0.5, // breaks down this much as often as a server under contract
  market: {
    start: 1,
    min: 0.4,
    max: 1.6,
    pull: 0.004, // share of the gap to 1 closed every minute
    step: 0.025, // largest random move in a minute
    trendKeep: 0.97, // how slowly the shown trend forgets older moves
  },
  lowPrice: 0.6, // below this the market is worth a word to the player
};
