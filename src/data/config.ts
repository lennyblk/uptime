export const CONFIG = {
  // The room floor is measured in dots (20 px apart at zoom 1); equipment snaps to them.
  room: { w: 400, h: 225 },
  // Heat is computed on cells of heatCell × heatCell dots.
  heatCell: 2,
  network: { w: 5, h: 10 },
  power: { w: 5, h: 8 },
  startCapKw: 48,
  startCash: 100000,
  startReputation: 60,
  lostReputation: 10, // at or below this nobody signs any more: the game is lost
  kwhPrice: 0.6,
  refundRatio: 0.5,
  logMax: 100,
  startMinute: 8 * 60,
  minutesPerRealSecond: 4,
  maxFrameDt: 0.1,
  speeds: [0, 1, 4, 16],
  maxStepsPerFrame: 128,
  heat: {
    ambient: 24,
    start: 24,
    src: 0.9,
    diff: 0.12,
    leak: 0.003,
    pull: 0.3,
    climTarget: 18,
    warnC: 27, // the rack breaks down more
    throttleC: 32, // and above this it also earns less
  },
  // UI panel sizes in CSS pixels; the player resizes them by dragging the gutters.
  panels: {
    top: 36,
    gutter: 4,
    default: { left: 260, right: 260, bottom: 76 },
    min: { side: 180, bottom: 48 },
    max: { side: 480, bottom: 260 },
    minView: { w: 320, h: 200 },
    compactBelow: 64,
  },
  display: {
    heatFromC: 26,
    airWarnC: 26,
    airAlertC: 30,
    powerAlertRatio: 0.9,
  },
} as const;
