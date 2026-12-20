import { CONTRACTS } from "../data/contracts";
import { COIN_IDS, COINS, type CoinId } from "../data/compute";
import { NET } from "../data/network";
import { powered } from "./events";
import { stepMarket } from "./market";
import { linkOf } from "./network";
import { serverPerf } from "./parts";
import type { GameState, Rack, Server } from "./state";

// A server mines when it is free, healthy, in a mining rack that is plugged
// in. Its rack's heat and cable cut its pay as for a client.
export const computing = (rack: Rack, s: Server): boolean => !!rack.compute && s.contractId === null && !s.fault && linkOf(rack) !== null;

export const coinOf = (rack: Rack): CoinId => rack.coin ?? "vlt";

// What one rack mines right now, € per hour; `coin` to ask about another coin.
export function rackComputePerHour(state: GameState, rack: Rack, coin: CoinId = coinOf(rack)): number {
  if (!rack.compute || !powered(state)) return 0;
  const share = rack.hot ? CONTRACTS.throttledRatio : rack.slow ? NET.slowEarns : 1;
  const yields = COINS[coin].yieldPerHour;
  let sum = 0;
  for (const s of rack.servers) if (computing(rack, s)) sum += yields[s.kind] * serverPerf(s);
  return sum * state.market.coins[coin].price * share;
}

// What a rack would mine with a coin, mining or not: shown before choosing.
export const computeEstimate = (state: GameState, rack: Rack, coin: CoinId): number => rackComputePerHour(state, { ...rack, compute: true }, coin);

// The coin that pays the rack most right now.
export function bestCoin(state: GameState, rack: Rack): CoinId {
  return COIN_IDS.reduce((best, id) => (computeEstimate(state, rack, id) > computeEstimate(state, rack, best) ? id : best), COIN_IDS[0]!);
}

export function computePerHour(state: GameState): number {
  let sum = 0;
  for (const room of state.site.rooms) for (const rack of room.racks) sum += rackComputePerHour(state, rack);
  return sum;
}

export function stepCompute(state: GameState): void {
  stepMarket(state.market, state.minute);
  const earned = computePerHour(state) / 60;
  state.cash += earned;
  state.stats.computeEarned += earned;
}

// Starts mining on a rack, with the coin given or the best one, or stops it.
export function setCompute(state: GameState, rack: Rack, on: boolean, coin?: CoinId): void {
  if (!on) {
    delete rack.compute;
    return;
  }
  rack.compute = true;
  delete rack.ai;
  rack.coin = coin ?? bestCoin(state, rack);
}
