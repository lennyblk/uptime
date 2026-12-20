import type { Rect } from "../sim/geometry";

export type Pt = [number, number];

const centre = (r: Rect): Pt => [r.x + r.w / 2, r.y + r.h / 2];

// Links every node to a growing tree started at root (index -1): each new node
// hangs on the nearest node already linked, so cables stay short and tidy.
export function cableTree(root: Rect, nodes: Rect[]): { from: number; to: number }[] {
  const pts = nodes.map(centre);
  const linked: { i: number; p: Pt }[] = [{ i: -1, p: centre(root) }];
  const left = new Set(nodes.map((_, i) => i));
  const edges: { from: number; to: number }[] = [];
  while (left.size > 0) {
    let best = { d: Infinity, from: -1, to: -1 };
    for (const i of left) {
      for (const l of linked) {
        const d = Math.abs(pts[i]![0] - l.p[0]) + Math.abs(pts[i]![1] - l.p[1]);
        if (d < best.d) best = { d, from: l.i, to: i };
      }
    }
    edges.push({ from: best.from, to: best.to });
    linked.push({ i: best.to, p: pts[best.to]! });
    left.delete(best.to);
  }
  return edges;
}

// Centre to centre, horizontal then vertical.
export function cablePath(a: Rect, b: Rect): Pt[] {
  const [ax, ay] = centre(a);
  const [bx, by] = centre(b);
  const out: Pt[] = [[ax, ay], [bx, ay]];
  if (by !== ay) out.push([bx, by]);
  return out;
}

export function pathLength(p: Pt[]): number {
  let len = 0;
  for (let i = 1; i < p.length; i++) len += Math.abs(p[i]![0] - p[i - 1]![0]) + Math.abs(p[i]![1] - p[i - 1]![1]);
  return len;
}

// The point d dots along an axis-aligned path, clamped to its ends.
export function pathPoint(p: Pt[], d: number): Pt {
  let left = Math.max(0, d);
  for (let i = 1; i < p.length; i++) {
    const [x0, y0] = p[i - 1]!;
    const [x1, y1] = p[i]!;
    const seg = Math.abs(x1 - x0) + Math.abs(y1 - y0);
    if (left <= seg) {
      const k = seg === 0 ? 0 : left / seg;
      return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
    }
    left -= seg;
  }
  return p[p.length - 1]!;
}

// Cables of one kind (network or power): the segments to draw, and for each
// node the route from the root, to send requests along.
export interface CableNet {
  segments: Pt[][];
  routes: Pt[][]; // by node index
}

export function buildNetwork(root: Rect, nodes: Rect[]): CableNet {
  const edges = cableTree(root, nodes);
  const rectOf = (i: number) => (i === -1 ? root : nodes[i]!);
  const segments = edges.map((e) => cablePath(rectOf(e.from), rectOf(e.to)));
  const parent = new Map(edges.map((e, k) => [e.to, { from: e.from, seg: segments[k]! }]));
  const routes = nodes.map((_, i) => {
    const chain: Pt[][] = [];
    for (let at = i; at !== -1; ) {
      const p = parent.get(at)!;
      chain.unshift(p.seg);
      at = p.from;
    }
    const out: Pt[] = [];
    for (const seg of chain) for (const pt of seg) {
      const last = out[out.length - 1];
      if (!last || last[0] !== pt[0] || last[1] !== pt[1]) out.push(pt);
    }
    return out;
  });
  return { segments, routes };
}

// Network cables are laid as rails. Each source (the box, then each switch) has
// its own trunk beside it and its own rail above a row of racks: cables going
// the same way lie exactly on each other and only part to drop into their rack,
// while two sources never share a line.
export function railPath(from: Rect, to: Rect, source: number): Pt[] {
  const [fx, fy] = centre(from);
  const [tx] = centre(to);
  const side = tx >= fx ? 1 : -1;
  const x0 = side > 0 ? from.x + from.w : from.x;
  const trunk = x0 + side * (1 + source);
  const rail = to.y - 1.2 - source * 0.9;
  return [[x0, fy], [trunk, fy], [trunk, rail], [tx, rail], [tx, to.y]];
}

