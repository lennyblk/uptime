export const PALETTE = {
  bg: "#10120f",
  panel: "#10120f",
  line: "#23261f",
  line2: "#2f332a",
  txt: "#c3c7cd",
  hi: "#e6e8eb",
  dim: "#7b808a",
  cold: "#6fb5a8",
  heat: "#d9a648",
  alert: "#e0574f",
  gold: "#c9bd8f", // mining: a soft sand, kept apart from the amber of heat
  ai: "#a6c46e", // the AI platform: a soft lime
  // server kinds, so a rack reads at a glance
  web: "#6f9fe0",
  storage: "#a397e8",
  gpu: "#d987b4",
  // floor tints, the only shades outside the UI palette
  floor: "#10120f",
  floorDot: "#2f332a",
} as const;

export const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
