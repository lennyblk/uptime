import { STAFF, type Role } from "../data/staff";
import { fmtEur, fmtEurRate, t } from "../i18n";
import { delayOf, levelOf, siteLevel } from "../sim/staff";
import type { Employee, GameState, Person } from "../sim/state";
import { soldServers } from "../sim/upgrades";
import { el } from "./dom";

export interface TeamActions {
  hire(index: number): void;
  fire(id: number): void;
  refresh(): void;
}

type Tab = "team" | "hire";
const perMonth = (wage: number) => wage * STAFF.hoursPerMonth;

// Five stars, the first `n` lit.
function stars(n: number): HTMLElement {
  const s = el("span", "stars");
  s.title = `${n}/5`;
  for (let i = 1; i <= 5; i++) s.append(el("span", i <= n ? "on" : "", "★"));
  return s;
}

function avatar(p: Person): HTMLElement {
  const a = el("div", `avatar ${p.role}`);
  a.textContent = p.name.split(" ").map((w) => w[0]).join("");
  return a;
}

function skill(name: string, why: string, n: number): HTMLElement {
  const r = el("div", "skill");
  r.title = why;
  r.append(el("span", "dim", name), stars(n));
  return r;
}

function skills(p: Person): HTMLElement {
  const box = el("div", "skills");
  box.append(
    skill(t("team.speed"), t(`team.speedWhy.${p.role}`), p.speed),
    skill(t("team.reliability"), t(`team.reliabilityWhy.${p.role}`), p.reliability),
    skill(t("team.stamina"), t("team.staminaWhy"), p.stamina),
  );
  return box;
}

// What someone is doing right now, and the colour that says it.
function status(state: GameState, e: Employee): { text: string; cls: string } {
  if (e.resting) return { text: t("team.resting"), cls: "heat" };
  if (e.job?.kind === "rack") return { text: t("team.onRack", { n: e.job.no }), cls: "cold" };
  if (e.job?.kind === "clim") return { text: t("team.onClim"), cls: "cold" };
  if (e.job?.kind === "mail") return { text: t("team.onMail"), cls: "cold" };
  if (e.job?.kind === "order") return { text: t("team.onOrder", { n: e.job.no }), cls: "cold" };
  if (e.job?.kind === "install") return { text: t("team.onInstall", { n: e.job.no }), cls: "cold" };
  if (e.role === "assembler" && state.minute >= e.busyUntil && state.stock.some((d) => d.readyAt <= state.minute)) return { text: t("team.noRoom"), cls: "heat" };
  if (e.role === "marketing") return { text: t("team.campaign"), cls: "cold" };
  if (e.role === "dev") return { text: t("team.coding"), cls: "cold" };
  return { text: state.minute < e.busyUntil ? t("team.busy") : t("team.idle"), cls: "dim" };
}

