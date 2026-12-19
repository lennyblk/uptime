import { CLIM, RACK, SERVERS, type ServerKind } from "../src/data/equipment";
import { createGameState, type Contract, type GameState, type Rack } from "../src/sim/state";
import { rackRect, overlaps } from "../src/sim/geometry";

// A late game built by hand: `racks` full racks under contract, clims among
// them, every rack plugged into the box (links are not what is measured here).
export function bigGame(racks: number, seed = 1): GameState {
  const s = createGameState(seed);
  const room = s.site.rooms[0]!;
  s.cash = 1e9;
  s.reputation = 80;
  s.site.capKw = 1e6;
  s.monitoring = true;
  const kinds: ServerKind[] = ["web", "storage", "gpu"];
  let made = 0;
  for (let y = 1; y + RACK.h < room.h && made < racks; y += RACK.h + 3) {
    for (let x = 1; x + RACK.w < room.w && made < racks; x += RACK.w + 2) {
      const rack: Rack = { id: s.nextId++, no: room.nextRackNo++, x, y, servers: [], hot: false, link: 0 };
      if (overlaps(rackRect(rack), room.net) || overlaps(rackRect(rack), room.power)) continue;
      const kind = kinds[made % 3]!;
      const n = Math.floor(RACK.u / SERVERS[kind].u);
      const c: Contract = {
        id: s.nextId++, no: s.nextContractNo++, client: `client ${made}`, kind, count: n,
        perHour: n * 30, days: 30, signedAt: s.minute - 1000, endsAt: s.minute + 30 * 1440,
        late: false, satisfaction: 100,
      };
      s.contracts.push(c);
      for (let i = 0; i < n; i++) rack.servers.push({ id: s.nextId++, kind, contractId: c.id });
      room.racks.push(rack);
      made++;
    }
  }
  // one clim every 4 racks, in the aisle under them
  for (const [i, r] of room.racks.entries()) {
    if (i % 4) continue;
    room.clims.push({ id: s.nextId++, x: r.x + 1, y: r.y + RACK.h, removedKw: 0 });
  }
  void CLIM;
  return s;
}
