import { CONFIG } from "../data/config";
import { fmtClock, fmtEur, fmtEurRate, fmtKw, fmtPct, fmtTemp, t, type Key } from "../i18n";
import { netPerHour } from "../sim/contracts";
import { computePerHour } from "../sim/compute";
import { aiPerHour } from "../sim/ai";
import { airTemp } from "../sim/heat";
import { usedKw } from "../sim/power";
import type { GameState } from "../sim/state";
import { el } from "./dom";
import { ICONS } from "./icons";

const SPEED_UI: Record<number, { icon: keyof typeof ICONS; title: Key }> = {
  0: { icon: "pause", title: "top.pause" },
  1: { icon: "speed1", title: "top.speed1" },
  4: { icon: "speed4", title: "top.speed4" },
  16: { icon: "speed16", title: "top.speed16" },
};

function labelled(parent: HTMLElement, key: Key): HTMLSpanElement {
  const wrap = el("span", "stat");
  wrap.append(el("span", "dim", t(key) + " "));
  const value = el("span", "hi");
  wrap.append(value);
  parent.append(wrap);
  return value;
}

export function mountTopbar(
  root: HTMLElement,
  getState: () => GameState,
  onSpeed: (speed: number) => void,
  onMenu: () => void,
  onMarket: () => void,
  onTeam: () => void,
  onAi: () => void,
  onShop: () => void,
): { update(speed: number): void } {
  const menu = el("button", "menubtn", t("top.menu"));
  menu.type = "button";
  menu.addEventListener("click", onMenu);
  const speeds = el("div", "speeds");
  const buttons = CONFIG.speeds.map((s) => {
    const ui = SPEED_UI[s]!;
    const b = el("button");
    b.type = "button";
    b.innerHTML = ICONS[ui.icon];
    b.title = t(ui.title);
    b.setAttribute("aria-label", t(ui.title));
    b.addEventListener("click", () => onSpeed(s));
    speeds.append(b);
    return { s, b };
  });
  const clock = el("span", "hi clock");
  // the stats give way on a narrow screen; the market button never does
  const stats = el("div", "top-stats");
  root.append(menu, speeds, clock, stats);
  const cash = labelled(stats, "top.cash");
  const net = labelled(stats, "top.net");
  const power = labelled(stats, "top.power");
  const gauge = el("span", "gauge");
  const gaugeFill = el("i");
  gauge.append(gaugeFill);
  power.parentElement!.append(gauge);
  power.parentElement!.dataset.stat = "power";
  const air = labelled(stats, "top.air");
  const rep = labelled(stats, "top.reputation");
  // the market, pinned top right: an icon so it is seen, what mining earns
  const marketStat = el("button", "market-btn");
  marketStat.type = "button";
  marketStat.dataset.stat = "market";
  const marketIcon = el("span", "market-icon");
  marketIcon.innerHTML = ICONS.market;
  const marketText = el("span", "market-label", t("top.marketBtn"));
  const market = el("span", "market-earn");
  marketStat.append(marketIcon, marketText, market);
  marketStat.addEventListener("click", onMarket);
  // the team, beside it
  const teamBtn = el("button", "market-btn team-btn");
  teamBtn.type = "button";
  const teamIcon = el("span", "market-icon");
  teamIcon.innerHTML = ICONS.team;
  const teamCount = el("span", "market-earn");
  teamBtn.append(teamIcon, el("span", "market-label", t("top.teamBtn")), teamCount);
  teamBtn.title = t("top.teamHelp");
  teamBtn.addEventListener("click", onTeam);
  // the AI platform
  const aiBtn = el("button", "market-btn ai-top");
  aiBtn.type = "button";
  const aiIcon = el("span", "market-icon");
  aiIcon.innerHTML = ICONS.ai;
  const aiEarn = el("span", "market-earn");
  aiBtn.append(aiIcon, el("span", "market-label", t("top.aiBtn")), aiEarn);
  aiBtn.title = t("top.aiHelp");
  aiBtn.addEventListener("click", onAi);
  const shopBtn = el("button", "market-btn shop-top");
  shopBtn.type = "button";
  const shopIcon = el("span", "market-icon");
  shopIcon.innerHTML = ICONS.shop;
  shopBtn.append(shopIcon, el("span", "market-label", t("shop.btn")));
  shopBtn.title = t("shop.help");
  shopBtn.addEventListener("click", onShop);
  root.append(shopBtn, teamBtn, aiBtn, marketStat);

  return {
    update(speed: number) {
      const s = getState();
      for (const { s: v, b } of buttons) b.classList.toggle("on", v === speed);
      clock.textContent = fmtClock(s.minute);
      cash.textContent = fmtEur(s.cash);
      const raw = netPerHour(s);
      const n = Math.abs(raw) < 0.005 ? 0 : raw;
      net.textContent = `${n >= 0 ? "+" : ""}${fmtEurRate(n)}`;
      net.className = n >= 0 ? "cold" : "alert";
      const used = usedKw(s.site);
      power.textContent = `${fmtKw(used)} / ${fmtKw(s.site.capKw)}`;
      const ratio = s.site.capKw > 0 ? used / s.site.capKw : 0;
      gaugeFill.style.width = `${Math.min(100, ratio * 100)}%`;
      gaugeFill.classList.toggle("alert", ratio > CONFIG.display.powerAlertRatio);
      const room = s.site.rooms[0];
      const a = room ? airTemp(room) : CONFIG.heat.ambient;
      air.textContent = fmtTemp(a);
      const d = CONFIG.display;
      air.className = a > d.airAlertC ? "alert" : a > d.airWarnC ? "heat" : "hi";
      rep.textContent = fmtPct(s.reputation);
      // what the room mines; a click opens the market
      const mining = computePerHour(s);
      market.textContent = mining > 0 ? `+${fmtEurRate(mining)}` : "";
      marketStat.classList.toggle("earning", mining > 0);
      marketStat.title = t("top.marketHelp", { earned: fmtEur(s.stats.computeEarned) });
      const ai = aiPerHour(s);
      aiEarn.textContent = ai > 0 ? `+${fmtEurRate(ai)}` : "";
      teamCount.textContent = s.staff.length > 0 ? String(s.staff.length) : "";
    },
  };
}
