import { test } from "vitest";
import { stepContracts } from "../src/sim/contracts";
import { airing, powered, running, stepEvents } from "../src/sim/events";
import { stepFaults } from "../src/sim/faults";
import { isThrottled, isWarm, stepHeat } from "../src/sim/heat";
import { stepGoals } from "../src/sim/goals";
import { isSlow } from "../src/sim/network";
import { stepMails } from "../src/sim/mails";
import { stepUpgrades } from "../src/sim/upgrades";
import { step } from "../src/sim/step";
import { bigGame } from "./big";

// Where a step's time goes, on a 400-rack site.
test("cost of each part of a step", () => {
  const s = bigGame(400);
  for (let i = 0; i < 60; i++) step(s);
  const room = s.site.rooms[0]!;
  const parts: Record<string, () => void> = {
    events: () => stepEvents(s),
    heat: () => stepHeat(room, running(s, "heatwave"), powered(s), airing(s)),
    racks: () => { for (const r of room.racks) { isThrottled(room, r); isWarm(room, r); isSlow(s, room, r); } },
    faults: () => stepFaults(s),
    upgrades: () => stepUpgrades(s),
    contracts: () => stepContracts(s),
    mails: () => stepMails(s),
    goals: () => stepGoals(s),
  };
  const rows: string[] = [];
  for (const [name, fn] of Object.entries(parts)) {
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) { s.minute++; fn(); }
    rows.push(`${name.padEnd(10)} ${((performance.now() - t0) / 100).toFixed(3)} ms`);
  }
  process.stdout.write("\n" + rows.join("\n") + "\n");
});