// Every cable leaving the box, laid as a ribbon of parallel lines. Each has a
// track of its own: the height it runs at towards its end, spread apart when
// several head for the same height. A track level with the box leaves it
// straight, from a port at that very height; the others leave from ports
// stacked at the top or the bottom of the box and turn once, each in a lane of
// its own, so no two cross.
export interface BoxEnd {
  rect: Rect;
  kind: "switch" | "rack";
}
const TRACK = 0.7; // dots between two parallel cables
const LANE = 1; // dots between two turning lanes
export function boxPaths(box: Rect, ends: BoxEnd[]): Pt[][] {
  const [bx] = centre(box);
  const out: Pt[][] = [];
  const aim = (e: BoxEnd) => (e.kind === "switch" ? centre(e.rect)[1] : e.rect.y - 1.2);
  for (const side of [1, -1]) {
    const mine = ends.map((_, i) => i).filter((i) => (centre(ends[i]!.rect)[0] >= bx ? 1 : -1) === side);
    mine.sort((a, b) => aim(ends[a]!) - aim(ends[b]!) || centre(ends[a]!.rect)[0] * side - centre(ends[b]!.rect)[0] * side);
    // tracks: cables aiming at the same height spread around it, kept inside a switch they enter
    const track = new Map<number, number>();
    for (let k = 0; k < mine.length; ) {
      let j = k;
      while (j < mine.length && Math.abs(aim(ends[mine[j]!]!) - aim(ends[mine[k]!]!)) < 0.01) j++;
      const group = mine.slice(k, j);
      group.forEach((i, g) => {
        const e = ends[i]!;
        let y = aim(e) + (g - (group.length - 1) / 2) * TRACK;
        if (e.kind === "switch") y = Math.max(e.rect.y + 0.4, Math.min(e.rect.y + e.rect.h - 0.4, y));
        track.set(i, y);
      });
      k = j;
    }
    // ports: level with the track when the box allows it, otherwise stacked at the top or bottom
    const top = box.y + 0.6, bottom = box.y + box.h - 0.6;
    const above = mine.filter((i) => track.get(i)! < top);
    const below = mine.filter((i) => track.get(i)! > bottom);
    const port = new Map<number, number>();
    above.forEach((i, k) => port.set(i, top + k * TRACK));
    below.forEach((i, k) => port.set(i, bottom - (below.length - 1 - k) * TRACK));
    const level = mine.filter((i) => !port.has(i));
    let floor = above.length > 0 ? top + above.length * TRACK : -Infinity;
    for (const i of level) {
      const y = Math.max(track.get(i)!, floor);
      port.set(i, y);
      floor = y + TRACK;
    }
    const x0 = side > 0 ? box.x + box.w : box.x;
    const turning = (i: number) => Math.abs(port.get(i)! - track.get(i)!) > 0.01;
    const up = mine.filter((i) => turning(i) && track.get(i)! < port.get(i)!);
    const down = mine.filter((i) => turning(i) && track.get(i)! > port.get(i)!).reverse();
    for (const i of mine) {
      const e = ends[i]!;
      const y0 = port.get(i)!;
      const ty = track.get(i)!;
      const lane = up.includes(i) ? up.indexOf(i) : down.indexOf(i);
      const trunk = x0 + side * (1.2 + lane * LANE);
      const start: Pt[] = turning(i) ? [[x0, y0], [trunk, y0], [trunk, ty]] : [[x0, y0]];
      const ex = e.kind === "switch" ? (side > 0 ? e.rect.x : e.rect.x + e.rect.w) : centre(e.rect)[0];
      out[i] = e.kind === "switch" ? [...start, [ex, ty]] : [...start, [ex, ty], [ex, e.rect.y]];
    }
  }
  return out;
}

