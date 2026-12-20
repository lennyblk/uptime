import { graceOf } from "../../src/sim/contracts";
import { expect, test } from "vitest";
import { CONTRACTS } from "../../src/data/contracts";
import { MAILS } from "../../src/data/mails";
import { addServer, placeRack } from "../../src/sim/actions";
import { signOffer } from "../../src/sim/contracts";
import { replyMail, stepMails } from "../../src/sim/mails";
import { createGameState, type GameState, type Mail } from "../../src/sim/state";

function game(): GameState {
  const s = createGameState(2);
  const room = s.site.rooms[0]!;
  placeRack(s, room, 20, 20);
  addServer(s, room, 21, 21, "web");
  s.offers.push({ id: 500, client: "veloce", kind: "web", count: 1, perHour: 30, days: 30, expiresAt: s.minute + 60 });
  signOffer(s, 500);
  s.minute += Math.max(...s.contracts.map(graceOf)) + 1;
  s.contracts[0]!.satisfaction = 50;
  return s;
}
const server = (s: GameState) => s.site.rooms[0]!.racks[0]!.servers[0]!;
const freeze = (s: GameState) => (server(s).fault = { kind: "freeze", since: s.minute, until: null });
// a complaint about nothing
function falseAlarm(s: GameState): Mail {
  const m: Mail = { id: 900, contractId: 500, topic: "slow", serverId: null, real: false, sentAt: s.minute, handled: false };
  s.mails.push(m);
  return m;
}

test("a breakdown brings a mail from the client, once", () => {
  const s = game();
  freeze(s);
  stepMails(s);
  stepMails(s);
  expect(s.mails.filter((m) => m.real)).toHaveLength(1);
  expect(s.mails[0]).toMatchObject({ contractId: 500, topic: "freeze", serverId: server(s).id, handled: false });
});

test("answering that we are on it keeps the mail until the server is fixed", () => {
  const s = game();
  freeze(s);
  stepMails(s);
  expect(replyMail(s, s.mails[0]!.id, "ack")).toBeNull();
  expect(s.mails[0]!.handled).toBe(true);
  expect(s.contracts[0]!.satisfaction).toBe(50 + MAILS.ack.real);
  delete server(s).fault;
  stepMails(s);
  expect(s.mails.filter((m) => m.real)).toEqual([]);
});

test("denying a real problem is caught; denying a false alarm pays off", () => {
  const s = game();
  freeze(s);
  stepMails(s);
  const rep = s.reputation;
  replyMail(s, s.mails[0]!.id, "deny");
  expect(s.contracts[0]!.satisfaction).toBe(50 + MAILS.deny.real);
  expect(s.reputation).toBeLessThan(rep);

  const t = game();
  const before = t.reputation;
  replyMail(t, falseAlarm(t).id, "deny");
  expect(t.contracts[0]!.satisfaction).toBe(50 + MAILS.deny.false);
  expect(t.reputation).toBeGreaterThan(before);
  expect(t.mails).toEqual([]);
});

test("a gesture on a real problem does not get the same mail straight back", () => {
  const s = game();
  freeze(s);
  stepMails(s);
  replyMail(s, s.mails[0]!.id, "credit");
  stepMails(s);
  expect(s.mails.filter((m) => m.real)).toMatchObject([{ handled: true }]);
});

test("a gesture costs money and is refused without it", () => {
  const s = game();
  const id = falseAlarm(s).id;
  s.cash = 1;
  expect(replyMail(s, id, "credit")).toBe("cash");
  s.cash = 1000;
  expect(replyMail(s, id, "credit")).toBeNull();
  expect(s.cash).toBe(1000 - 30 * MAILS.creditHours);
  expect(s.contracts[0]!.satisfaction).toBe(50 + MAILS.credit.false);
});

test("a mail left unanswered costs, and the client writes again if it is still broken", () => {
  const s = game();
  freeze(s);
  stepMails(s);
  const first = s.mails[0]!.id;
  s.minute += MAILS.deadlineMinutes;
  stepMails(s);
  expect(s.contracts[0]!.satisfaction).toBe(50 + MAILS.ignore.real);
  expect(s.mails.filter((m) => m.real).map((m) => m.id)).not.toContain(first);
  expect(s.mails.filter((m) => m.real)).toHaveLength(1);
});

test("clients sometimes write about nothing", () => {
  const s = game();
  for (let i = 0; i < 40000 && s.mails.length === 0; i++) {
    stepMails(s);
    s.minute++;
  }
  expect(s.mails[0]!.real).toBe(false);
});