// The team window: who works here, and three people who could.
export function openTeam(getState: () => GameState, actions: TeamActions, onClose: () => void, first?: Tab): { update(): void; close(): void } {
  let tab: Tab = first ?? (getState().staff.length > 0 ? "team" : "hire");
  let lastKey = "";

  const back = el("div", "modal-back");
  const box = el("div", "modal teamwin");
  back.append(box);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });

  const head = el("div", "modal-head");
  const shut = el("button", "modal-close", "×");
  shut.type = "button";
  shut.title = t("market.close");
  shut.addEventListener("click", () => close());
  const payroll = el("span", "dim");
  head.append(el("h2", "hi", t("team.title")), payroll, shut);

  const tabs = el("div", "rack-tabs");
  const tabBtn = (id: Tab, label: string) => {
    const b = el("button", "rack-tab", label);
    b.type = "button";
    b.addEventListener("click", () => { tab = id; lastKey = ""; update(); });
    tabs.append(b);
    return b;
  };
  const teamBtn = tabBtn("team", "");
  const hireBtn = tabBtn("hire", t("team.tabHire"));
  const body = el("div", "team-body");
  box.append(head, tabs, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);

  function button(label: string, cls: string, onClick: () => void, disabled = false): HTMLButtonElement {
    const b = el("button", cls, label);
    b.type = "button";
    b.disabled = disabled;
    b.addEventListener("click", onClick);
    return b;
  }

  function teamTab(state: GameState): void {
    if (state.staff.length === 0) {
      const empty = el("div", "team-empty");
      empty.append(el("p", "dim", t("team.empty")), button(`${t("team.tabHire")} →`, "", () => { tab = "hire"; lastKey = ""; update(); }));
      body.append(empty);
      return;
    }
    const list = el("div", "staff-list");
    for (const e of state.staff) {
      const card = el("div", `staff ${e.role}`);
      const who = el("div", "who");
      const name = el("div", "hi", e.name);
      const role = el("div", "dim", `${t(`team.role.${e.role}`)} · ${t("team.level", { n: levelOf(e) })}`);
      who.append(name, role);
      const st = status(state, e);
      const now = el("div", `staff-status ${st.cls}`, st.text);
      // fatigue gauge: calm, then warm, then worn out
      const tired = el("div", "fatigue");
      const bar = el("div", "fatigue-bar");
      const fill = el("div", e.fatigue >= 75 || e.resting ? "alert" : e.fatigue >= 45 ? "heat" : "cold");
      fill.style.width = `${Math.round(e.fatigue)}%`;
      bar.append(fill);
      tired.append(el("span", "dim", t("team.fatigue")), bar);
      tired.title = t("team.fatigueWhy");
      const react = el("div", "dim", e.role === "marketing" || e.role === "dev" ? "" : t("team.reacts", { n: Math.round(delayOf(e)) }));
      const pay = el("div", "staff-pay");
      pay.append(el("span", "hi", fmtEur(perMonth(e.wage))), el("span", "dim", ` ${t("team.perMonth")} · ${fmtEurRate(e.wage)}`));
      const fire = button(t("team.fire"), "minor", () => actions.fire(e.id));
      fire.title = t("team.fireWhy");
      card.append(avatar(e), who, skills(e), el("div", "staff-live"), fire);
      const live = card.querySelector(".staff-live")!;
      live.append(now, tired, react, pay);
      list.append(card);
    }
    body.append(list);
    const note = el("p", "dim team-note", state.monitoring ? t("team.noteMonitoring") : t("team.noteNoMonitoring"));
    body.append(note);
    if (state.siteDev > 0 || state.staff.some((e) => e.role === "dev")) {
      const site = el("p", "team-note cold", t("team.site", { n: siteLevel(state) }));
      site.title = t("team.siteWhy");
      body.append(site);
    }
  }

  function hireTab(state: GameState): void {
    const sold = soldServers(state);
    const locked = sold < STAFF.unlock;
    const intro = el("p", "dim", locked ? t("upg.locked", { n: STAFF.unlock, have: sold }) : t("team.hireIntro"));
    if (locked) intro.className = "heat";
    body.append(intro);
    const grid = el("div", "profiles");
    state.recruits.list.forEach((p, i) => {
      const card = el("div", `profile ${p.role}`);
      const top = el("div", "profile-top");
      const who = el("div", "who");
      who.append(el("div", "hi", p.name), el("div", "dim", `${t(`team.role.${p.role}`)} · ${t("team.years", { n: p.years })}`));
      top.append(avatar(p), who);
      const what = el("p", "dim profile-what", t(`team.does.${p.role}`));
      const wage = el("div", "profile-wage");
      wage.append(el("span", "hi big", fmtEur(perMonth(p.wage))), el("span", "dim", ` ${t("team.perMonth")} · ${fmtEurRate(p.wage)}`));
      const hire = button(`${t("team.hire")} · ${fmtEur(STAFF.hireFee)}`, "", () => actions.hire(i), locked || state.cash < STAFF.hireFee);
      hire.title = t("team.hireWhy");
      card.append(top, what, skills(p), wage, hire);
      grid.append(card);
    });
    if (state.recruits.list.length === 0) grid.append(el("p", "dim", t("team.noneLeft")));
    body.append(grid);
    const foot = el("div", "modal-foot team-foot");
    foot.append(
      el("span", "dim", t("team.newDaily")),
      button(`${t("team.more")} · ${fmtEur(STAFF.refreshPrice)}`, "minor", () => actions.refresh(), state.cash < STAFF.refreshPrice),
    );
    body.append(foot);
  }

  function update(): void {
    const state = getState();
    const total = state.staff.reduce((s, e) => s + perMonth(e.wage), 0);
    payroll.textContent = state.staff.length > 0 ? t("team.payroll", { eur: fmtEur(total) }) : "";
    teamBtn.textContent = `${t("team.tabTeam")} (${state.staff.length})`;
    teamBtn.classList.toggle("on", tab === "team");
    hireBtn.classList.toggle("on", tab === "hire");
    // rebuilt only when something shown changes
    const key = JSON.stringify([
      tab, state.cash >= STAFF.hireFee, state.cash >= STAFF.refreshPrice, soldServers(state) >= STAFF.unlock, state.monitoring,
      state.recruits.list.map((p) => p.name),
      siteLevel(state), state.staff.map((e) => [e.id, e.resting, e.job, Math.round(e.fatigue), levelOf(e), state.minute < e.busyUntil, Math.round(delayOf(e))]),
    ]);
    if (key === lastKey) return;
    lastKey = key;
    body.replaceChildren();
    if (tab === "team") teamTab(state);
    else hireTab(state);
  }

  function close(): void {
    window.removeEventListener("keydown", onKey, true);
    back.remove();
    onClose();
  }

  update();
  return { update, close };
}

export type { Role };
