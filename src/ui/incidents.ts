import { shielded } from "../sim/events";
import { EVENTS } from "../data/events";
import { MAILS } from "../data/mails";
import { hasSpare } from "../sim/contracts";
import { fmtClock, fmtDelta, fmtEur, fmtPct, t } from "../i18n";
import { creditPrice, type Answer } from "../sim/mails";
import type { Clim, Contract, GameEvent, GameState, Mail } from "../sim/state";
import { probe } from "../sim/upgrades";
import { el, row } from "./dom";

const VARIANTS = 3;

// One client mail. It names the contract and what they notice, never the machine.
function mailCard(state: GameState, m: Mail, c: Contract): HTMLElement {
  const box = el("div", m.handled ? "ccard" : "ccard late");
  const head = el("div", "chead");
  head.append(el("span", "hi", c.client), el("span", "cno", `#${c.no}`));
  const v = (m.id % VARIANTS) as 0 | 1 | 2;
  box.append(head, el("p", "msg", t(`msg.${m.topic}.${v}`)));
  const seen = probe(state, m);
  if (seen) box.append(row(t("upg.monitoring"), seen.length === 0 ? t("mail.probeOk") : seen.map((n) => t("log.rack", { n })).join(", "), seen.length === 0 ? "cold" : "alert"));
  if (m.handled) {
    box.append(el("div", "cold", t("mail.handled")));
    return box;
  }
  box.append(row(t("mail.before"), fmtClock(m.sentAt + MAILS.deadlineMinutes), "heat"));
  const actions = el("div", "cactions replies");
  const answers: [Answer, string][] = [["ack", t("mail.ack")], ["credit", `${t("mail.credit")} ${fmtEur(creditPrice(c))}`], ["deny", t("mail.deny")]];
  for (const [answer, label] of answers) {
    const b = el("button", answer, label);
    b.type = "button";
    b.dataset.reply = `${m.id}:${answer}`;
    actions.append(b);
  }
  box.append(actions);
  return box;
}

// The room's own sensor: the only breakdown nobody has to guess.
function climCard(clim: Clim): HTMLElement {
  const box = el("div", "ccard late");
  const head = el("div", "chead");
  head.append(el("span", "", t("msg.sensor")));
  box.append(head, el("p", "msg", t("msg.clim")));
  if (clim.fault!.until !== null) box.append(row(t("fault.repairing"), fmtClock(clim.fault!.until), "cold"));
  return box;
}

// What is coming or going on, and what can be done about it.
function eventCard(state: GameState, e: GameEvent): HTMLElement {
  const box = el("div", "ccard late");
  const client = state.contracts.find((c) => c.id === e.contractId);
  const head = el("div", "chead");
  head.append(el("span", "", t(`event.${e.kind}`)));
  box.append(head, el("p", "msg", t(`event.${e.kind}.text`)));
  if (client) box.append(row(t("card.client"), `${client.client} #${client.no}`));
  box.append(state.minute < e.startsAt ? row(t("event.starts"), fmtClock(e.startsAt), "heat") : row(t("event.ends"), fmtClock(e.endsAt), "dim"));
  if (e.kind === "powercut") {
    const held = state.ups * EVENTS.upsMinutes;
    box.append(row(t("upg.ups"), held > 0 ? `${held} min` : "0", held > 0 ? "cold" : "alert"));
  }
  if (e.kind === "spike" && client) {
    const ok = hasSpare(state, client.kind);
    box.append(el("div", ok ? "cold" : "alert", t(ok ? "event.spareOk" : "event.spareNeeded", { kind: t(`short.${client.kind}`) })));
  }
  if (e.kind === "ddos") {
    if (e.contractId !== null && shielded(state, e.contractId)) box.append(el("div", "cold", t("event.protected")));
    else if (state.minute < e.endsAt - EVENTS.ddos.filterMinutes) {
      const actions = el("div", "cactions");
      const b = el("button", "sign", `${t("event.filter")} ${fmtEur(EVENTS.ddos.filterPrice)}`);
      b.type = "button";
      b.dataset.filter = "1";
      actions.append(b);
      box.append(actions);
    }
  }
  return box;
}

// The current event, client mails oldest first, and broken cooling units.
export function mountIncidents(
  root: HTMLElement,
  getState: () => GameState,
  onReply: (mailId: number, answer: Answer) => void,
  onFilter: () => void,
): { update(): void } {
  // mousedown, not click: the list is rebuilt often (see the left panel).
  root.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail > 1) return;
    const pressed = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (pressed?.dataset.filter) return onFilter();
    const what = pressed?.dataset.reply;
    if (!what) return;
    const [id, answer] = what.split(":");
    onReply(Number(id), answer as Answer);
  });
  let last = "";
  return {
    update() {
      const state = getState();
      const cards: HTMLElement[] = state.event ? [eventCard(state, state.event)] : [];
      for (const room of state.site.rooms) for (const clim of room.clims) if (clim.fault) cards.push(climCard(clim));
      for (const m of state.mails) {
        const c = state.contracts.find((x) => x.id === m.contractId);
        if (c) cards.push(mailCard(state, m, c));
      }
      const next = el("div");
      if (cards.length > 0) {
        const s = el("section", "messages");
        s.append(el("h2", "alert", `${t("panel.incidents")} (${cards.length})`), ...cards);
        next.append(s);
      }
      if (next.innerHTML === last) return;
      last = next.innerHTML;
      root.replaceChildren(...next.childNodes);
    },
  };
}

export function reputationSection(state: GameState): HTMLElement {
  const s = el("section");
  s.append(el("h2", "dim", `${t("top.reputation")} ${fmtPct(state.reputation)}`));
  const moves = state.repEvents.filter((e) => Math.abs(e.delta) >= 0.05); // nothing shown as ±0.0
  if (moves.length === 0) s.append(el("p", "dim", t("rep.none")));
  for (const e of moves.reverse().slice(0, 4)) {
    const up = e.delta > 0;
    const amount = `${up ? "+" : "−"}${fmtDelta(Math.abs(e.delta))}`;
    s.append(row(`${e.client} · ${t(`rep.${e.cause}`)}`, amount, up ? "cold" : "alert"));
  }
  return s;
}
