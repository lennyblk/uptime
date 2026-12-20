import { AI, AI_PRICES, type AiPrice } from "../data/ai";
import type { ServerKind } from "../data/equipment";
import { fmtEur, fmtEurRate, fmtNum, fmtPct, t, type Key } from "../i18n";
import { aiCapacity, aiDemand, aiLoad, aiPerHour, rackAiCapacity, serving } from "../sim/ai";
import { linkOf } from "../sim/network";
import type { GameState, Rack } from "../sim/state";
import { soldServers } from "../sim/upgrades";
import { el } from "./dom";
import { icon } from "./leftpanel";

export interface AiActions {
  launch(): void;
  price(p: AiPrice): void;
  train(): void;
  rack(rackId: number, on: boolean): void;
}

const KINDS: ServerKind[] = ["web", "storage", "gpu"];
const free = (r: Rack) => r.servers.filter((s) => s.contractId === null);
const people = (n: number) => fmtNum(Math.round(n));

// A canvas drawn at the screen's pixel density.
function sharp(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// Subscribers (filled line) against what the racks can serve (dashed), hour by hour.
function drawChart(canvas: HTMLCanvasElement, state: GameState): void {
  const ctx = sharp(canvas);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);
  const pts = [...state.ai.history, { users: state.ai.users, cap: aiCapacity(state), perHour: 0 }];
  const top = Math.max(1, ...pts.map((p) => Math.max(p.users, p.cap))) * 1.15;
  const pad = { l: 4, r: 4, t: 8, b: 4 };
  const x = (i: number) => pad.l + (pts.length < 2 ? w - pad.l - pad.r : (i / (pts.length - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - v / top) * (h - pad.t - pad.b);
  // grid
  ctx.strokeStyle = css("--line");
  ctx.lineWidth = 1;
  for (let k = 1; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(0, Math.round((h * k) / 4) + 0.5);
    ctx.lineTo(w, Math.round((h * k) / 4) + 0.5);
    ctx.stroke();
  }
  if (pts.length < 2) return;
  // capacity
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = css("--dim");
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p.cap)) : ctx.moveTo(x(i), y(p.cap))));
  ctx.stroke();
  ctx.setLineDash([]);
  // subscribers
  const ai = css("--ai");
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(x(i), y(p.users)) : ctx.moveTo(x(i), y(p.users))));
  ctx.strokeStyle = ai;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.lineTo(x(pts.length - 1), h);
  ctx.lineTo(x(0), h);
  ctx.closePath();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = ai;
  ctx.fill();
  ctx.globalAlpha = 1;
}

function stat(label: string): { box: HTMLElement; value: HTMLElement; sub: HTMLElement } {
  const box = el("div", "ai-stat");
  const value = el("div", "ai-stat-v");
  const sub = el("div", "ai-stat-s dim");
  box.append(el("div", "dim", label), value, sub);
  return { box, value, sub };
}

