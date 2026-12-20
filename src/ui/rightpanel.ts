import { fmtEur, fmtClock, t } from "../i18n";
import type { GameState, LogEntry } from "../sim/state";
import { mountContracts } from "./contracts";
import type { Answer } from "../sim/mails";
import { el } from "./dom";
import { goalsSection } from "./goals";
import { mountIncidents, reputationSection } from "./incidents";

export function logLine(e: LogEntry): { text: string; cls: string } {
  const rack = () => t("log.rack", { n: e.ref });
  if (e.code === "rack-slow") return { text: `${rack()} · ${t("log.rack-slow")}`, cls: "alert" };
  if (e.code === "rack-warm") return { text: `${rack()} · ${t("log.rack-warm")}`, cls: "heat" };
  if (e.code === "rack-hot") return { text: `${rack()} · ${t("log.rack-hot")}`, cls: "alert" };
  if (e.code === "rack-ok") return { text: `${rack()} · ${t("log.rack-ok")}`, cls: "cold" };
  if (e.code === "offer-new" || e.code === "contract-signed" || e.code === "contract-late" || e.code === "contract-done") {
    const cls = e.code === "contract-late" ? "alert" : e.code === "offer-new" ? "hi" : "cold";
    return { text: `${e.name ?? ""} · ${t(`log.${e.code}`)}`, cls };
  }
  if (e.code === "save-failed") return { text: t("log.save-failed"), cls: "alert" };
  if (e.code === "server-freeze" || e.code === "server-part") return { text: `${rack()} · ${t(`log.${e.code}`)}`, cls: "alert" };
  if (e.code === "server-fixed") return { text: `${rack()} · ${t("log.server-fixed")}`, cls: "cold" };
  if (e.code === "clim-fault" || e.code === "clim-fixed") return { text: t(`log.${e.code}`), cls: e.code === "clim-fault" ? "alert" : "cold" };
  if (e.code === "contract-down" || e.code === "contract-lost") return { text: `${e.name ?? ""} · ${t(`log.${e.code}`)}${e.code === "contract-lost" ? ` −${fmtEur(e.ref)}` : ""}`, cls: "alert" };
  if (e.code === "mail-good" || e.code === "mail-bad") return { text: `${e.name ?? ""} · ${t(`log.${e.code}`)}`, cls: e.code === "mail-good" ? "cold" : "alert" };
  if (e.code === "offer-gone") return { text: `${e.name ?? ""} · ${t("log.offer-gone")}`, cls: "heat" };
  if (e.code === "event-heatwave" || e.code === "event-powercut" || e.code === "event-ddos" || e.code === "event-spike" || e.code === "event-end")
    return { text: t(`log.${e.code}`), cls: e.code === "event-end" ? "cold" : "alert" };
  if (e.code === "order") return { text: `${e.name ?? ""} · ${e.ref} ${t("log.order")}`, cls: "cold" };
  if (e.code === "goal-done") return { text: `${t("log.goal-done")} +${fmtEur(e.ref)}`, cls: "cold" };
  return { text: t(`refuse.${e.code}`), cls: "heat" };
}

export function mountRightPanel(
  root: HTMLElement,
  getState: () => GameState,
  onSign: (id: number) => void,
  onRefuse: (id: number) => void,
  onReply: (mailId: number, answer: Answer) => void,
  onHaggle: (id: number) => void,
  onFilter: () => void,
): { update(): void } {
  const broken = el("div");
  const goals = el("div");
  const business = el("div");
  const rep = el("div");
  root.append(broken, goals, rep, business);
  let lastGoals = "";
  const incidents = mountIncidents(broken, getState, onReply, onFilter);
  const contracts = mountContracts(business, getState, onSign, onRefuse, onHaggle);
  const s = el("section");
  s.append(el("h2", "dim", t("panel.log")));
  const list = el("div", "log");
  s.append(list);
  root.append(s);
  let lastRep = "";
  let shown = -1;
  let lastEntry: LogEntry | undefined;
  return {
    update() {
      incidents.update();
      const aims = goalsSection(getState());
      if (aims.innerHTML !== lastGoals) {
        lastGoals = aims.innerHTML;
        goals.replaceChildren(aims);
      }
      contracts.update();
      const next = reputationSection(getState());
      if (next.innerHTML !== lastRep) {
        lastRep = next.innerHTML;
        rep.replaceChildren(next);
      }
      const log = getState().log;
      const newest = log[log.length - 1];
      if (log.length === shown && newest === lastEntry) return;
      shown = log.length;
      lastEntry = newest;
      const lines = [...log].reverse().map((e) => {
        const m = logLine(e);
        const line = el("div", "logline");
        line.append(el("span", "dim", fmtClock(e.minute)), el("span", m.cls, m.text));
        return line;
      });
      list.replaceChildren(...lines);
    },
  };
}
