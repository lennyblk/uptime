import { expect, test } from "vitest";
import { CONFIG } from "../../src/data/config";
import { addServer, placeRack } from "../../src/sim/actions";
import { signOffer, stepContracts } from "../../src/sim/contracts";
import { activeGoals, GOALS, stepGoals } from "../../src/sim/goals";
import { replyMail } from "../../src/sim/mails";
import { createGameState } from "../../src/sim/state";

function signed() {
  const s = createGameState(2);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 2, perHour: 30, days: 3, expiresAt: s.minute + 60 });
  signOffer(s, 500);
  return s;
}

test("a new game starts with 100 000 and three goals to chase", () => {
  const s = createGameState();
  expect(CONFIG.startCash).toBe(100000);
  expect(activeGoals(s).map((g) => g.id)).toEqual(GOALS.slice(0, 3).map((g) => g.id));
});

test("a goal reached pays once and gives way to the next", () => {
  const s = signed();
  const cash = s.cash;
  stepGoals(s);
  stepGoals(s);
  expect(s.goalsDone).toEqual(["first-contract"]);
  expect(s.cash).toBe(cash + GOALS[0]!.reward);
  expect(activeGoals(s).map((g) => g.id)).toEqual(GOALS.slice(1, 4).map((g) => g.id));
});

test("progress follows what the player does", () => {
  const s = signed();
  const room = s.site.rooms[0]!;
  const serve = GOALS.find((g) => g.id === "serve")!;
  expect(serve.value(s)).toBe(0);
  addServer(s, room, 21, 21, "web");
  addServer(s, room, 21, 21, "web");
  stepContracts(s); // the servers join the contract
  expect(serve.value(s)).toBeGreaterThanOrEqual(serve.target);

  s.mails.push({ id: 900, contractId: 500, topic: "slow", serverId: null, real: false, sentAt: s.minute, handled: false });
  replyMail(s, 900, "deny");
  expect(s.stats.goodReplies).toBe(1);
});

test("a clean day counts only while nothing is being penalised", () => {
  const s = signed();
  stepGoals(s);
  expect(s.stats.cleanMinutes).toBe(1);
  s.contracts[0]!.late = true;
  stepGoals(s);
  expect(s.stats.cleanMinutes).toBe(0);
});
