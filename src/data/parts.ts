import type { ServerKind } from "./equipment";

// What a server is made of. Every part comes in three tiers; tier 1 is the
// server as sold before parts existed, so its numbers are the base ones.
export type PartKind = "cpu" | "ram" | "disk" | "psu";
export const PART_KINDS: readonly PartKind[] = ["cpu", "ram", "disk", "psu"];
export type Tier = 1 | 2 | 3;
export const TIERS: readonly Tier[] = [1, 2, 3];
export type Parts = Record<PartKind, Tier>;
export const BASE_PARTS: Parts = { cpu: 1, ram: 1, disk: 1, psu: 1 };

export const PARTS = {
  // work added per tier above 1, as a share of the base server: more client
  // pay, more mined, more AI seats. Each kind leans on different parts.
  perf: {
    web: { cpu: 0.2, ram: 0.12, disk: 0.03, psu: 0 },
    storage: { cpu: 0.03, ram: 0.08, disk: 0.18, psu: 0 },
    gpu: { cpu: 0.25, ram: 0.08, disk: 0.02, psu: 0 },
  } as Record<ServerKind, Record<PartKind, number>>,
  // power drawn per tier above 1, as a share of the base server; a better
  // power supply wastes less
  kw: { cpu: 0.15, ram: 0.04, disk: 0.04, psu: -0.1 } as Record<PartKind, number>,
  // price of tier 2, as a share of the base server; tier 3 costs tier2Price
  // times this much more on top
  price: { cpu: 0.3, ram: 0.15, disk: 0.2, psu: 0.1 } as Record<PartKind, number>,
  tier3: 1.5,
  // a better power supply breaks parts less often
  psuFaults: { 1: 1, 2: 0.7, 3: 0.45 } as Record<Tier, number>,
  // a dead part of a better tier costs more to replace
  replace: { 1: 1, 2: 1.6, 3: 2.5 } as Record<Tier, number>,
  // a part changed on a working server takes it off this long
  swapMinutes: 30,
  swapExtraMinutes: 10, // and this much more for each other part changed at once
} as const;

// Made-up model names, by part and tier.
export const PART_NAMES: Record<PartKind, Record<Tier, string>> = {
  cpu: { 1: "Arkon 8", 2: "Arkon 16", 3: "Arkon 32 X" },
  ram: { 1: "32 Go", 2: "128 Go", 3: "512 Go" },
  disk: { 1: "HDD 4 To", 2: "SSD 8 To", 3: "NVMe 16 To" },
  psu: { 1: "Volta 80+", 2: "Volta Gold", 3: "Volta Titane" },
};
