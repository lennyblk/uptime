import { COIN_IDS, COINS, type CoinId } from "../data/compute";
import { CONTRACTS } from "../data/contracts";
import type { ServerKind } from "../data/equipment";
import { fmtCoin, fmtEur, fmtEurRate, fmtPct, t, type Key } from "../i18n";
import { bestCoin, coinOf, computeEstimate, computePerHour, rackComputePerHour } from "../sim/compute";
import { changeOver, groupCandles } from "../sim/market";
import { linkOf } from "../sim/network";
import type { GameState, Rack } from "../sim/state";
import { candleAt, drawCandles, drawSpark } from "./candles";
import { el } from "./dom";

const KINDS: ServerKind[] = ["web", "storage", "gpu"];
const FRAMES = [
  { hours: 1, show: 96 },
  { hours: 4, show: 84 },
  { hours: 24, show: 14 },
] as const;

export interface MarketActions {
  mine(rackId: number, coin: CoinId | null): void; // null stops mining
}

const pct = (v: number) => `${v >= 0 ? "+" : ""}${fmtPct(v * 100)}`;
const free = (r: Rack) => r.servers.filter((s) => s.contractId === null);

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

// The market window, over the game: the three coins, a candle chart of the
// chosen one, what a server earns with it, and every rack that can mine.
export function openMarket(getState: () => GameState, actions: MarketActions, onClose: () => void, first: CoinId = "vlt"): { update(): void; close(): void } {
  let coin: CoinId = first;
  let frame = 0;
  let hover: number | null = null;
  let hoverY: number | null = null;

  const back = el("div", "modal-back");
  const box = el("div", "modal market");
  back.append(box);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });

  const head = el("div", "modal-head");
  const shut = el("button", "modal-close", "×");
  shut.type = "button";
  shut.title = t("market.close");
  shut.addEventListener("click", () => close());
  head.append(el("h2", "hi", t("market.title")), el("span", "dim", t("market.sub")), shut);

  // coin tabs
  const tabs = el("div", "coins");
  const tabRefs = COIN_IDS.map((id) => {
    const b = el("button", "coin");
    b.type = "button";
    const name = el("span", "hi", `${COINS[id].name} `);
    name.append(el("span", "dim", COINS[id].ticker));
    const price = el("span", "hi price");
    const change = el("span", "change");
    const spark = el("canvas", "spark");
    b.append(name, price, change, spark);
    b.addEventListener("click", () => { coin = id; hover = null; draw(); });
    tabs.append(b);
    return { id, b, price, change, spark };
  });

  // chart
  const chartBox = el("div", "chartbox");
  const chartHead = el("div", "chart-head");
  const title = el("span", "hi big");
  const now = el("span", "big");
  const frames = el("div", "frames");
  const frameButtons = FRAMES.map((f, i) => {
    const b = el("button", "", t(`market.frame${f.hours}` as Key));
    b.type = "button";
    b.addEventListener("click", () => { frame = i; hover = null; draw(); });
    frames.append(b);
    return b;
  });
  const readout = el("div", "readout dim");
  chartHead.append(title, now, frames);
  const canvas = el("canvas", "candles");
  const about = el("p", "dim about");
  chartBox.append(chartHead, readout, canvas, about);
  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    hover = candleAt(r.width, shownCandles().length, e.clientX - r.left);
    hoverY = e.clientY - r.top;
    draw();
  });
  canvas.addEventListener("pointerleave", () => { hover = null; hoverY = null; draw(); });

  // what a server earns
  const earn = el("section", "earn");
  const earnTable = el("table");
  earn.append(el("h3", "dim", t("market.perServer")), earnTable, el("p", "dim", t("market.perServerHelp")));

  // racks
  const racks = el("section", "mines");
  const racksTitle = el("h3", "dim", t("market.racks"));
  const racksList = el("div", "rack-list");
  racks.append(racksTitle, racksList);
  let racksKey = "";
  let rackRefs: { rack: Rack; earn: HTMLElement; coins: Map<CoinId, HTMLButtonElement>; line: HTMLElement }[] = [];

  const lower = el("div", "market-lower");
  lower.append(earn, racks);
  const foot = el("div", "modal-foot");
  box.append(head, tabs, chartBox, lower, foot);
  document.body.append(back);

  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") { e.stopPropagation(); close(); } };
  window.addEventListener("keydown", onKey, true);

  function shownCandles() {
    const s = getState().market.coins[coin];
    const f = FRAMES[frame]!;
    return groupCandles(s.candles, f.hours).slice(-f.show);
  }

  function timeLabel(hour: number, withTime: boolean): string {
    const day = Math.floor(hour / 24) + 1;
    const hh = ((hour % 24) + 24) % 24;
    return withTime ? `${t("market.day")}${day} ${String(hh).padStart(2, "0")}:00` : `${t("market.day")}${day}`;
  }

  function draw(): void {
    const state = getState();
    const c = COINS[coin];
    const s = state.market.coins[coin];
    const f = FRAMES[frame]!;
    const candles = shownCandles();
    const lastHour = Math.floor(state.minute / 60);
    const lastStart = lastHour - (lastHour % f.hours);
    for (const r of tabRefs) {
      const cs = state.market.coins[r.id];
      const ch = changeOver(cs, 24);
      r.b.classList.toggle("on", r.id === coin);
      r.price.textContent = fmtCoin(cs.price * COINS[r.id].base);
      r.change.textContent = `${ch >= 0 ? "▲" : "▼"} ${pct(ch)}`;
      r.change.className = `change ${ch >= 0 ? "cold" : "alert"}`;
      drawSpark(sharp(r.spark), r.spark.clientWidth, r.spark.clientHeight, cs.candles.slice(-48).map((x) => x.c), ch >= 0);
    }
    frameButtons.forEach((b, i) => b.classList.toggle("on", i === frame));
    title.textContent = `${c.ticker}/EUR`;
    const ch = changeOver(s, 24);
    now.textContent = `${fmtCoin(s.price * c.base)}  ${pct(ch)} ${t("market.day24")}`;
    now.className = `big ${ch >= 0 ? "cold" : "alert"}`;
    const shown = hover !== null ? candles[hover] : candles[candles.length - 1];
    if (shown) {
      const i = hover ?? candles.length - 1;
      const hour = lastStart - (candles.length - 1 - i) * f.hours;
      readout.textContent = `${timeLabel(hour, f.hours < 24)} · ${t("market.o")} ${fmtCoin(shown.o * c.base)}  ${t("market.h")} ${fmtCoin(shown.h * c.base)}  ${t("market.l")} ${fmtCoin(shown.l * c.base)}  ${t("market.c")} ${fmtCoin(shown.c * c.base)}`;
    }
    about.textContent = `${t(`coin.${coin}` as Key)} ${t("market.range", { lo: fmtCoin(c.min * c.base), hi: fmtCoin(c.max * c.base) })}`;
    drawCandles(sharp(canvas), canvas.clientWidth, canvas.clientHeight, {
      candles, base: c.base, hoursEach: f.hours, lastHour: lastStart, hover, hoverY, fmt: fmtCoin, timeLabel,
    });

    // per server, at today's price, against a client
    const head = el("tr");
    head.append(el("th", "", ""), el("th", "", t("market.mining", { coin: c.ticker })), el("th", "", t("market.client")), el("th", "", ""));
    const rows = KINDS.map((k) => {
      const mine = c.yieldPerHour[k] * s.price;
      const client = CONTRACTS.perServerHour[k];
      const tr = el("tr");
      tr.append(el("td", k, t(`short.${k}` as Key)), el("td", "hi", fmtEurRate(mine)), el("td", "dim", fmtEurRate(client)), el("td", "dim", fmtPct((mine / client) * 100)));
      return tr;
    });
    earnTable.replaceChildren(head, ...rows);

    drawRacks(state);
    foot.replaceChildren(
      el("span", "dim", `${t("market.nowMining")} `), el("span", computePerHour(state) > 0 ? "cold" : "dim", fmtEurRate(computePerHour(state))),
      el("span", "dim", ` · ${t("market.earned")} `), el("span", "hi", fmtEur(state.stats.computeEarned)),
    );
  }

  // racks that mine, then racks with free servers that could
  function drawRacks(state: GameState): void {
    const list = state.site.rooms.flatMap((r) => r.racks).filter((r) => r.compute || free(r).length > 0)
      .sort((a, b) => Number(!!b.compute) - Number(!!a.compute) || a.no - b.no);
    const key = JSON.stringify(list.map((r) => [r.id, !!r.compute, coinOf(r), free(r).length, linkOf(r) !== null]));
    if (key !== racksKey) {
      racksKey = key;
      rackRefs = list.map((rack) => {
        const line = el("div", `rack-line${rack.compute ? " on" : ""}`);
        const kinds = KINDS.map((k) => [k, free(rack).filter((s) => s.kind === k).length] as const).filter(([, n]) => n > 0);
        const name = el("div", "rack-name");
        name.append(el("span", "hi", t("log.rack", { n: rack.no })), el("span", "dim", ` ${kinds.map(([k, n]) => `${n} ${t(`short.${k}` as Key)}`).join(", ")} ${t("market.free")}`));
        if (linkOf(rack) === null) name.append(el("span", "alert", ` · ${t("market.unplugged")}`));
        const coins = new Map<CoinId, HTMLButtonElement>();
        const pick = el("div", "pick");
        for (const id of COIN_IDS) {
          const b = el("button", "", COINS[id].ticker);
          b.type = "button";
          b.addEventListener("click", () => { actions.mine(rack.id, id); draw(); });
          pick.append(b);
          coins.set(id, b);
        }
        const earn = el("span", "rack-earn");
        // stop a mining rack, or start one on its best coin
        const stop = el("button", rack.compute ? "stop" : "stop start", rack.compute ? t("action.computeOff") : t("action.computeOn"));
        stop.type = "button";
        stop.disabled = !rack.compute && linkOf(rack) === null;
        stop.addEventListener("click", () => { actions.mine(rack.id, rack.compute ? null : bestCoin(getState(), rack)); draw(); });
        line.append(name, pick, earn, stop);
        return { rack, earn, coins, line };
      });
      racksList.replaceChildren(...(rackRefs.length ? rackRefs.map((r) => r.line) : [el("p", "dim", t("market.noRack"))]));
    }
    for (const r of rackRefs) {
      for (const [id, b] of r.coins) {
        const est = computeEstimate(state, r.rack, id);
        b.classList.toggle("on", !!r.rack.compute && coinOf(r.rack) === id);
        b.title = `${COINS[id].name} · ~${fmtEurRate(est)}`;
      }
      // what it mines, or would mine on its best coin
      const v = r.rack.compute ? rackComputePerHour(state, r.rack) : computeEstimate(state, r.rack, bestCoin(state, r.rack));
      r.earn.textContent = r.rack.compute ? fmtEurRate(v) : `~${fmtEurRate(v)}`;
      r.earn.className = `rack-earn ${r.rack.compute && v > 0 ? "cold" : "dim"}`;
    }
  }

  function close(): void {
    window.removeEventListener("keydown", onKey, true);
    back.remove();
    onClose();
  }

  draw();
  return { update: draw, close };
}
