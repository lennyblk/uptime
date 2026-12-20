import { expect, test } from "vitest";
import { CLIM, GRID_UPGRADE, RACK, SERVERS } from "../src/data/equipment";
import { CONFIG } from "../src/data/config";

test("equipment matches the design table", () => {
  expect(SERVERS).toEqual({
    web: { u: 1, kw: 0.35, price: 1200 },
    storage: { u: 2, kw: 0.6, price: 1900 },
    gpu: { u: 4, kw: 3.2, price: 6500 },
  });
  expect(RACK).toEqual({ u: 8, price: 800, w: 6, h: 11 });
  expect(CLIM).toEqual({ kw: 5, coolKw: 20, range: 12, price: 4000, w: 3, h: 3 });
  expect(GRID_UPGRADE).toEqual({ addKw: 24, price: 6000 });
});

test("config holds the design's starting values", () => {
  expect(CONFIG.room).toEqual({ w: 400, h: 225 });
  expect(CONFIG.heatCell).toBe(2);
  expect(CONFIG.network).toEqual({ w: 5, h: 10 });
  expect(CONFIG.startCapKw).toBe(48);
  expect(CONFIG.startCash).toBe(100000);
  expect(CONFIG.startReputation).toBe(60);
  expect(CONFIG.kwhPrice).toBe(0.6);
  expect(CONFIG.speeds).toEqual([0, 1, 4, 16]);
  expect(CONFIG.heat).toEqual({ ambient: 24, start: 24, src: 0.9, diff: 0.12, leak: 0.003, pull: 0.3, climTarget: 18, warnC: 27, throttleC: 32 });
});

test("display thresholds and timing live in config", () => {
  expect(CONFIG.startMinute).toBe(480);
  expect(CONFIG.maxFrameDt).toBe(0.1);
  expect(CONFIG.display).toEqual({ heatFromC: 26, airWarnC: 26, airAlertC: 30, powerAlertRatio: 0.9 });
});
