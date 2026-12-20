import { afterEach, describe, expect, test } from "vitest";
import { CONFIG } from "../src/data/config";
import { CLIM, GRID_UPGRADE, RACK, SERVERS } from "../src/data/equipment";
import { fmtClock, fmtEur, fmtEurRate, fmtKw, fmtPct, fmtTemp, pickLang, setLang, t, type Key } from "../src/i18n";
import { fr } from "../src/i18n/fr";
import { en } from "../src/i18n/en";

const norm = (s: string) => s.replace(/\s/g, " ");

afterEach(() => setLang("fr"));

describe("fr", () => {
  test("formats euros without decimals", () => {
    setLang("fr");
    expect(norm(fmtEur(12480.4))).toBe("12 480 €");
  });
  test("formats float kW sums without artifacts", () => {
    setLang("fr");
    expect(fmtKw(0.35 * 3)).toBe("1,05 kW");
  });
  test("formats temperature with one decimal", () => {
    setLang("fr");
    expect(norm(fmtTemp(27.44))).toBe("27,4 °C");
  });
  test("formats the game clock", () => {
    setLang("fr");
    expect(fmtClock(8 * 60 + 5)).toBe("j1 08:05");
    expect(fmtClock(1440 + 61)).toBe("j2 01:01");
  });
});

describe("en", () => {
  test("formats numbers in english", () => {
    setLang("en");
    expect(fmtEur(12480.4)).toBe("€12,480");
    expect(fmtKw(0.35 * 3)).toBe("1.05 kW");
    expect(norm(fmtTemp(27.44))).toBe("27.4 °C");
    expect(fmtClock(8 * 60 + 5)).toBe("d1 08:05");
  });
  test("t() follows the language", () => {
    setLang("en");
    expect(t("room.entry")).toBe(en["room.entry"]);
    setLang("fr");
    expect(t("room.entry")).toBe(fr["room.entry"]);
  });
});

test("both dictionaries have the same keys", () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
});

test("percentages follow the language", () => {
  setLang("fr");
  expect(norm(fmtPct(50))).toBe("50 %");
  setLang("en");
  expect(fmtPct(50)).toBe("50%");
});

test("hourly costs keep cents, so small bills do not round to zero", () => {
  setLang("fr");
  expect(norm(fmtEurRate(0.9))).toBe("0,90 €/h");
  setLang("en");
  expect(fmtEurRate(1.602)).toBe("€1.60/h");
});

test("the first language is the saved one, else the browser's, else english", () => {
  expect(pickLang("en", "fr-FR")).toBe("en");
  expect(pickLang(null, "fr-CA")).toBe("fr");
  expect(pickLang(null, "de-DE")).toBe("en");
  expect(pickLang("xx", "fr")).toBe("fr");
});

test("texts quote the game's own numbers, in both languages", () => {
  for (const l of ["fr", "en"] as const) {
    setLang(l);
    expect(t("refuse.rack-full")).toContain(`${RACK.u}U`);
    expect(t("log.rack-hot")).toContain(`${CONFIG.heat.throttleC} °C`);
    expect(t("item.clim.desc")).toContain(fmtKw(CLIM.coolKw));
    expect(t("item.gpu.desc")).toContain(fmtKw(SERVERS.gpu.kw));
    expect(t("item.grid.desc")).toContain(fmtKw(GRID_UPGRADE.addKw));
    expect(t("tool.demolish")).toContain(fmtPct(CONFIG.refundRatio * 100));
    expect(t("log.rack", { n: 7 })).toMatch(/7/);
  }
  setLang("fr");
});

test("no text is left with an unfilled {slot}", () => {
  for (const l of ["fr", "en"] as const) {
    setLang(l);
    for (const k of Object.keys(fr) as Key[]) if (k !== "log.rack" && k !== "log.rackShort" && k !== "upg.locked" && k !== "card.linkSwitch" && !k.startsWith("ghost.") && k !== "event.spareNeeded" && k !== "top.marketHelp" && k !== "market.range" && k !== "market.mining" && !/^team\.(payroll|level|years|reacts|onRack|count|onOrder|onInstall|site)$|^stock\.(ready|coming)$|^tier\.(now|next)$|^upg\.(lockedShort|contracted)$|^ai\.(market|earned|capacity|trainingLeft|priceEst|trainNext|trainingNow|perServer|needNums|selected)$|^rack\.(partBroken|refit)$/.test(k) && !/^rack\.(reboot|rebootOk|replace|replaceStock|move|moveWhy)Why|^rack\.moveWhyClient/.test(k) && !k.startsWith("goal.")) expect(t(k), k).not.toMatch(/\{\w+\}/);
  }
  setLang("fr");
});
