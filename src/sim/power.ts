import { CLIM, SERVERS } from "../data/equipment";
import { serverKw } from "./parts";
import type { Rack, Site } from "./state";

// Float sums of kW (0.35 * n) drift by ~1e-15; an exact fit on the cap must still pass.
const EPS = 1e-9;

export function rackKw(rack: Rack): number {
  let kw = 0;
  for (const s of rack.servers) kw += serverKw(s);
  return kw;
}

export function rackU(rack: Rack): number {
  let u = 0;
  for (const s of rack.servers) u += SERVERS[s.kind].u;
  return u;
}

export function usedKw(site: Site): number {
  let kw = 0;
  for (const room of site.rooms) {
    for (const r of room.racks) kw += rackKw(r);
    kw += room.clims.length * CLIM.kw;
  }
  return kw;
}

export function canDraw(site: Site, extraKw: number): boolean {
  return usedKw(site) + extraKw <= site.capKw + EPS;
}
