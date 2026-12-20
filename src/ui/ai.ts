import { AI, AI_KINDS, AI_MARKETS, AI_PRICES, type AiKind, type AiPrice } from "../data/ai";
import type { ServerKind } from "../data/equipment";
import { CONTRACTS } from "../data/contracts";
import { fmtEur, fmtEurRate, fmtNum, fmtPct, t, type Key } from "../i18n";
import { aiCapacity, aiDemand, aiLoad, canLaunch, perUserHour, productOf, productPerHour, rackAiCapacity } from "../sim/ai";
import { linkOf } from "../sim/network";
import type { AiProduct, GameState, Rack } from "../sim/state";
import { soldServers } from "../sim/upgrades";
import { el } from "./dom";
import type { ICONS } from "./icons";
import { icon } from "./leftpanel";

export interface AiActions {
  launch(kind: AiKind): number | null; // the new product's id
  price(id: number, p: AiPrice): void;
  train(id: number): void;
  rack(rackId: number, productId: number | null): void;
  assign(rackIds: number[], to: number | "mine" | null): void; // null: neither serve nor mine
  auto(): void;
}

const KINDS: ServerKind[] = ["web", "storage", "gpu"];
export const AI_ICON: Record<AiKind, keyof typeof ICONS> = { llm: "support", image: "image", compute: "ai", voice: "voice" };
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
function drawChart(canvas: HTMLCanvasElement, state: GameState, p: AiProduct): void {
  const ctx = sharp(canvas);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  ctx.clearRect(0, 0, w, h);
  const pts = [...p.history, { users: p.users, cap: aiCapacity(state, p), perHour: 0 }];
  const top = Math.max(1, ...pts.map((x) => Math.max(x.users, x.cap))) * 1.15;
  const x = (i: number) => 4 + (pts.length < 2 ? w - 8 : (i / (pts.length - 1)) * (w - 8));
  const y = (v: number) => 8 + (1 - v / top) * (h - 12);
  ctx.strokeStyle = css("--line");
  ctx.lineWidth = 1;
  for (let k = 1; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(0, Math.round((h * k) / 4) + 0.5);
    ctx.lineTo(w, Math.round((h * k) / 4) + 0.5);
    ctx.stroke();
  }
  if (pts.length < 2) return;
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = css("--dim");
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(x(i), y(q.cap)) : ctx.moveTo(x(i), y(q.cap))));
  ctx.stroke();
  ctx.setLineDash([]);
  const ai = css("--ai");
  ctx.beginPath();
  pts.forEach((q, i) => (i ? ctx.lineTo(x(i), y(q.users)) : ctx.moveTo(x(i), y(q.users))));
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

type Tab = "overview" | "racks" | number; // a number: a product's id

