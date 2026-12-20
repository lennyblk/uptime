import { productOf, rackAiCapacity, serving } from "../sim/ai";
import { kwOf, perfOf, refitCost, partPrice, partsOf, priceOf, replacePrice, serverKw, serverPerf, serverPrice } from "../sim/parts";
import { PART_KINDS, PART_NAMES, TIERS, type Parts } from "../data/parts";
import { COIN_IDS, COINS, type CoinId } from "../data/compute";
import { CONFIG } from "../data/config";
import { FAULTS } from "../data/faults";
import { NET } from "../data/network";
import { UPGRADES } from "../data/upgrades";
import { RACK, SERVERS, type ServerKind } from "../data/equipment";
import { fmtEur, fmtEurRate, fmtKw, fmtNum, fmtPct, fmtTemp, t, type Key } from "../i18n";
import { checkAddServer } from "../sim/actions";
import { coinOf, computeEstimate, computing, rackComputePerHour } from "../sim/compute";
import { isThrottled, isWarm, rackTemp } from "../sim/heat";
import { cableGbps, latencyMs, linkCapacity, linkOf } from "../sim/network";
import { rackU } from "../sim/power";
import { rackRect } from "../sim/geometry";
import type { GameState, Rack, Room, Server } from "../sim/state";
import { soldServers } from "../sim/upgrades";
import { linkActions } from "./actions";
import { el } from "./dom";

// a pause the player chose: moving, or parts going in
const planned = (s: Server) => s.fault?.kind === "move" || s.fault?.kind === "swap" || s.fault?.kind === "install";
const KINDS: ServerKind[] = ["web", "storage", "gpu"];
const U_PX = 40; // height of one U in the drawing

export type RackOp =
  | { kind: "reboot" | "replace" | "remove"; serverId: number }
  | { kind: "refit"; serverId: number; parts: Parts }
  | { kind: "moveTo"; serverId: number; to: number }
  | { kind: "reorder"; serverId: number; index: number }
  | { kind: "add"; server: ServerKind }
  | { kind: "plug"; target: number }
  | { kind: "mine"; coin: CoinId | null }
  | { kind: "ai"; product: number | null }
  | { kind: "watchdog" | "firewall" | "market" | "aiwin" };

