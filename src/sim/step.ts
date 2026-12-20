import { CONFIG } from "../data/config";
import { stepCompute } from "./compute";
import { stepAi } from "./ai";
import { stepContracts } from "./contracts";
import { airing, powered, running, stepEvents } from "./events";
import { stepFaults } from "./faults";
import { isThrottled, isWarm, stepHeat } from "./heat";
import { stepGoals } from "./goals";
import { isSlow } from "./network";
import { pushLog } from "./log";
import { stepMails } from "./mails";
import { usedKw } from "./power";
import type { GameState } from "./state";
import { stepUpgrades } from "./upgrades";

// Advance the game by one minute.
export function step(state: GameState): void {
  state.minute += 1;
  stepEvents(state);
  const power = powered(state);
  for (const room of state.site.rooms) {
    stepHeat(room, running(state, "heatwave"), power, airing(state));
    for (const rack of room.racks) {
      const hot = isThrottled(room, rack);
      if (hot !== rack.hot) {
        rack.hot = hot;
        pushLog(state, hot ? "rack-hot" : "rack-ok", rack.no);
      }
      const warm = isWarm(room, rack);
      if (warm && !hot && !rack.warm) pushLog(state, "rack-warm", rack.no);
      rack.warm = warm;
      const slow = isSlow(state, room, rack);
      if (slow && !rack.slow) pushLog(state, "rack-slow", rack.no);
      rack.slow = slow;
    }
  }
  if (power) state.cash -= (usedKw(state.site) * CONFIG.kwhPrice) / 60;
  stepFaults(state);
  stepUpgrades(state);
  stepContracts(state);
  stepCompute(state);
  stepAi(state);
  stepMails(state);
  stepGoals(state);
}