// The AI window: one tab to see every market and launch on it, one per
// product (subscribers, price, model), one to hand racks over.
export function openAi(getState: () => GameState, actions: AiActions, onClose: () => void, first?: number): { update(): void; close(): void } {
  let tab: Tab = first ?? "overview";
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
  const total = el("span", "chip ai");
  head.append(icon("ai", "ucard-ico ai-ico"), titles, total, shut);
  const tabs = el("div", "rack-tabs ai-tabs");
  const body = el("div", "ai-body");
  box.append(head, tabs, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);

  const selected = new Set<number>();
  let key = "";
  let live: (() => void)[] = [];
  let chart: { canvas: HTMLCanvasElement; p: AiProduct } | null = null;
  const go = (next: Tab) => { tab = next; key = ""; update(); };

  const button = (label: string, cls: string, onClick: () => void, disabled = false, title?: string) => {
    const b = el("button", cls, label);
    b.type = "button";
    b.disabled = disabled;
    if (title) b.title = title;
    b.addEventListener("click", onClick);
    return b;
  };

  function overview(state: GameState): void {
    const sold = soldServers(state);
    if (sold < AI.unlock) {
      const lock = el("div", "ucard-lock ai-lock");
      lock.append(icon("lock"), el("span", "", t("upg.contracted", { have: sold, need: AI.unlock })));
      body.append(lock);
    }
    const grid = el("div", "ai-markets");
    for (const kind of AI_KINDS) {
      const m = AI_MARKETS[kind];
      const p = state.ai.products.find((x) => x.kind === kind);
      const card = el("div", `ai-market${p ? " on" : ""}`);
      const top = el("div", "ucard-head");
      const who = el("div", "ucard-who");
      who.append(el("div", "hi", p ? p.name : t(`ai.kind.${kind}` as Key)), el("span", p ? "pill ai" : "pill dim", p ? t(`ai.kind.${kind}` as Key) : t("ai.notLaunched")));
      top.append(icon(AI_ICON[kind], `ucard-ico${p ? " ai-ico" : ""}`), who);
      card.append(top, el("p", "ucard-help", t(`ai.kindWhy.${kind}` as Key)));
      if (p) {
        const facts = el("div", "ucard-facts");
        const f = (label: string, cls: string, fill: () => string) => {
          const v = el("span", cls);
          live.push(() => { v.textContent = fill(); });
          const d = el("div", "fact");
          d.append(el("span", "dim", label), v);
          facts.append(d);
        };
        f(t("ai.users"), "hi", () => people(p.users));
        f(t("ai.earn"), "ai", () => fmtEurRate(productPerHour(getState(), p)));
        f(t("ai.load"), "hi", () => { const l = aiLoad(getState(), p); return Number.isFinite(l) ? fmtPct(l * 100) : "—"; });
        card.append(facts, button(`${t("ai.manage")} →`, "ucard-btn ghost", () => go(p.id)));
      } else {
        const facts = el("div", "ucard-facts");
        // the server it suits best: the most pay against what a client would give for it
        const fit = (k: ServerKind) => (m.capacity[k] * perUserHour(kind, "mid")) / CONTRACTS.perServerHour[k];
        const best = KINDS.reduce((a, k) => (fit(k) > fit(a) ? k : a), "web" as ServerKind);
        const add = (label: string, value: string) => { const d = el("div", "fact"); d.append(el("span", "dim", label), el("span", "hi", value)); facts.append(d); };
        add(t("ai.monthly"), `${fmtEur(m.month.mid)}`);
        add(t("ai.perServer", { kind: t(`short.${best}` as Key) }), fmtEurRate(m.capacity[best] * perUserHour(kind, "mid")));
        add(t("upg.price"), fmtEur(m.launchPrice));
        const no = canLaunch(state, kind);
        card.append(facts, button(`${t("ai.launch")} · ${fmtEur(m.launchPrice)}`, "ucard-btn ai-btn", () => { const id = actions.launch(kind); if (id !== null) go(id); }, !!no));
      }
      grid.append(card);
    }
    body.append(grid);
  }

  function product(state: GameState, p: AiProduct): void {
    const stats = el("div", "ai-stats");
    const users = stat(t("ai.users"));
    const earn = stat(t("ai.earn"));
    const load = stat(t("ai.load"));
    const model = stat(t("ai.model"));
    stats.append(users.box, earn.box, load.box, model.box);
    live.push(() => {
      const s = getState();
      users.value.textContent = people(p.users);
      users.sub.textContent = t("ai.market", { n: people(aiDemand(s, p)) });
      earn.value.textContent = fmtEurRate(productPerHour(s, p));
      earn.value.className = "ai-stat-v ai";
      earn.sub.textContent = t("ai.earned", { eur: fmtEur(p.earned) });
      const l = aiLoad(s, p);
      load.value.textContent = Number.isFinite(l) ? fmtPct(l * 100) : "—";
      load.value.className = `ai-stat-v ${l > 1 ? "alert" : l > 0.85 ? "heat" : "cold"}`;
      load.sub.textContent = aiCapacity(s, p) === 0 ? t("ai.noRack") : l > 1 ? t("ai.overloaded") : t("ai.capacity", { n: people(aiCapacity(s, p)) });
      model.value.textContent = `v${p.level}`;
      model.sub.textContent = p.training ? t("ai.trainingLeft", { h: Math.ceil((p.training.until - s.minute) / 60) }) : p.level >= AI.levels.length ? t("ai.maxModel") : t("ai.ready");
    });
    body.append(stats);
    const cols = el("div", "ai-cols3");
    // chart
    const chartBox = el("div", "ai-panel ai-chart");
    const legend = el("div", "ai-legend");
    legend.append(el("span", "ai", `— ${t("ai.users")}`), el("span", "dim", `- - ${t("ai.capacityLegend")}`));
    const canvas = el("canvas", "ai-canvas");
    chart = { canvas, p };
    chartBox.append(legend, canvas);
    if (aiCapacity(state, p) === 0) chartBox.append(button(`${t("ai.giveRacks")} →`, "ucard-btn ai-btn", () => go("racks")));
    // price
    const price = el("div", "ai-panel");
    price.append(el("h3", "hi", t("ai.priceTitle")), el("p", "dim ai-why", t("ai.priceWhy")));
    const prices = el("div", "ai-prices");
    for (const pr of AI_PRICES) {
      const b = el("button", `ai-price${p.price === pr ? " on" : ""}`);
      b.type = "button";
      const est = el("span", "dim");
      live.push(() => { est.textContent = t("ai.priceEst", { n: people(aiDemand(getState(), p, pr)) }); });
      b.append(el("span", "hi", `${fmtEur(AI_MARKETS[p.kind].month[pr])} ${t("team.perMonth")}`), el("span", "dim", t(`ai.price.${pr}`)), est);
      b.addEventListener("click", () => actions.price(p.id, pr));
      prices.append(b);
    }
    price.append(prices);
    // model
    const train = el("div", "ai-panel");
    train.append(el("h3", "hi", t("ai.trainTitle")), el("p", "dim ai-why", t("ai.trainWhy")));
    const steps = el("div", "ai-levels");
    for (let lv = 1; lv <= AI.levels.length; lv++) steps.append(el("span", lv <= p.level ? "on" : p.training?.level === lv ? "going" : "", `v${lv}`));
    train.append(steps);
    const next = AI.levels[p.level];
    if (p.training) {
      const bar = el("div", "meter-bar");
      const fill = el("div", "ai-fill");
      bar.append(fill);
      const total = AI.levels[p.training.level - 1]!.hours * 60;
      live.push(() => { fill.style.width = `${Math.round((1 - (p.training ? (p.training.until - getState().minute) / total : 0)) * 100)}%`; });
      train.append(bar, el("p", "dim ai-why", t("ai.trainingNow", { pct: fmtPct(AI.trainingTakes * 100) })));
    } else if (next) {
      train.append(
        el("p", "ai-why", t("ai.trainNext", { v: p.level + 1, h: next.hours, pct: fmtPct(AI.levelPull * 100) })),
        button(`${t("ai.train")} v${p.level + 1} · ${fmtEur(next.price)}`, "ucard-btn ai-btn", () => actions.train(p.id), state.cash < next.price),
      );
    } else train.append(el("p", "cold", t("ai.maxModel")));
    cols.append(chartBox, price, train);
    body.append(cols);
  }

  // Which racks serve what: each AI's need at the top, then pick racks (one by
  // one or by kind) and send them all at once, or let the game share them out.
  function racks(state: GameState): void {
    const all = state.site.rooms.flatMap((r) => r.racks);
    const list = all.filter((r) => r.ai !== undefined || free(r).length > 0).sort((a, b) => a.no - b.no);
    for (const id of [...selected]) if (!list.some((r) => r.id === id)) selected.delete(id);
    // needs
    const needs = el("div", "ai-needs");
    for (const p of state.ai.products) {
      const card = el("div", "ai-need");
      const head = el("div", "ai-need-head");
      const nums = el("span", "dim");
      head.append(icon(AI_ICON[p.kind], "ai-need-ico"), el("span", "ai", p.name));
      card.title = t(`ai.kind.${p.kind}` as Key);
      const bar = el("div", "meter-bar");
      const fill = el("div", "ai-fill");
      bar.append(fill);
      live.push(() => {
        const s = getState();
        const cap = aiCapacity(s, p);
        const want = aiDemand(s, p);
        nums.textContent = t("ai.needNums", { cap: people(cap), want: people(want) });
        fill.style.width = `${Math.min(100, want > 0 ? (cap / want) * 100 : 100)}%`;
        fill.className = cap >= want ? "ai-fill" : "ai-fill short";
      });
      card.append(head, bar, nums);
      needs.append(card);
    }
    const auto = button(t("ai.auto"), "ucard-btn ai-btn ai-auto", () => { selected.clear(); actions.auto(); }, state.ai.products.length === 0, t("ai.autoWhy"));
    const top = el("div", "ai-racks-top");
    top.append(needs, auto);
    body.append(top);
    if (list.length === 0) { body.append(el("p", "dim", t("ai.noFree"))); return; }
    // selection
    const bar = el("div", "ai-select");
    const pick = (label: string, ids: number[]) => button(label, "act", () => { selected.clear(); ids.forEach((id) => selected.add(id)); key = ""; update(); });
    const has = (k: ServerKind) => list.filter((r) => free(r).some((s) => s.kind === k)).map((r) => r.id);
    bar.append(el("span", "dim", t("ai.select")),
      pick(t("ai.selAll"), list.map((r) => r.id)),
      ...KINDS.filter((k) => has(k).length).map((k) => pick(t(`short.${k}` as Key), has(k))),
      pick(t("ai.selNone"), []));
    const send = el("div", "ai-send");
    const ids = [...selected];
    const plugged = ids.filter((id) => linkOf(all.find((r) => r.id === id)!) !== null);
    send.append(el("span", ids.length ? "hi" : "dim", t("ai.selected", { n: ids.length })));
    for (const p of state.ai.products) send.append(button(`→ ${p.name}`, "act ai-give", () => { selected.clear(); actions.assign(plugged, p.id); }, plugged.length === 0));
    send.append(
      button(`→ ${t("ai.mining")}`, "act gold-give", () => { selected.clear(); actions.assign(plugged, "mine"); }, plugged.length === 0),
      button(t("ai.free"), "act", () => { selected.clear(); actions.assign(ids, null); }, ids.length === 0));
    if (state.ai.products.length === 0) send.append(el("span", "dim", t("ai.launchFirst")));
    bar.append(send);
    body.append(bar);
    // racks
    const grid = el("div", "ai-racks");
    for (const rack of list) {
      const owner = productOf(state, rack);
      const on = selected.has(rack.id);
      const tile = el("button", `ai-rack${owner ? " ai" : rack.compute ? " mine" : ""}${on ? " sel" : ""}`);
      tile.type = "button";
      const head = el("div", "ai-rack-top");
      head.append(el("span", "ai-check", on ? "✓" : ""), el("span", "hi", t("log.rack", { n: rack.no })),
        owner ? el("span", "chip ai", owner.name) : rack.compute ? el("span", "chip gold", t("ai.mining")) : el("span", "chip dim", t("ai.idle")));
      const kinds = el("div", "rack-kinds");
      for (const k of KINDS) {
        const n = free(rack).filter((s) => s.kind === k).length;
        if (n) kinds.append(el("span", `chip ${k}`, `${n} ${t(`short.${k}` as Key)}`));
      }
      if (linkOf(rack) === null) kinds.append(el("span", "alert", t("rack.unplugged")));
      tile.append(head, kinds);
      tile.addEventListener("click", () => { if (selected.has(rack.id)) selected.delete(rack.id); else selected.add(rack.id); key = ""; update(); });
      grid.append(tile);
    }
    body.append(grid);
  }

  function update(): void {
    const state = getState();
    if (typeof tab === "number" && !state.ai.products.some((p) => p.id === tab)) tab = "overview";
    const next = JSON.stringify([
      tab, soldServers(state) >= AI.unlock, AI_KINDS.map((k) => canLaunch(state, k)),
      state.ai.products.map((p) => [p.id, p.price, p.level, p.training?.level ?? 0, aiCapacity(state, p) === 0, state.cash >= (AI.levels[p.level]?.price ?? Infinity)]),
      tab === "racks" ? [...selected].join() : 0,
      tab === "racks" ? state.site.rooms.flatMap((r) => r.racks).map((r) => [r.id, r.ai ?? 0, !!r.compute, free(r).map((s) => s.kind).join(), linkOf(r) !== null]) : 0,
    ]);
    total.textContent = `+${fmtEurRate(state.ai.products.reduce((s, p) => s + productPerHour(state, p), 0))}`;
    if (next !== key) {
      key = next;
      live = [];
      chart = null;
      tabs.replaceChildren();
      const tb = (id: Tab, label: string, cls = "") => {
        const b = el("button", `rack-tab ${cls}${tab === id ? " on" : ""}`, label);
        b.type = "button";
        b.addEventListener("click", () => go(id));
        tabs.append(b);
      };
      tb("overview", t("ai.tabOverview"));
      for (const p of state.ai.products) tb(p.id, p.name, "ai");
      tb("racks", t("ai.tabRacks"));
      body.replaceChildren();
      const p = typeof tab === "number" ? state.ai.products.find((x) => x.id === tab) : undefined;
      if (p) product(state, p);
      else if (tab === "racks") racks(state);
      else overview(state);
    }
    for (const f of live) f();
    if (chart) drawChart(chart.canvas, state, chart.p);
  }

  function close(): void {
    window.removeEventListener("keydown", onKey, true);
    back.remove();
    onClose();
  }

  update();
  return { update, close };
}
