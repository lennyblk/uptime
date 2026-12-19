import { expect, test } from "vitest";
import { step } from "../src/sim/step";
import { bigGame } from "./big";

// Not run by `npm test`: `npm run bench`. Prints the cost of one game minute
// for a growing site, and of a full real second at the top speed.
test("cost of a step as the site grows", () => {
  const rows: string[] = [];
  for (const racks of [10, 50, 100, 200, 400]) {
    const s = bigGame(racks);
    const count = s.site.rooms[0]!.racks.length;
    for (let i = 0; i < 60; i++) step(s); // warm up
    const n = 600;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) step(s);
    const ms = (performance.now() - t0) / n;
    const servers = s.site.rooms[0]!.racks.reduce((a, r) => a + r.servers.length, 0);
    rows.push(`${String(count).padStart(4)} racks ${String(servers).padStart(5)} servers  ${ms.toFixed(3).padStart(7)} ms/step  ${(ms * 64).toFixed(1).padStart(6)} ms per real second at x16`);
    expect(ms).toBeGreaterThan(0);
  }
  process.stdout.write("\n" + rows.join("\n") + "\n");
});
