import { FONT, PALETTE as P } from "../render/palette";
import type { Candle } from "../sim/state";

export interface CandleView {
  candles: Candle[]; // as an index around 1
  base: number; // € at index 1
  hoursEach: number; // hours per candle
  lastHour: number; // game hour (minute / 60, floored) the last candle opened at
  hover: number | null; // index of the candle under the pointer
  hoverY: number | null; // pointer height, for the price line
  fmt(v: number): string; // a price in €
  timeLabel(hour: number, withTime: boolean): string;
}

const AXIS = 64; // price axis on the right
const TIME = 20; // time axis below
const TOP = 8;

// Geometry shared by drawing and hit testing.
export function candleLayout(w: number, n: number): { plotW: number; slot: number } {
  const plotW = Math.max(10, w - AXIS);
  return { plotW, slot: plotW / Math.max(1, n) };
}

export function candleAt(w: number, n: number, x: number): number | null {
  const { plotW, slot } = candleLayout(w, n);
  if (x < 0 || x > plotW || n === 0) return null;
  return Math.min(n - 1, Math.max(0, Math.floor(x / slot)));
}

// Candles as on a trading chart: a rising one hollow, a falling one filled, so
// direction never rests on colour alone; last price marked on the axis.
export function drawCandles(ctx: CanvasRenderingContext2D, w: number, h: number, v: CandleView): void {
  ctx.clearRect(0, 0, w, h);
  const n = v.candles.length;
  if (n === 0) return;
  const { plotW, slot } = candleLayout(w, n);
  const plotH = h - TIME - TOP;
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of v.candles) {
    lo = Math.min(lo, c.l);
    hi = Math.max(hi, c.h);
  }
  const pad = (hi - lo) * 0.08 || 0.01;
  lo -= pad;
  hi += pad;
  const y = (p: number) => TOP + ((hi - p) / (hi - lo)) * plotH;
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = "middle";

  // recessive grid and price labels
  ctx.strokeStyle = P.line;
  ctx.lineWidth = 1;
  ctx.fillStyle = P.dim;
  ctx.textAlign = "left";
  for (let i = 0; i <= 4; i++) {
    const p = lo + ((hi - lo) * i) / 4;
    const yy = Math.round(y(p)) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.lineTo(plotW, yy);
    ctx.stroke();
    // the last price has its own tag: leave it room
    if (Math.abs(yy - y(v.candles[n - 1]!.c)) > 14) ctx.fillText(v.fmt(p * v.base), plotW + 8, yy);
  }

  // time labels: at each day start, few enough not to collide
  ctx.textAlign = "center";
  const every = Math.max(1, Math.ceil(70 / slot));
  for (let i = 0; i < n; i++) {
    const hour = v.lastHour - (n - 1 - i) * v.hoursEach;
    const dayStart = v.hoursEach >= 24 || ((hour % 24) + 24) % 24 < v.hoursEach;
    if (!dayStart && v.hoursEach < 24) continue;
    if (v.hoursEach >= 24 && i % every !== 0) continue;
    const x = (i + 0.5) * slot;
    ctx.strokeStyle = P.line;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, TOP);
    ctx.lineTo(Math.round(x) + 0.5, TOP + plotH);
    ctx.stroke();
    ctx.fillStyle = P.dim;
    ctx.fillText(v.timeLabel(hour, false), x, h - TIME / 2);
  }

  // the candles
  const body = Math.max(1, Math.min(14, slot * 0.66));
  for (let i = 0; i < n; i++) {
    const c = v.candles[i]!;
    const up = c.c >= c.o;
    const x = (i + 0.5) * slot;
    const colour = up ? P.cold : P.alert;
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, y(c.h));
    ctx.lineTo(Math.round(x) + 0.5, y(c.l));
    ctx.stroke();
    const top = y(Math.max(c.o, c.c));
    const bh = Math.max(1, y(Math.min(c.o, c.c)) - top);
    if (up && body > 3) {
      ctx.fillStyle = P.panel;
      ctx.fillRect(x - body / 2, top, body, bh);
      ctx.strokeRect(Math.round(x - body / 2) + 0.5, Math.round(top) + 0.5, Math.round(body) - 1, Math.max(1, Math.round(bh) - 1));
    } else ctx.fillRect(x - body / 2, top, body, bh);
  }

  // last price: a dotted line and its tag on the axis
  const last = v.candles[n - 1]!;
  const ly = y(last.c);
  const tagColour = last.c >= last.o ? P.cold : P.alert;
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = tagColour;
  ctx.beginPath();
  ctx.moveTo(0, Math.round(ly) + 0.5);
  ctx.lineTo(plotW, Math.round(ly) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);
  tag(ctx, plotW, ly, v.fmt(last.c * v.base), tagColour);

  // crosshair
  if (v.hover !== null) {
    const x = (v.hover + 0.5) * slot;
    ctx.strokeStyle = P.dim;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, TOP);
    ctx.lineTo(Math.round(x) + 0.5, TOP + plotH);
    if (v.hoverY !== null && v.hoverY >= TOP && v.hoverY <= TOP + plotH) {
      ctx.moveTo(0, Math.round(v.hoverY) + 0.5);
      ctx.lineTo(plotW, Math.round(v.hoverY) + 0.5);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (v.hoverY !== null && v.hoverY >= TOP && v.hoverY <= TOP + plotH) {
      const p = hi - ((v.hoverY - TOP) / plotH) * (hi - lo);
      tag(ctx, plotW, v.hoverY, v.fmt(p * v.base), P.line2);
    }
  }
}

function tag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string): void {
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = bg;
  ctx.fillRect(x + 2, y - 9, w, 18);
  ctx.fillStyle = bg === P.line2 ? P.hi : P.bg;
  ctx.textAlign = "left";
  ctx.fillText(text, x + 7, y);
}

// A small trend line of closes, for the coin list.
export function drawSpark(ctx: CanvasRenderingContext2D, w: number, h: number, closes: number[], up: boolean): void {
  ctx.clearRect(0, 0, w, h);
  if (closes.length < 2) return;
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const span = hi - lo || 1;
  ctx.strokeStyle = up ? P.cold : P.alert;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  ctx.beginPath();
  closes.forEach((c, i) => {
    const x = (i / (closes.length - 1)) * (w - 2) + 1;
    const yy = h - 2 - ((c - lo) / span) * (h - 4);
    if (i === 0) ctx.moveTo(x, yy);
    else ctx.lineTo(x, yy);
  });
  ctx.stroke();
}