// The AI platform window: launch it, then watch subscribers, set the price,
// train better models and give it racks.
export function openAi(getState: () => GameState, actions: AiActions, onClose: () => void): { update(): void; close(): void } {
  const back = el("div", "modal-back");
  const box = el("div", "modal aiwin");
  back.append(box);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  const head = el("div", "modal-head");
  const shut = el("button", "modal-close", "×");
  shut.type = "button";
  shut.title = t("market.close");
  shut.addEventListener("click", () => close());
  const titles = el("div", "upg-titles");
  titles.append(el("h2", "hi", t("ai.title")), el("span", "dim", t("ai.sub")));
  head.append(icon("ai", "ucard-ico ai-ico"), titles, shut);
  const body = el("div", "ai-body");
  box.append(head, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);

  let key = "";
  let live: (() => void)[] = [];
  let canvas: HTMLCanvasElement | null = null;

  const button = (label: string, cls: string, onClick: () => void, disabled = false) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.disabled = disabled;
    b.addEventListener("click", onClick);
    return b;
  };

  function pitch(state: GameState): void {
    const sold = soldServers(state);
    const card = el("div", "ai-pitch");
    card.append(el("h3", "hi", t("ai.pitchTitle")));
    const list = el("ul", "ai-points");
    for (const k of ["ai.point1", "ai.point2", "ai.point3", "ai.point4"] as Key[]) list.append(el("li", "", t(k)));
    card.append(list);
    if (sold < AI.unlock) {
      const lock = el("div", "ucard-lock");
      lock.append(icon("lock"), el("span", "", t("upg.contracted", { have: sold, need: AI.unlock })));
      const bar = el("div", "meter-bar");
      const fill = el("div", "cold");
      fill.style.width = `${Math.round((sold / AI.unlock) * 100)}%`;
      bar.append(fill);
      card.append(lock, bar);
    } else card.append(button(`${t("ai.launch")} · ${fmtEur(AI.launchPrice)}`, "ucard-btn ai-btn", () => actions.launch(), state.cash < AI.launchPrice));
    body.append(card);
  }

  function platform(state: GameState): void {
    const ai = state.ai;
    // the four figures
    const stats = el("div", "ai-stats");
    const users = stat(t("ai.users"));
    const earn = stat(t("ai.earn"));
    const load = stat(t("ai.load"));
    const model = stat(t("ai.model"));
    stats.append(users.box, earn.box, load.box, model.box);
    live.push(() => {
      const s = getState();
      users.value.textContent = people(s.ai.users);
      users.sub.textContent = t("ai.market", { n: people(aiDemand(s)) });
      earn.value.textContent = fmtEurRate(aiPerHour(s));
      earn.value.className = "ai-stat-v ai";
      earn.sub.textContent = t("ai.earned", { eur: fmtEur(s.ai.earned) });
      const l = aiLoad(s);
      load.value.textContent = Number.isFinite(l) ? fmtPct(l * 100) : "—";
      load.value.className = `ai-stat-v ${l > 1 ? "alert" : l > 0.85 ? "heat" : "cold"}`;
      load.sub.textContent = aiCapacity(s) === 0 ? t("ai.noRack") : l > 1 ? t("ai.overloaded") : t("ai.capacity", { n: people(aiCapacity(s)) });
      model.value.textContent = `v${s.ai.level}`;
      model.sub.textContent = s.ai.training ? t("ai.trainingLeft", { h: Math.ceil((s.ai.training.until - s.minute) / 60) }) : s.ai.level >= AI.levels.length ? t("ai.maxModel") : t("ai.ready");
    });
    body.append(stats);
    // chart
    const chart = el("div", "ai-chart");
    const legend = el("div", "ai-legend");
    legend.append(el("span", "ai", `— ${t("ai.users")}`), el("span", "dim", `- - ${t("ai.capacityLegend")}`));
    canvas = el("canvas", "ai-canvas");
    chart.append(legend, canvas);
    body.append(chart);
    // price and model, side by side
    const cols = el("div", "ai-cols");
    const price = el("div", "ai-panel");
    price.append(el("h3", "hi", t("ai.priceTitle")), el("p", "dim ai-why", t("ai.priceWhy")));
    const prices = el("div", "ai-prices");
    for (const p of AI_PRICES) {
      const b = el("button", `ai-price${ai.price === p ? " on" : ""}`);
      b.type = "button";
      const est = el("span", "dim");
      live.push(() => { est.textContent = t("ai.priceEst", { n: people(aiDemand(getState(), p)) }); });
      b.append(el("span", "hi", `${fmtEur(AI.price[p].month)} ${t("team.perMonth")}`), el("span", "dim", t(`ai.price.${p}`)), est);
      b.addEventListener("click", () => actions.price(p));
      prices.append(b);
    }
    price.append(prices);
    const train = el("div", "ai-panel");
    train.append(el("h3", "hi", t("ai.trainTitle")), el("p", "dim ai-why", t("ai.trainWhy")));
    const steps = el("div", "ai-levels");
    for (let lv = 1; lv <= AI.levels.length; lv++) steps.append(el("span", lv <= ai.level ? "on" : ai.training?.level === lv ? "going" : "", `v${lv}`));
    train.append(steps);
    const next = AI.levels[ai.level];
    if (ai.training) {
      const bar = el("div", "meter-bar");
      const fill = el("div", "ai-fill");
      bar.append(fill);
      const total = AI.levels[ai.training.level - 1]!.hours * 60;
      live.push(() => { fill.style.width = `${Math.round((1 - (getState().ai.training ? (getState().ai.training!.until - getState().minute) / total : 0)) * 100)}%`; });
      train.append(bar, el("p", "dim ai-why", t("ai.trainingNow", { pct: fmtPct(AI.trainingTakes * 100) })));
    } else if (next) {
      train.append(
        el("p", "ai-why", t("ai.trainNext", { v: ai.level + 1, h: next.hours, pct: fmtPct(AI.levelPull * 100) })),
        button(`${t("ai.train")} v${ai.level + 1} · ${fmtEur(next.price)}`, "ucard-btn ai-btn", () => actions.train(), state.cash < next.price),
      );
    } else train.append(el("p", "cold", t("ai.maxModel")));
    cols.append(price, train);
    body.append(cols);
    // racks
    const racks = el("div", "ai-panel");
    racks.append(el("h3", "hi", t("ai.racksTitle")), el("p", "dim ai-why", t("ai.racksWhy")));
    const list = state.site.rooms.flatMap((r) => r.racks).filter((r) => r.ai || free(r).length > 0).sort((a, b) => Number(!!b.ai) - Number(!!a.ai) || a.no - b.no);
    if (list.length === 0) racks.append(el("p", "dim", t("ai.noFree")));
    for (const rack of list) {
      const line = el("div", `rack-line${rack.ai ? " ai-on" : ""}`);
      const kinds = el("span", "rack-kinds");
      for (const k of KINDS) {
        const n = free(rack).filter((s) => s.kind === k).length;
        if (n) kinds.append(el("span", `chip ${k}`, `${n} ${t(`short.${k}` as Key)}`));
      }
      const cap = el("span", "dim");
      live.push(() => {
        const s = getState();
        const c = rack.ai ? rackAiCapacity(s, rack) : free(rack).reduce((sum, x) => sum + AI.capacity[x.kind], 0);
        cap.textContent = `${rack.ai ? "" : "~"}${t("ai.capacity", { n: people(c) })}`;
      });
      const mode = rack.compute ? el("span", "chip gold", t("ai.mining")) : el("span", "");
      const unplugged = linkOf(rack) === null;
      line.append(
        el("span", "hi", t("log.rack", { n: rack.no })), kinds, mode, cap,
        button(rack.ai ? t("ai.take") : unplugged ? t("rack.unplugged") : t("ai.give"), rack.ai ? "act" : "act ai-give", () => actions.rack(rack.id, !rack.ai), !rack.ai && unplugged),
      );
      racks.append(line);
    }
    body.append(racks);
  }

  function update(): void {
    const state = getState();
    const next = JSON.stringify([
      state.ai.launched, state.ai.price, state.ai.level, state.ai.training?.level ?? 0, soldServers(state) >= AI.unlock, state.cash >= AI.launchPrice,
      state.cash >= (AI.levels[state.ai.level]?.price ?? Infinity),
      state.site.rooms.flatMap((r) => r.racks).map((r) => [r.id, !!r.ai, !!r.compute, free(r).map((s) => s.kind).join(), linkOf(r) !== null, r.servers.filter((s) => serving(r, s)).length]),
    ]);
    if (next !== key) {
      key = next;
      live = [];
      canvas = null;
      body.replaceChildren();
      if (state.ai.launched) platform(state);
      else pitch(state);
    }
    for (const f of live) f();
    if (canvas) drawChart(canvas, state);
  }

  function close(): void {
    window.removeEventListener("keydown", onKey, true);
    back.remove();
    onClose();
  }

  update();
  return { update, close };
}

