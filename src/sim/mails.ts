import { CONTRACTS } from "../data/contracts";
import { MAILS } from "../data/mails";
import { random, serversByContract } from "./contracts";
import { pushLog } from "./log";
import { changeRep } from "./reputation";
import type { Contract, GameState, Mail, MailTopic, Refusal, Server } from "./state";

export type Answer = "ack" | "credit" | "deny";

const broken = (s: Server) => s.fault?.kind === "freeze" || s.fault?.kind === "part";

type Owned = ReturnType<typeof serversByContract>;

function serversOf(owned: Owned, contractId: number): { server: Server; hot: boolean }[] {
  return (owned.get(contractId) ?? []).map(({ server, rack }) => ({ server, hot: rack.hot || !!rack.slow }));
}

function send(state: GameState, c: Contract, topic: MailTopic, serverId: number | null, real: boolean): void {
  state.mails.push({ id: state.nextId++, contractId: c.id, topic, serverId, real, sentAt: state.minute, handled: false });
}

function mood(c: Contract, delta: number): void {
  c.satisfaction = Math.max(0, Math.min(100, c.satisfaction + delta));
}

// Is what the mail was about over?
function settled(owned: Owned, m: Mail): boolean {
  const mine = serversOf(owned, m.contractId);
  if (m.topic === "slow") return !mine.some((x) => x.hot);
  return !mine.some((x) => x.server.id === m.serverId && broken(x.server));
}

export function stepMails(state: GameState): void {
  const contracts = new Map(state.contracts.map((c) => [c.id, c]));
  const owned = serversByContract(state); // mails never change who holds what
  state.mails = state.mails.filter((m) => {
    const c = contracts.get(m.contractId);
    if (!c) return false;
    if (m.handled) return !settled(owned, m);
    if (state.minute < m.sentAt + MAILS.deadlineMinutes) return true;
    mood(c, m.real ? MAILS.ignore.real : MAILS.ignore.false);
    changeRep(state, MAILS.repIgnored, "ignored", c.client);
    pushLog(state, "mail-bad", c.id, c.client);
    return false;
  });

  for (const c of state.contracts) {
    if (state.minute <= c.signedAt + CONTRACTS.graceMinutes) continue;
    const mine = serversOf(owned, c.id);
    const mails = state.mails.filter((m) => m.contractId === c.id);
    // every breakdown gets written about, again if the first mail was let slide
    for (const { server } of mine) {
      if (broken(server) && server.fault!.until === null && !mails.some((m) => m.serverId === server.id)) {
        send(state, c, server.fault!.kind as "freeze" | "part", server.id, true);
      }
    }
    const slow = mails.some((m) => m.topic === "slow");
    if (!slow && mine.some((x) => x.hot) && random(state) < MAILS.slowPerHour / 60) send(state, c, "slow", null, true);
    // and sometimes the trouble is on their side; it reads exactly the same
    if (!mails.some((m) => !m.handled) && random(state) < MAILS.falsePerHour / 60) {
      const topic = (["freeze", "part", "slow"] as const)[Math.floor(random(state) * 3)]!;
      send(state, c, topic, null, false);
    }
  }
}

export function creditPrice(c: Contract): number {
  return Math.round(c.perHour * MAILS.creditHours);
}

export function replyMail(state: GameState, mailId: number, answer: Answer): Refusal | null {
  const m = state.mails.find((x) => x.id === mailId);
  const c = m && state.contracts.find((x) => x.id === m.contractId);
  if (!m || !c || m.handled) return null;
  if (answer === "credit") {
    if (state.cash < creditPrice(c)) return "cash";
    state.cash -= creditPrice(c);
  }
  const delta = MAILS[answer][m.real ? "real" : "false"];
  mood(c, delta);
  if (delta > 0) state.stats.goodReplies += 1;
  if (answer === "deny") changeRep(state, m.real ? MAILS.repCaught : MAILS.repFirm, m.real ? "caught" : "firm", c.client);
  pushLog(state, delta > 0 ? "mail-good" : "mail-bad", c.id, c.client);
  // anything but a denial on a real problem stays on the list until it is fixed
  if (answer !== "deny" && m.real && !settled(serversByContract(state), m)) m.handled = true;
  else state.mails = state.mails.filter((x) => x !== m);
  return null;
}
