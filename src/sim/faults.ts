import { CONTRACTS } from "../data/contracts";
import { RACK, SERVERS } from "../data/equipment";
import { FAULTS } from "../data/faults";
import { UPGRADES } from "../data/upgrades";
import { computing } from "./compute";
import { serving } from "./ai";
import { COMPUTE } from "../data/compute";
import { isTidy, random } from "./contracts";
import { pushLog } from "./log";
import { rackU } from "./power";
import { partFaultFactor, replacePrice } from "./parts";
import { PART_KINDS } from "../data/parts";
import type { Clim, GameState, Rack, Refusal } from "./state";

// Only what is at work can break: servers of a contract past its grace period,
// servers computing (less often), and clims once there is such a contract.
// Free spares never do, and a new player is left alone while setting up.
export function stepFaults(state: GameState): void {
  const live = new Set(state.contracts.filter((c) => state.minute > c.signedAt + CONTRACTS.graceMinutes).map((c) => c.id));
  // a big fleet breaks down more often, server for server
  const sold = state.site.rooms.reduce((n, room) => n + room.racks.reduce((m, r) => m + r.servers.filter((x) => x.contractId !== null || computing(r, x) || serving(r, x)).length, 0), 0);
  const fleet = 1 + sold / FAULTS.fleetPerFactor;
  for (const room of state.site.rooms) {
    for (const rack of room.racks) {
      for (const server of rack.servers) {
        if (server.fault) {
          if (server.fault.until !== null && state.minute >= server.fault.until) {
            if (server.fault.kind === "freeze" || server.fault.kind === "part") pushLog(state, "server-fixed", rack.no);
            delete server.fault;
          }
          continue;
        }
        const working = computing(rack, server) || serving(rack, server);
        if (!working && (server.contractId === null || !live.has(server.contractId))) continue;
        const factor = ((rack.hot ? FAULTS.hotFactor : rack.warm ? FAULTS.warmFactor : 1) * fleet * (working ? COMPUTE.faultFactor : 1)) / 60;
        const roll = random(state);
        const partRate = FAULTS.partPerHour * partFaultFactor(server);
        if (roll >= (FAULTS.freezePerHour + partRate) * factor) continue;
        const kind = roll < FAULTS.freezePerHour * factor ? "freeze" : "part";
        server.fault = { kind, since: state.minute, until: null }; // the client will write
        if (kind === "part") server.fault.part = PART_KINDS[Math.floor(random(state) * PART_KINDS.length)]!;
        if (state.monitoring) pushLog(state, `server-${kind}`, rack.no);
      }
    }
    for (const clim of room.clims) {
      if (clim.fault) {
        if (clim.fault.until !== null && state.minute >= clim.fault.until) {
          delete clim.fault;
          pushLog(state, "clim-fixed");
        }
      } else if (live.size > 0 && random(state) < FAULTS.climPerHour / 60) {
        clim.fault = { kind: "part", since: state.minute, until: null };
        pushLog(state, "clim-fault");
      }
    }
  }
}

// What the player orders on a server: a reboot for a hang, a paid part for a
// dead one. Rebooting a healthy server just takes it down for a while.
export function repairServer(state: GameState, rack: Rack, serverId: number): Refusal | null {
  const server = rack.servers.find((s) => s.id === serverId);
  if (!server || (server.fault && server.fault.until !== null)) return null;
  const kind = server.fault?.kind ?? "reboot";
  const stocked = kind === "part" && state.spares > 0;
  const price = kind === "part" && !stocked ? replacePrice(server) : 0;
  if (price > state.cash) return "cash";
  state.cash -= price;
  if (stocked) state.spares -= 1;
  const contract = state.contracts.find((c) => c.id === server.contractId);
  const speed = contract && contract.count > 1 && isTidy(state, contract) ? FAULTS.tidyRepairFactor : 1;
  const minutes = (stocked ? UPGRADES.spareReplaceMinutes : kind === "part" ? FAULTS.replaceMinutes : FAULTS.rebootMinutes) * speed;
  server.fault = { ...server.fault, kind, since: server.fault?.since ?? state.minute, until: state.minute + minutes };
  return null;
}

// Moves a healthy server to another rack. Under contract it is off meanwhile.
export function moveServer(state: GameState, from: Rack, serverId: number, to: Rack): Refusal | null {
  const i = from.servers.findIndex((s) => s.id === serverId);
  const server = from.servers[i];
  if (!server || from === to) return null;
  if (server.fault) return "occupied";
  if (rackU(to) + SERVERS[server.kind].u > RACK.u) return "rack-full";
  from.servers.splice(i, 1);
  to.servers.push(server);
  if (server.contractId !== null) server.fault = { kind: "move", since: state.minute, until: state.minute + FAULTS.moveMinutes };
  return null;
}

export function repairClim(state: GameState, clim: Clim): Refusal | null {
  if (!clim.fault || clim.fault.until !== null) return null;
  if (FAULTS.climPrice > state.cash) return "cash";
  state.cash -= FAULTS.climPrice;
  clim.fault.until = state.minute + FAULTS.climRepairMinutes;
  return null;
}
