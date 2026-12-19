import { createHash } from "node:crypto";
import { test } from "vitest";
import { serialize } from "../src/sim/save";
import { step } from "../src/sim/step";
import { bigGame } from "./big";

// Fingerprint of a long game, to check a speed-up changes nothing.
test("fingerprint", () => {
  const out: string[] = [];
  for (const [racks, seed] of [[30, 1], [120, 7]] as const) {
    const s = bigGame(racks, seed);
    const h = createHash("sha1");
    let seen = "";
    for (let i = 1; i <= 3 * 1440; i++) {
      step(s);
      if (i % 60 === 0) h.update(serialize(s));
      if (i % 360 === 0) seen += ` ${s.contracts.length}c/${s.mails.length}m`;
    }
    out.push(`${racks}/${seed} ${h.digest("hex")}${seen}`);
  }
  process.stdout.write("\n" + out.join("\n") + "\n");
});