// The rack window: the rack drawn on the left, servers dragged to reorder and
// clicked to pick; on the right what can be done, each with a line saying why.
// Colours carry meaning: a server's kind, a state (fine, warm, broken), a family
// of options.
export function openRackWindow(
  getState: () => GameState,
  getRoom: () => Room,
  rackId: number,
  first: number | null,
  op: (rackId: number, o: RackOp) => void,
  onClose: () => void,
): { update(): void; close(): void; rackId: number } {
  let picked: number | null = first;
  let draft: { id: number; parts: Parts } | null = null; // parts picked, not fitted yet
  let tab: "server" | "rack" = first !== null ? "server" : "rack";
  let dragging: number | null = null;
  let key = "";
  let live: (() => void)[] = [];

  const back = el("div", "modal-back");
  const box = el("div", "modal rackwin");
  back.append(box);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  const head = el("div", "modal-head");
  const title = el("h2", "hi");
  const chips = el("div", "chips");
  const shut = el("button", "modal-close", "×");
  shut.type = "button";
  shut.title = t("market.close");
  shut.addEventListener("click", () => close());
  head.append(title, chips, shut);
  const body = el("div", "rack-body");
  const left = el("div", "rack-left");
  const right = el("div", "rack-right");
  body.append(left, right);
  box.append(head, body);
  document.body.append(back);
  const onKey = (e: KeyboardEvent) => { if (e.code === "Escape") close(); };
  window.addEventListener("keydown", onKey);

  const rackOf = (): Rack | undefined => getRoom().racks.find((r) => r.id === rackId);
  const run = (o: RackOp) => { op(rackId, o); update(); };

  function update(): void {
    const rack = rackOf();
    if (!rack) return close();
    const state = getState();
    if (picked !== null && !rack.servers.some((s) => s.id === picked)) picked = null;
    // rebuilt when what is shown changes shape; live figures are refreshed in place
    const next = JSON.stringify([
      picked, tab, rack.servers.map((s) => [s.id, s.contractId, s.fault?.kind ?? "", s.fault?.until === null]),
      rack.compute, rack.coin, rack.ai, state.ai.products.map((p) => p.id), rack.watchdog, rack.firewall, rack.link, state.monitoring,
      getRoom().switches.length, KINDS.map((k) => checkAddServer(state, getRoom(), ...inside(rack), k)),
      state.cash >= NET.firewallPrice, state.cash >= UPGRADES.watchdog.price, soldServers(state) >= UPGRADES.watchdog.unlock,
      getRoom().racks.map((r) => [r.id, rackU(r)]),
    ]);
    if (next !== key && dragging === null) {
      key = next;
      live = [];
      build(state, rack);
    }
    for (const f of live) f();
  }

  function chip(text: () => string, cls: () => string): HTMLElement {
    const c = el("span", "chip");
    live.push(() => { c.textContent = text(); c.className = `chip ${cls()}`; });
    return c;
  }

  function build(state: GameState, rack: Rack): void {
    const room = getRoom();
    title.textContent = t("log.rack", { n: rack.no });
    chips.replaceChildren(
      chip(() => `${rackU(rack)}/${RACK.u}U`, () => "dim"),
      chip(() => fmtTemp(rackTemp(room, rack)), () => (isThrottled(room, rack) ? "alert" : isWarm(room, rack) ? "heat" : "cold")),
      chip(() => fmtKw(rackKwOf(rack)), () => "dim"),
      chip(() => (linkOf(rack) === null ? t("rack.unplugged") : `${fmtNum(cableGbps(state, rack))}/${linkCapacity(room, rack)} Gbit/s`), () => (linkOf(rack) === null || rack.slow ? "alert" : "dim")),
      ...(rack.ai ? [chip(() => `${t("card.modeAi")} · ${t("ai.capacity", { n: fmtNum(Math.round(rackAiCapacity(getState(), rack))) })}`, () => "ai")] : []),
      ...(rack.compute ? [chip(() => `${t("card.modeCompute")} ${COINS[coinOf(rack)].ticker} · ${fmtEurRate(rackComputePerHour(getState(), rack))}`, () => "gold")] : []),
    );
    left.replaceChildren(drawRack(state, room, rack));
    // two tabs, so neither side needs scrolling
    const tabs = el("div", "rack-tabs");
    const server = rack.servers.find((s) => s.id === picked);
    for (const [id, label, cls] of [
      ["server", server ? `${t("rack.tabServer")} · ${t(`short.${server.kind}` as Key)}` : t("rack.tabServer"), server ? server.kind : ""],
      ["rack", t("rack.tabRack"), ""],
    ] as const) {
      const b = el("button", `rack-tab ${cls}${tab === id ? " on" : ""}`, label);
      b.type = "button";
      b.addEventListener("click", () => { tab = id; key = ""; update(); });
      tabs.append(b);
    }
    const body = tab === "rack" ? rackOptions(state, room, rack)
      : server ? serverOptions(state, room, rack, server)
      : [el("p", "dim pick-hint", t("rack.pickServer"))];
    right.replaceChildren(tabs, ...body);
  }

  // the rack, top first; free space at the top
  function drawRack(state: GameState, room: Room, rack: Rack): HTMLElement {
    const wrap = el("div", "rack-draw");
    wrap.append(el("div", "dim hint", t("rack.dragHint")));
    const frame = el("div", "rack-frame");
    const freeU = RACK.u - rackU(rack);
    if (freeU > 0) {
      const empty = el("div", "slot empty", `${freeU}U ${t("card.free")}`);
      empty.style.height = `${freeU * U_PX - 4}px`;
      dropTarget(empty, rack, rack.servers.length - 1);
      frame.append(empty);
    }
    for (let i = rack.servers.length - 1; i >= 0; i--) {
      const s = rack.servers[i]!;
      frame.append(serverBlock(state, room, rack, s, i));
    }
    wrap.append(frame, el("div", "dim hint", t("rack.topFast")));
    return wrap;
  }

  function serverBlock(state: GameState, room: Room, rack: Rack, s: Server, index: number): HTMLElement {
    const c = state.contracts.find((x) => x.id === s.contractId);
    const b = el("div", `slot server ${s.kind}${SERVERS[s.kind].u === 1 ? " u1" : ""}${s.id === picked ? " picked" : ""}${s.fault && (s.fault.kind === "freeze" || s.fault.kind === "part") ? " broken" : ""}`);
    b.style.height = `${SERVERS[s.kind].u * U_PX - 4}px`;
    b.draggable = true;
    const top = el("div", "slot-top");
    top.append(el("span", "slot-name", t(`item.${s.kind}.name` as Key)));
    const ms = el("span", "slot-ms");
    live.push(() => {
      if (linkOf(rack) === null) return void (ms.textContent = "");
      const v = latencyMs(room, rack, s.id);
      ms.textContent = `${fmtNum(v)} ms`;
      ms.className = `slot-ms ${c?.maxMs !== undefined && v > c.maxMs ? "alert" : ""}`;
    });
    top.append(ms);
    const who = el("div", "slot-who");
    if (s.fault) who.append(el("span", `badge ${planned(s) ? "heat" : "alert"}`, t(`fault.${s.fault.kind}` as Key)));
    else if (c) who.append(el("span", "badge client", `${c.client} #${c.no}`));
    else if (computing(rack, s)) who.append(el("span", "badge gold", `${t("card.computing")} ${COINS[coinOf(rack)].ticker}`));
    else if (serving(rack, s)) who.append(el("span", "badge ai", t("card.modeAi")));
    else who.append(el("span", "badge free", t("card.free")));
    b.append(top, who);
    b.addEventListener("click", () => { picked = s.id; tab = "server"; key = ""; update(); });
    b.addEventListener("dragstart", (e) => {
      dragging = s.id;
      b.classList.add("dragging");
      e.dataTransfer?.setData("text/plain", String(s.id));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
    });
    b.addEventListener("dragend", () => { dragging = null; key = ""; update(); });
    dropTarget(b, rack, index);
    return b;
  }

  function dropTarget(target: HTMLElement, rack: Rack, index: number): void {
    target.addEventListener("dragover", (e) => {
      if (dragging === null) return;
      e.preventDefault();
      target.classList.add("over");
    });
    target.addEventListener("dragleave", () => target.classList.remove("over"));
    target.addEventListener("drop", (e) => {
      e.preventDefault();
      target.classList.remove("over");
      const id = dragging;
      dragging = null;
      if (id !== null && rack.servers.some((s) => s.id === id)) run({ kind: "reorder", serverId: id, index });
    });
  }

  // an option: a coloured family, a title, why it matters, its buttons
  function option(family: string, name: string, why: string, ...buttons: HTMLElement[]): HTMLElement {
    const o = el("div", `opt ${family}`);
    const text = el("div", "opt-text");
    text.append(el("div", "hi opt-name", name), el("div", "dim opt-why", why));
    const acts = el("div", "opt-acts");
    acts.append(...buttons);
    o.append(text, acts);
    return o;
  }

  function button(label: string, onClick: () => void, opts: { disabled?: boolean; title?: string; cls?: string } = {}): HTMLButtonElement {
    const b = el("button", `act ${opts.cls ?? ""}`, label);
    b.type = "button";
    b.disabled = !!opts.disabled;
    if (opts.title) b.title = opts.title;
    b.addEventListener("click", onClick);
    return b;
  }

  function rackOptions(state: GameState, room: Room, rack: Rack): HTMLElement[] {
    const out: HTMLElement[] = [];
    // servers
    out.push(option("servers", t("rack.addTitle"), t("rack.addWhy"), ...KINDS.map((k) => {
      const no = checkAddServer(state, room, ...inside(rack), k);
      return button(`${t(`short.${k}` as Key)} · ${SERVERS[k].u}U · ${fmtEur(priceOf(k, state.shop[k]))}`, () => run({ kind: "add", server: k }),
        { disabled: !!no, title: no ? t(`refuse.${no}` as Key) : undefined, cls: k });
    })));
    // mining
    if (rack.compute) {
      const earn = el("span", "gold big");
      live.push(() => { earn.textContent = fmtEurRate(rackComputePerHour(getState(), rack)); });
      out.push(option("mining", `${t("rack.miningOn")} ${COINS[coinOf(rack)].name}`, t("rack.miningOnWhy"), earn,
        ...COIN_IDS.filter((id) => id !== coinOf(rack)).map((id) => button(`→ ${COINS[id].ticker}`, () => run({ kind: "mine", coin: id }), { title: COINS[id].name })),
        button(t("action.computeOff"), () => run({ kind: "mine", coin: null })),
        button(`${t("action.market")} ↗`, () => run({ kind: "market" }))));
    } else {
      out.push(option("mining", t("rack.miningTitle"), t("rack.miningWhy"),
        ...COIN_IDS.map((id) => {
          const b = button("", () => run({ kind: "mine", coin: id }), { disabled: linkOf(rack) === null, cls: "gold-btn" });
          live.push(() => { b.textContent = `${COINS[id].ticker} · ~${fmtEurRate(computeEstimate(getState(), rack, id))}`; });
          return b;
        }),
        button(`${t("action.market")} ↗`, () => run({ kind: "market" }))));
    }
    // the AI platform
    const owner = productOf(state, rack);
    const others = state.ai.products.filter((p) => p.id !== rack.ai).map((p) =>
      button(`→ ${p.name}`, () => run({ kind: "ai", product: p.id }), { disabled: linkOf(rack) === null, cls: "ai-btn", title: t(`ai.kind.${p.kind}` as Key) }));
    if (owner) {
      const seats = el("span", "ai big");
      live.push(() => { seats.textContent = t("ai.capacity", { n: fmtNum(Math.round(rackAiCapacity(getState(), rack))) }); });
      out.push(option("ai", `${t("rack.aiOn")} ${owner.name}`, t("rack.aiWhy"), seats, ...others,
        button(t("ai.take"), () => run({ kind: "ai", product: null })),
        button(`${t("rack.aiOpen")} ↗`, () => run({ kind: "aiwin" }))));
    } else {
      out.push(option("ai", t("rack.aiTitle"), others.length ? t("rack.aiWhy") : t("rack.aiLocked"), ...others,
        button(`${t("rack.aiOpen")} ↗`, () => run({ kind: "aiwin" }))));
    }
    // network
    out.push(option("network", t("rack.cableTitle"), t("rack.cableWhy"),
      ...linkActions(state, room, rack).map((a) => button(a.label, () => run({ kind: "plug", target: Number(a.id.slice(5)) }), { disabled: a.disabled })),
      ...(linkOf(rack) !== null ? [button(t("rack.unplug"), () => run({ kind: "plug", target: -1 }))] : [])));
    // protection
    const u = UPGRADES.watchdog;
    const sold = soldServers(state);
    const why = !state.monitoring ? t("upg.needsMonitoring") : sold < u.unlock ? t("upg.locked", { n: u.unlock, have: sold }) : null;
    out.push(option("protect", t("upg.watchdog"), t("rack.watchdogWhy"),
      rack.watchdog ? el("span", "cold", t("rack.installed")) : button(why ?? `${t("rack.install")} · ${fmtEur(u.price)}`, () => run({ kind: "watchdog" }), { disabled: !!why || state.cash < u.price })));
    out.push(option("protect", t("action.firewall"), t("rack.firewallWhy"),
      rack.firewall ? el("span", "cold", t("rack.installed")) : button(`${t("rack.install")} · ${fmtEur(NET.firewallPrice)}`, () => run({ kind: "firewall" }), { disabled: state.cash < NET.firewallPrice })));
    return out;
  }

  function serverOptions(state: GameState, room: Room, rack: Rack, s: Server): HTMLElement[] {
    const c = state.contracts.find((x) => x.id === s.contractId);
    const busy = !!s.fault && s.fault.until !== null;
    const headLine = el("div", `server-head ${s.kind}`);
    headLine.append(el("span", "hi", t(`item.${s.kind}.name` as Key)),
      el("span", "dim", ` · ${SERVERS[s.kind].u}U · ${fmtKw(serverKw(s))} · `),
      el("span", c ? "cold" : computing(rack, s) ? "gold" : serving(rack, s) ? "ai" : "dim", c ? `${c.client} #${c.no}` : computing(rack, s) ? t("card.computing") : serving(rack, s) ? t("card.modeAi") : t("card.free")));
    const out: HTMLElement[] = [headLine];
    if (s.fault?.part) out.push(el("p", "alert", t("rack.partBroken", { part: t(`part.${s.fault.part}` as Key) })));
    if (s.fault) out.push(el("p", planned(s) ? "heat" : "alert", `${t(`fault.${s.fault.kind}` as Key)}${s.fault.until !== null ? ` · ${t("rack.until")} ${Math.max(0, Math.ceil(s.fault.until - state.minute))} min` : ""}`));
    if (s.fault?.kind !== "part") out.push(option("repair", t("action.reboot"), t(s.fault?.kind === "freeze" ? "rack.rebootWhy" : "rack.rebootOkWhy", { min: FAULTS.rebootMinutes }),
      button(t("action.reboot"), () => run({ kind: "reboot", serverId: s.id }), { disabled: busy })));
    if (s.fault?.kind === "part" && !busy) {
      const stocked = state.spares > 0;
      out.push(option("repair", t("action.replace"), t(stocked ? "rack.replaceStockWhy" : "rack.replaceWhy", { min: stocked ? UPGRADES.spareReplaceMinutes : FAULTS.replaceMinutes }),
        button(stocked ? t("rack.useSpare") : `${t("action.replace")} · ${fmtEur(replacePrice(s))}`, () => run({ kind: "replace", serverId: s.id }),
          { disabled: !stocked && state.cash < replacePrice(s) })));
    }
    // its parts: pick the new ones, then fit them all at once
    const parts = partsOf(s);
    if (!draft || draft.id !== s.id) draft = { id: s.id, parts: { ...parts } };
    const want = draft.parts;
    const setDraft = (p: Parts) => { draft = { id: s.id, parts: { ...p } }; key = ""; update(); };
    const rows = el("div", "rack-parts");
    for (const part of PART_KINDS) {
      const row = el("div", "rack-part");
      row.append(el("span", "dim", t(`part.${part}` as Key)));
      for (const tier of TIERS) {
        const price = Math.round(partPrice(s.kind, part, tier));
        const label = `${parts[part] === tier ? "✓ " : ""}${PART_NAMES[part][tier]}${price && parts[part] !== tier ? ` · ${fmtEur(price)}` : ""}`;
        const cls = want[part] === tier ? (parts[part] === tier ? "on" : "want") : "";
        row.append(button(label, () => setDraft({ ...want, [part]: tier }), { disabled: !!s.fault, cls }));
      }
      rows.append(row);
    }
    const cost = refitCost(s, want);
    const acts = el("div", "rack-refit");
    const shop = state.shop[s.kind];
    acts.append(
      button(cost.changed ? t("rack.refit", { eur: fmtEur(cost.price), min: cost.minutes }) : t("rack.refitNone"),
        () => { run({ kind: "refit", serverId: s.id, parts: want }); draft = null; },
        { disabled: cost.changed === 0 || !!s.fault || state.cash < cost.price, cls: "primary" }),
      button(t("rack.refitShop"), () => setDraft(shop), { disabled: !!s.fault || PART_KINDS.every((k) => want[k] === shop[k]), title: t("rack.refitShopWhy") }),
      ...(cost.changed ? [button(t("rack.refitCancel"), () => setDraft(parts))] : []),
    );
    if (cost.changed) acts.append(el("span", "dim", `${fmtPct(serverPerf(s) * 100)} → ${fmtPct(perfOf(s.kind, want) * 100)} · ${fmtKw(serverKw(s))} → ${fmtKw(kwOf(s.kind, want))}`));
    rows.append(acts);
    out.push(option("servers", `${t("rack.partsTitle")} · ${fmtPct(serverPerf(s) * 100)}`, t("rack.partsWhy"), rows));
    const others = room.racks.filter((r) => r.id !== rack.id && rackU(r) + SERVERS[s.kind].u <= RACK.u);
    out.push(option("servers", t("rack.moveTitle"), t(c ? "rack.moveWhyClient" : "rack.moveWhy", { min: FAULTS.moveMinutes }),
      ...(others.length === 0 ? [el("span", "dim", t("rack.noRoom"))] : others.slice(0, 8).map((r) =>
        button(`${t("log.rack", { n: r.no })} · ${RACK.u - rackU(r)}U`, () => run({ kind: "moveTo", serverId: s.id, to: r.id }), { disabled: !!s.fault })))));
    const order = rack.servers.findIndex((x) => x.id === s.id);
    out.push(option("network", t("rack.orderTitle"), t("rack.orderWhy"),
      button(`▲ ${t("card.up")}`, () => run({ kind: "reorder", serverId: s.id, index: order + 1 }), { disabled: order === rack.servers.length - 1 }),
      button(`▼ ${t("card.down")}`, () => run({ kind: "reorder", serverId: s.id, index: order - 1 }), { disabled: order === 0 })));
    out.push(option("danger", t("card.remove"), t(c ? "rack.removeWhyClient" : "rack.removeWhy"),
      button(`${t("card.remove")} · +${fmtEur(serverPrice(s) * CONFIG.refundRatio)}`, () => run({ kind: "remove", serverId: s.id }), { cls: "danger" })));
    // the rack's own options stay at hand under the server's
    return out;
  }

  function close(): void {
    window.removeEventListener("keydown", onKey);
    back.remove();
    onClose();
  }

  update();
  return { update, close, rackId };
}

// a point inside the rack, where the sim looks for it
export function inside(rack: Rack): [number, number] {
  const r = rackRect(rack);
  return [r.x + r.w / 2, r.y + r.h / 2];
}

function rackKwOf(rack: Rack): number {
  let kw = 0;
  for (const s of rack.servers) kw += serverKw(s);
  return kw;
}
