import { fmtClock, fmtEur, fmtEurRate, fmtKw, t } from "../i18n";
import { CONTRACTS } from "../data/contracts";
import { SATISFACTION } from "../data/faults";
import { contractStatus, inGraceOf, nextTier, offerEstimate, openTiers, serversByContract } from "../sim/contracts";
import type { Contract, GameState, Offer } from "../sim/state";
import { el, row } from "./dom";

function head(name: string, kind: string, count: number): HTMLElement {
  const h = el("div", "chead");
  h.append(el("span", "hi", name), el("span", kind, `${count} × ${t(`short.${kind as "web"}`)}`));
  return h;
}

function offerCard(state: GameState, o: Offer): HTMLElement {
  const e = offerEstimate(state, o);
  const card = el("div", "ccard");
  card.append(
    head(o.client, o.kind, o.count),
    el("span", `pill tier-${o.tier ?? "small"}`, t(`tier.${o.tier ?? "small"}`)),
    row(t("offer.pays"), fmtEurRate(o.perHour), "cold"),
    row(t("offer.days"), `${o.days} ${t("offer.dayUnit")}`),
    row(t("card.kw"), `+${fmtKw(e.kw)}`),
    row(t("offer.need"), e.missing > 0 ? `${e.missing} · ${fmtEur(e.buyCost)}` : "0", e.missing > 0 ? "heat" : "hi"),
    row(t("offer.margin"), fmtEurRate(e.marginPerHour)),
  );
  if (o.sla) card.append(row(t("contract.level"), t("contract.sla")), el("p", "dim", t("contract.slaNote")));
  // what it brings in over its whole length, once the servers to buy are paid
  const profit = e.marginPerHour * o.days * 24 - e.buyCost;
  card.append(row(t("offer.profit"), fmtEur(profit), profit >= 0 ? "cold" : "alert"));
  if (e.paybackHours !== null) card.append(row(t("offer.payback"), `${Math.ceil(e.paybackHours)} h`));
  if (o.maxMs !== undefined) card.append(row(t("offer.latency"), `≤ ${o.maxMs} ms`));
  card.append(row(t("offer.expires"), fmtClock(o.expiresAt), "dim"));
  const actions = el("div", "cactions");
  const sign = el("button", "sign", t("offer.sign"));
  sign.type = "button";
  sign.dataset.sign = String(o.id);
  const refuse = el("button", "refuse", t("offer.refuse"));
  refuse.type = "button";
  refuse.dataset.refuse = String(o.id);
  actions.append(sign, refuse);
  if (!o.negotiated) {
    const ask = el("button", "haggle", t("offer.haggle"));
    ask.type = "button";
    ask.dataset.haggle = String(o.id);
    actions.append(ask);
  }
  card.append(actions);
  return card;
}

function contractCard(state: GameState, c: Contract, owned: ReturnType<typeof serversByContract>): HTMLElement {
  const top = el("div", "chead");
  top.append(el("span", "hi", c.client), el("span", "cno", `#${c.no}`));
  const st = contractStatus(state, c, owned.get(c.id) ?? []);
  const inGrace = inGraceOf(state, c);
  const [label, cls] = c.late
    ? [t("contract.late"), "alert"]
    : st.assigned < c.count && inGrace
      ? [t("contract.grace"), "heat"]
      : st.hot > 0
        ? [t("contract.hot"), "alert"]
        : st.slow > 0
          ? [t("contract.slow"), "heat"]
        : [t("contract.ok"), "cold"];
  const card = el("div", `ccard${c.late ? " late" : ""}`);
  card.dataset.led = cls;
  if (c.maxMs !== undefined) card.append(row(t("offer.latency"), `≤ ${c.maxMs} ms`, st.slow > 0 ? "heat" : "hi"));
  card.append(
    top,
    el("div", c.kind, `${c.count} × ${t(`short.${c.kind}`)}`),
    row(t("contract.servers"), `${st.assigned} / ${c.count}`, st.assigned < c.count ? "heat" : "hi"),
    row(t("card.state"), label, cls),
    row(t("card.earns"), fmtEurRate(st.perHourNow), "cold"),
    row(t("contract.satisfaction"), `${Math.round(c.satisfaction)} %`, c.satisfaction >= SATISFACTION.happy ? "cold" : c.satisfaction >= SATISFACTION.unhappy ? "heat" : "alert"),
  );
  if (c.sla) card.append(row(t("contract.level"), t("contract.sla")));
  if (state.monitoring && st.down > 0) card.append(row(t("contract.down"), String(st.down), "alert"));
  if (c.count > 1) card.append(row(t("contract.layout"), t(st.tidy ? "contract.tidy" : "contract.scattered"), st.tidy ? "cold" : "heat"));

  if (st.penaltyPerHour > 0) card.append(row(t("contract.penalty"), `−${fmtEurRate(st.penaltyPerHour)}`, "alert"));
  card.append(row(t("contract.ends"), fmtClock(c.endsAt), "dim"));
  return card;
}

// Offers waiting for an answer and running contracts, rebuilt only when they change.
export function mountContracts(
  root: HTMLElement,
  getState: () => GameState,
  onSign: (id: number) => void,
  onRefuse: (id: number) => void,
  onHaggle: (id: number) => void,
): { update(): void } {
  // mousedown, not click: the list is rebuilt often (see the left panel).
  root.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.detail > 1) return;
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (b?.dataset.sign) onSign(Number(b.dataset.sign));
    else if (b?.dataset.refuse) onRefuse(Number(b.dataset.refuse));
    else if (b?.dataset.haggle) onHaggle(Number(b.dataset.haggle));
  });
  let last = "";
  return {
    update() {
      const state = getState();
      const next = el("div");
      const offers = el("section", "offers");
      offers.append(el("h2", "dim", `${t("panel.offers")} (${state.offers.length})`));
      // the client sizes open, and the next one to reach
      const open = openTiers(state);
      const up = nextTier(state);
      const sizes = el("div", "tier-line");
      sizes.append(el("span", `pill tier-${open[open.length - 1]}`, t(`tier.${open[open.length - 1]!}`)),
        el("span", "dim", up ? t("tier.next", { tier: t(`tier.${up.tier}`), need: up.need, have: up.have }) : t("tier.max")));
      if (up) {
        const bar = el("div", "meter-bar");
        const fill = el("div", "tier-fill");
        fill.style.width = `${Math.min(100, (up.have / up.need) * 100)}%`;
        bar.append(fill);
        sizes.append(bar);
      }
      offers.append(sizes);
      if (state.offers.length === 0) offers.append(el("p", "dim", t("offer.none")));
      for (const o of state.offers) offers.append(offerCard(state, o));
      const contracts = el("section");
      contracts.append(el("h2", "dim", `${t("panel.contracts")} (${state.contracts.length})`));
      if (state.contracts.length === 0) contracts.append(el("p", "dim", t("contract.none")));
      // newest first: the one just signed is the one the player looks for
      const owned = serversByContract(state);
      for (const c of [...state.contracts].reverse()) contracts.append(contractCard(state, c, owned));
      next.append(offers, contracts);
      if (next.innerHTML === last) return;
      last = next.innerHTML;
      root.replaceChildren(...next.childNodes);
    },
  };
}
