import { ROLES, STAFF, type Role } from "../data/staff";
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
  let role: Role | "all" = "all";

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

  // the team as a grid of small cards, filtered by job, so it never scrolls far
  function teamTab(state: GameState): void {
    if (state.staff.length === 0) {
      const empty = el("div", "team-empty");
      empty.append(el("p", "dim", t("team.empty")), button(`${t("team.tabHire")} →`, "", () => { tab = "hire"; lastKey = ""; update(); }));
      body.append(empty);
      return;
    }
    const roles = ROLES.filter((r) => state.staff.some((e) => e.role === r));
    if (role !== "all" && !roles.includes(role)) role = "all";
    const filters = el("div", "staff-filters");
    const chip = (id: Role | "all", label: string, n: number) => {
      const b = el("button", `staff-filter ${id}${role === id ? " on" : ""}`);
      b.type = "button";
      b.append(el("span", "", label), el("span", "dim", String(n)));
      b.addEventListener("click", () => { role = id; lastKey = ""; update(); });
      filters.append(b);
    };
    chip("all", t("team.all"), state.staff.length);
    for (const r of roles) chip(r, t(`team.roles.${r}`), state.staff.filter((e) => e.role === r).length);
    const notes = el("div", "staff-notes");
    notes.append(el("span", "dim", state.monitoring ? t("team.noteMonitoring") : t("team.noteNoMonitoring")));
    if (state.siteDev > 0 || state.staff.some((e) => e.role === "dev")) {
      const site = el("span", "cold", t("team.site", { n: siteLevel(state) }));
      site.title = t("team.siteWhy");
      notes.append(site);
    }
    body.append(filters, notes);
    const grid = el("div", "staff-grid");
    for (const e of state.staff.filter((x) => role === "all" || x.role === role)) {
      const card = el("div", `staff ${e.role}`);
      const top = el("div", "staff-top");
      const who = el("div", "who");
      who.append(el("div", "hi", e.name), el("div", "dim", `${t(`team.role.${e.role}`)} · ${t("team.level", { n: levelOf(e) })}`));
      const fire = button("×", "staff-fire", () => actions.fire(e.id));
      fire.title = `${t("team.fire")} · ${t("team.fireWhy")}`;
      top.append(avatar(e), who, fire);
      const st = status(state, e);
      const now = el("div", `staff-status ${st.cls}`, st.text);
      // stars in one line: speed, reliability, stamina
      const mini = el("div", "staff-stars");
      for (const [k, n, why] of [["team.speedShort", e.speed, t(`team.speedWhy.${e.role}`)], ["team.reliabilityShort", e.reliability, t(`team.reliabilityWhy.${e.role}`)], ["team.staminaShort", e.stamina, t("team.staminaWhy")]] as const) {
        const one = el("span", "staff-star");
        one.title = `${t(k.replace("Short", "") as "team.speed")} · ${why}`;
        one.append(el("span", "dim", t(k)), el("span", "gold", String(n)), el("span", "dim", "★"));
        mini.append(one);
      }
      const tired = el("div", "fatigue");
      const bar = el("div", "fatigue-bar");
      const fill = el("div", e.fatigue >= 75 || e.resting ? "alert" : e.fatigue >= 45 ? "heat" : "cold");
      fill.style.width = `${Math.round(e.fatigue)}%`;
      bar.append(fill);
      tired.append(bar);
      tired.title = `${t("team.fatigue")} ${Math.round(e.fatigue)} % · ${t("team.fatigueWhy")}`;
      const foot = el("div", "staff-foot");
      foot.append(el("span", "hi", `${fmtEur(perMonth(e.wage))} ${t("team.perMonth")}`),
        el("span", "dim", e.role === "marketing" || e.role === "dev" ? "" : t("team.reacts", { n: Math.round(delayOf(e)) })));
      card.append(top, now, mini, tired, foot);
      grid.append(card);
    }
    body.append(grid);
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
      tab, role, state.cash >= STAFF.hireFee, state.cash >= STAFF.refreshPrice, soldServers(state) >= STAFF.unlock, state.monitoring,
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
