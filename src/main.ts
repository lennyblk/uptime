import "./style.css";
import { openShop } from "./ui/shop";
import { refitServer } from "./sim/parts";
import { pickLang, setLang, t, type Lang, fmtEur } from "./i18n";
import { advanceClock } from "./loop";
import { centerOn, clampCamera, DOT, pan, startCamera, toScreen, toWorld, wheelFactor, zoomAt, type Camera } from "./render/camera";
import { drawEquipment, drawGhost, drawServerPreview, serverAt, type Clients } from "./render/equipment";
import { PALETTE } from "./render/palette";
import { buildLinks, drawCableHint, drawLinks, Requests } from "./render/links";
import { drawFixtureGhost, drawFixtures, drawHeatwave, drawRoom, drawZone } from "./render/room";
import { addServer, buyGridUpgrade, checkMove, checkMoveGroup, movableAt, movableRect, movablesIn, moveGroup, moveItem, objectAt, removeServer, type Movable, fixtureAt, placedId, } from "./sim/actions";
import { rackU, usedKw } from "./sim/power";
import { RACK, SERVERS, type ServerKind } from "./data/equipment";
import { ensureOffer, refuseOffer, signOffer } from "./sim/contracts";
import { gameOver } from "./sim/outcome";
import { moveServer, repairClim, repairServer } from "./sim/faults";
import { replyMail } from "./sim/mails";
import { GOALS } from "./sim/goals";
import { announce, goalName } from "./ui/goals";
import { haggle } from "./sim/contracts";
import { connect, reorderServer, upgradeSwitch } from "./sim/network";
import { airing, filterAttack, powered, running as eventRunning } from "./sim/events";
import { buyAntiDdos, buyAutoSupport, buyMonitoring, buyUps, buySpare, buyFirewall, buyWatchdog } from "./sim/upgrades";
import { fire, hire, refreshRecruits } from "./sim/staff";
import { openTeam } from "./ui/team";
import { openAi } from "./ui/ai";
import { applyAiPlan, autoAssign, launchAi, setAi, setAiPrice, trainAi } from "./sim/ai";
import { openUpgrades } from "./ui/upgradeswin";
import { rackRect, type Rect } from "./sim/geometry";
import { isTidy, serversByContract } from "./sim/contracts";
import { bestCoin, coinOf, setCompute } from "./sim/compute";
import type { CoinId } from "./data/compute";
import { openMarket } from "./ui/market";
import { inside, openRackWindow, type RackOp } from "./ui/rackwin";
import { actionsFor, type Action, type ActionSet, switchActions } from "./ui/actions";
import { showFirstHelp } from "./ui/firsthelp";
import { deserialize, serialize } from "./sim/save";
import { pushLog } from "./sim/log";
import { createGameState, type Clim, type GameState, type Rack, type Server } from "./sim/state";
import { step } from "./sim/step";
import { placedItem } from "./ui/catalog";
import { mountLeftPanel, type Upgrade } from "./ui/leftpanel";
import { mountRightPanel } from "./ui/rightpanel";
import { showMenu } from "./ui/menu";
import {
  chooseLoadFile, chooseSaveFile, downloadSave, fileName, filesSupported, forgetFile, storeSave, storedSave,
  writeSave,
} from "./ui/savefile";
import { mountPanelResize } from "./ui/resize";
import { applyTool, previewTool, type Tool } from "./ui/tool";
import { shortCard, showTip } from "./ui/tooltip";
import { mountToolbar } from "./ui/toolbar";
import { mountTopbar } from "./ui/topbar";
import { mountZoom } from "./ui/zoom";
import { mountTutorial } from "./ui/tutorial";
import { loadSeen, nextTip, saveSeen, type Tip } from "./ui/tips";
import { enterStep, STEPS, targetOf, tickTour, type Target, type Tour } from "./ui/tutorial-steps";

// Every new game draws different offers.
const newGameState = () => createGameState(Date.now() >>> 0);
let state = newGameState();
let room = state.site.rooms[0]!;
let speed = 1;
let tool: Tool = { kind: "select" };
let selectedId: number | null = null;
let selectedServer: number | null = null; // within the selected rack
let carrying = false; // the next click on a rack moves the selected server there
// When each contract last became tidy, for the flash (-Infinity: it already was).
let tidySince = new Map<number, number>();
const TIDY_FLASH_MS = 1200;
let hover: { x: number; y: number; sx: number; sy: number } | null = null;
let acc = 0;
// An item being dragged with the move tool, and where the pointer grabbed it.
let moving: { item: Movable; dx: number; dy: number } | null = null;
// Move tool, several at once: a zone dragged on empty floor picks what it
// touches; dragging one of the picked items then moves them all.
let picked: Movable[] = [];
let zone: { x: number; y: number } | null = null; // where the zone drag started
let groupFrom: { x: number; y: number } | null = null; // where the group drag started
const same = (a: Movable, b: Movable) =>
  a.kind === b.kind && (a.kind === "fixture" ? a.which === (b as typeof a).which : a.id === (b as typeof a).id);
const zoneRect = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y),
});
// Grid upgrade feedback: the cabinet lights up for a moment when capacity grows.
const FLASH_MS = 1500;
let lastCap = state.site.capKw;
let flashAt = -Infinity;
let requests = new Requests();
// The menu: open at launch, it pauses the game.
let menuOpen = true;
let started = false; // a game has been started or loaded
let fileText = ""; // the game as last written to a file
let fileAt: number | null = null;
let menuError: "load" | "save" | null = null;
let justSaved = false; // the menu confirms a save the player asked for
let confirming: "new" | "load" | null = null; // waiting for the second click
const AUTOSAVE_MS = 5 * 60_000;

const canvas = document.getElementById("room") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
let viewW = 0;
let viewH = 0;
let cam: Camera = { x: 0, y: 0, zoom: 1 };
let userMoved = false;

function resize(): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  viewW = rect.width;
  viewH = rect.height;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cam = userMoved ? clampCamera(cam, viewW, viewH, room) : startCamera(viewW, viewH, room);
}
new ResizeObserver(resize).observe(canvas);
resize();

// Language: saved between visits; switching remounts the panels in place,
// the game itself is untouched.
const LANG_KEY = "uptime.lang";
function applyLang(l: Lang): void {
  setLang(l);
  document.documentElement.lang = l;
}
function chooseLang(l: Lang): void {
  localStorage.setItem(LANG_KEY, l);
  applyLang(l);
  mountUi();
  renderMenu();
}
applyLang(pickLang(localStorage.getItem(LANG_KEY), navigator.language));

let topbar: ReturnType<typeof mountTopbar>;
let left: ReturnType<typeof mountLeftPanel>;
let right: ReturnType<typeof mountRightPanel>;
let toolbar: ReturnType<typeof mountToolbar>;
let zoomBar: ReturnType<typeof mountZoom>;
let tutoCard: ReturnType<typeof mountTutorial>;

// The tutorial follows the player, not the save: the step reached is kept in
// the browser, "done" once finished or skipped.
const TUTO_KEY = "uptime.tutorial";
let tour: Tour | null = null;
function showStep(next: Tour | null): void {
  tour = next;
  localStorage.setItem(TUTO_KEY, next ? String(next.step) : "done");
  tutoCard.update(tour);
}
// Where the tutorial's target is on screen, and its colour.
let aimed = ""; // element already scrolled into view
function aim(target: Target | null): void {
  if (!target) return tutoCard.point(null, "cold");
  if ("dom" in target) {
    const found = target.dom.map((s) => document.querySelector(s)).find((e) => e !== null);
    if (!found) return tutoCard.point(null, target.accent);
    if (aimed !== target.dom[0]) {
      document.getElementById("bottom")!.scrollTop = 0; // back up after an item further down
      found.scrollIntoView({ block: "nearest" });
    }
    aimed = target.dom[0]!;
    const r = found.getBoundingClientRect();
    return tutoCard.point({ x: r.x, y: r.y, w: r.width, h: r.height }, target.accent);
  }
  aimed = "";
  tutoCard.point(onScreen(target.rect), target.accent);
}
// Where a spot of the floor is on screen, kept at the edge of the view when
// it is scrolled out of it.
function onScreen(rect: Rect): { x: number; y: number; w: number; h: number } {
  const view = canvas.getBoundingClientRect();
  const [sx, sy] = toScreen(cam, rect.x, rect.y);
  const w = rect.w * DOT * cam.zoom;
  const h = rect.h * DOT * cam.zoom;
  const x = view.x + Math.min(Math.max(sx, 0), Math.max(0, viewW - w));
  const y = view.y + Math.min(Math.max(sy, 0), Math.max(0, viewH - h));
  return { x, y, w, h };
}
// Picks up a tutorial left half way.
function resumeTour(): void {
  const kept = localStorage.getItem(TUTO_KEY);
  tour = kept === null || kept === "done" ? null : enterStep(Number(kept), state);
  tutoCard.update(tour);
}

function zoomView(sx: number, sy: number, factor: number): void {
  cam = clampCamera(zoomAt(cam, sx, sy, factor), viewW, viewH, room);
  userMoved = true;
}

function selection(): { rack: Rack | null; server: Server | null; clim: Clim | null } {
  const rack = room.racks.find((r) => r.id === selectedId) ?? null;
  const server = rack?.servers.find((s) => s.id === selectedServer) ?? null;
  if (!server) {
    selectedServer = null;
    carrying = false;
  }
  return { rack, server, clim: room.clims.find((c) => c.id === selectedId) ?? null };
}

function actionSet(): ActionSet | null {
  const { rack, server, clim } = selection();
  // a rack and its servers are handled in the rack window
  if (rack && !carrying) return null;
  const sw = room.switches.find((s) => s.id === selectedId);
  const list = sw ? switchActions(sw) : actionsFor(state, rack, server, clim, carrying);
  if (list.length === 0) return null;
  const contract = server && state.contracts.find((c) => c.id === server.contractId);
  const title = server
    ? `${t(`short.${server.kind}`)} · ${t("log.rackShort", { n: rack!.no })}${contract ? ` · #${contract.no}` : ""}`
    : rack ? t("log.rack", { n: rack.no }) : sw ? t("card.linkSwitch", { n: sw.no }) : t("item.clim.name");
  return { title, list };
}

function act(id: Action["id"]): void {
  const { rack, server, clim } = selection();
  let refused = null;
  const sw = room.switches.find((s) => s.id === selectedId);
  if (id === "upgrade") refused = sw ? upgradeSwitch(state, sw) : null;
  else if (id === "repair") refused = clim && repairClim(state, clim);
  else if (id === "watchdog") refused = rack && buyWatchdog(state, rack);
  else if (id === "firewall") refused = rack && buyFirewall(state, rack);
  else if (id === "compute") { if (rack) setCompute(state, rack, !rack.compute); }
  else if (id === "market") showMarket(rack?.compute ? coinOf(rack) : undefined);
  else if (rack && server) {
    if (id === "reboot" || id === "replace") refused = repairServer(state, rack, server.id);
    else if (id === "move") carrying = true;
    else if (id === "cancel") carrying = false;
    else if (id === "remove") removeServer(state, rack, server.id);
  }
  if (refused) pushLog(state, refused);
  refresh();
}

// The cable tool: a rack then a switch or the network box, in either order.
// A switch or the box stays held, to plug several racks one after the other.
let cableFrom: { rack: number } | { end: number } | null = null;
function cableClick(x: number, y: number): void {
  const at = objectAt(room, x, y);
  const end = at?.kind === "switch" ? at.sw.id : fixtureAt(room, x, y) === "net" ? 0 : null;
  const held = cableFrom && "rack" in cableFrom ? room.racks.find((r) => r.id === (cableFrom as { rack: number }).rack) : undefined;
  let refused = null;
  if (at?.kind === "rack") {
    selectedId = at.rack.id;
    if (cableFrom && "end" in cableFrom) refused = connect(room, at.rack, cableFrom.end);
    else if (held === at.rack) {
      refused = connect(room, at.rack, null); // clicked twice: unplug
      cableFrom = null;
    } else cableFrom = { rack: at.rack.id };
  } else if (end !== null) {
    if (held) {
      refused = connect(room, held, end);
      cableFrom = null;
    } else cableFrom = { end };
  } else cableFrom = null;
  if (refused) pushLog(state, refused);
}

function pickServer(id: number | null): void {
  selectedServer = id;
  carrying = false;
}

// A new mail or cooling breakdown drops fast forward back to normal speed.
let waitingFor = 0;
// Goals already announced (a loaded game starts with its own).
let announced = 0;
function watchGoals(): void {
  for (const id of state.goalsDone.slice(announced)) {
    const g = GOALS.find((x) => x.id === id);
    if (g) announce(`${t("goal.reached")} : ${goalName(g)} · +${fmtEur(g.reward)}`);
    refresh();
  }
  announced = state.goalsDone.length;
}

function watchFaults(): void {
  const clims = room.clims.filter((c) => c.fault && c.fault.until === null).length;
  const waiting = clims + state.mails.filter((m) => !m.handled).length + (state.event ? 1 : 0);
  if (waiting > waitingFor) {
    if (speed > 1) speed = 1;
    refresh();
  }
  waitingFor = waiting;
}

// The market window, over the game, which keeps running beneath it.
let marketWin: ReturnType<typeof openMarket> | null = null;
function showMarket(coin?: CoinId): void {
  if (marketWin) return;
  marketWin = openMarket(() => state, {
    mine(rackId, c) {
      const rack = state.site.rooms.flatMap((r) => r.racks).find((r) => r.id === rackId);
      if (rack) setCompute(state, rack, c !== null, c ?? undefined);
      refresh();
    },
  }, () => { marketWin = null; }, coin);
}

// An investment bought from the side panel or its window.
function buyUpgrade(what: Upgrade): void {
  let refused = null;
  if (what === "monitoring") refused = buyMonitoring(state);
  else if (what === "spare") refused = buySpare(state);
  else if (what === "autoSupport") refused = buyAutoSupport(state);
  else if (what === "ups") refused = buyUps(state);
  else if (what === "antiDdos") refused = buyAntiDdos(state);
  else if (what === "team") showTeam();
  else if (!upgWin) upgWin = openUpgrades(() => state, buyUpgrade, () => { upgWin = null; });
  if (refused) pushLog(state, refused);
  refresh();
}
let upgWin: ReturnType<typeof openUpgrades> | null = null;

// The AI platform window.
let aiWin: ReturnType<typeof openAi> | null = null;
function showAi(productId?: number): void {
  if (aiWin) return;
  const product = (id: number) => state.ai.products.find((p) => p.id === id);
  aiWin = openAi(() => state, {
    launch(kind) {
      const r = launchAi(state, kind);
      refresh();
      if (typeof r === "string") { pushLog(state, r); return null; }
      return r.id;
    },
    price(id, p) { const x = product(id); if (x) setAiPrice(x, p); refresh(); },
    train(id) { const x = product(id); const r = x ? trainAi(state, x) : null; if (r) pushLog(state, r); refresh(); },
    rack(id, to) { const r = room.racks.find((x) => x.id === id); if (r) setAi(r, to); refresh(); },
    assign(ids, to) {
      for (const r of state.site.rooms.flatMap((x) => x.racks).filter((x) => ids.includes(x.id))) {
        if (to === "mine") { setAi(r, null); setCompute(state, r, true, bestCoin(state, r)); }
        else if (to === null) { setAi(r, null); setCompute(state, r, false); }
        else setAi(r, to);
      }
      refresh();
    },
    auto() { applyAiPlan(state, autoAssign(state)); refresh(); },
  }, () => { aiWin = null; }, productId);
}

// The shop: the parts new servers are bought with.
let shopWin: ReturnType<typeof openShop> | null = null;
function showShop(kind?: ServerKind): void {
  if (shopWin) return;
  shopWin = openShop(() => state, {
    set(k, parts) { state.shop[k] = { ...parts }; refresh(); },
    place(k) { tool = { kind: "build", item: k }; picked = []; refresh(); },
  }, () => { shopWin = null; }, kind);
}

// The team window: who works here, and who could.
let teamWin: ReturnType<typeof openTeam> | null = null;
function showTeam(tab?: "team" | "hire"): void {
  if (teamWin) return;
  teamWin = openTeam(() => state, {
    hire(i) { const r = hire(state, i); if (r) pushLog(state, r); refresh(); },
    fire(id) { fire(state, id); refresh(); },
    refresh() { const r = refreshRecruits(state); if (r) pushLog(state, r); refresh(); },
  }, () => { teamWin = null; }, tab);
}

// The rack window: what the side panel showed, with room to explain it.
let rackWin: ReturnType<typeof openRackWindow> | null = null;
function showRack(rackId: number, serverId: number | null): void {
  rackWin?.close();
  rackWin = openRackWindow(() => state, () => room, rackId, serverId, rackOp, () => { rackWin = null; });
}
function rackOp(rackId: number, o: RackOp): void {
  const rack = room.racks.find((r) => r.id === rackId);
  if (!rack) return;
  let refused = null;
  if (o.kind === "add") {
    const out = addServer(state, room, ...inside(rack), o.server);
    if (!out.ok) refused = out.reason;
  } else if (o.kind === "reorder") reorderServer(rack, o.serverId, o.index);
  else if (o.kind === "moveTo") {
    const to = room.racks.find((r) => r.id === o.to);
    if (to) refused = moveServer(state, rack, o.serverId, to);
  } else if (o.kind === "reboot" || o.kind === "replace") refused = repairServer(state, rack, o.serverId);
  else if (o.kind === "remove") removeServer(state, rack, o.serverId);
  else if (o.kind === "plug") refused = connect(room, rack, o.target < 0 ? null : o.target);
  else if (o.kind === "mine") setCompute(state, rack, o.coin !== null, o.coin ?? undefined);
  else if (o.kind === "watchdog") refused = buyWatchdog(state, rack);
  else if (o.kind === "firewall") refused = buyFirewall(state, rack);
  else if (o.kind === "market") showMarket(rack.compute ? coinOf(rack) : undefined);
  else if (o.kind === "ai") setAi(rack, o.product);
  else if (o.kind === "refit") refused = refitServer(state, rack, o.serverId, o.parts);
  else if (o.kind === "aiwin") { rackWin?.close(); showAi(rack.ai); }
  if (refused) pushLog(state, refused);
  refresh();
}

function refresh(): void {
  marketWin?.update();
  rackWin?.update();
  teamWin?.update();
  aiWin?.update();
  shopWin?.update();
  upgWin?.update();
  topbar.update(speed);
  toolbar.update(tool, actionSet());
  left.update();
  right.update();
}

function mountUi(): void {
  for (const id of ["top", "left", "right", "bottom"]) document.getElementById(id)!.replaceChildren();
  topbar = mountTopbar(
    document.getElementById("top")!,
    () => state,
    (s) => {
      speed = s;
      topbar.update(speed);
    },
    () => {
      menuOpen = true;
      menuError = null;
      confirming = null;
      renderMenu();
    },
    () => showMarket(),
    () => showTeam(),
    () => showAi(),
    () => showShop(),
  );
  left = mountLeftPanel(
    document.getElementById("left")!,
    () => state,
    () => selectedId,
    buyUpgrade,
    (rackId) => showRack(rackId, null),
  );
  right = mountRightPanel(
    document.getElementById("right")!,
    () => state,
    (id) => { signOffer(state, id); refresh(); },
    (id) => { refuseOffer(state, id); refresh(); },
    (id, answer) => {
      const refused = replyMail(state, id, answer);
      if (refused) pushLog(state, refused);
      refresh();
    },
    (id) => { haggle(state, id); refresh(); },
    () => {
      const refused = filterAttack(state);
      if (refused) pushLog(state, refused);
      refresh();
    },
  );
  toolbar = mountToolbar(
    document.getElementById("bottom")!,
    () => state,
    (t) => {
      tool = t;
      picked = [];
      refresh();
    },
    () => {
      const r = buyGridUpgrade(state);
      if (!r.ok) pushLog(state, r.reason);
      refresh();
    },
    act,
    (kind) => showShop(kind),
  );
  zoomBar = mountZoom(
    document.getElementById("view")!,
    (factor) => zoomView(viewW / 2, viewH / 2, factor),
    () => zoomView(viewW / 2, viewH / 2, 1 / cam.zoom),
  );
  tutoCard = mountTutorial({
    next: () => showStep(enterStep(tour!.step + 1, state)),
    skip: () => showStep(null),
    lang: chooseLang,
  });
  aimed = "";
  tutoCard.update(tour);
  refresh();
}
mountUi();
mountPanelResize(document.getElementById("app")!);

function renderMenu(): void {
  const over = started ? gameOver(state) : null;
  showMenu(
    menuOpen
      ? {
        over,
        canResume: started && !over,
        canSave: started && !over,
        files: filesSupported(),
        file: filesSupported() ? fileName() : t("menu.inBrowser"),
        stored: !started && !filesSupported() && storedSave() !== null,
        fileAt,
        minute: state.minute,
        error: menuError,
        justSaved,
        confirming,
      }
      : null,
    { resume: closeMenu, tutorial: () => { closeMenu(); showStep(enterStep(0, state)); }, newGame: startNewGame, load: loadGame, save: saveToFile, exportFile, continueStored, lang: chooseLang },
  );
}

function closeMenu(): void {
  menuOpen = false;
  confirming = null;
  renderMenu();
}

// Writes the game to its file, if it has one. A lost game is never written over
// the last good save.
async function save(): Promise<boolean> {
  if (!started || gameOver(state)) return false;
  if (filesSupported() && !fileName()) return false;
  const text = serialize(state);
  const minute = state.minute;
  if (filesSupported() ? await writeSave(text) : storeSave(text)) {
    fileText = text;
    fileAt = minute;
    return true;
  }
  pushLog(state, "save-failed");
  return false;
}

async function saveToFile(): Promise<void> {
  menuError = null;
  justSaved = false;
  if (filesSupported() && !fileName() && !(await chooseSaveFile())) return renderMenu();
  const ok = await save();
  menuError = ok ? null : "save";
  justSaved = ok;
  renderMenu();
  // the confirmation fades after a while
  setTimeout(() => { justSaved = false; if (menuOpen) renderMenu(); }, 4000);
}

// A copy in a file, where the browser keeps the game itself.
function exportFile(): void {
  downloadSave(serialize(state));
}

// Back to the game kept in this browser.
async function continueStored(): Promise<void> {
  const loaded = deserialize(storedSave() ?? "");
  if (!loaded) {
    menuError = "load";
    renderMenu();
    return;
  }
  play(loaded);
  resumeTour();
  fileText = serialize(loaded);
  fileAt = loaded.minute;
  menuOpen = gameOver(loaded) !== null;
  renderMenu();
}

// Replacing a game that is not in a file takes a second click. Nothing is written
// first, so that loading your own file really takes you back to where it was.
function mayLeave(action: "new" | "load"): boolean {
  if (confirming === action || (started && gameOver(state))) return true;
  // a game kept in this browser would be written over by the new one
  if (!started && (filesSupported() || storedSave() === null)) return true;
  if (started && serialize(state) === fileText) return true;
  confirming = action;
  renderMenu();
  return false;
}

// Puts another game on screen in place of the current one.
function play(next: GameState): void {
  state = next;
  announced = next.goalsDone.length;
  selectedServer = null;
  carrying = false;
  tidySince = new Map(next.contracts.map((c) => [c.id, -Infinity]));
  help?.close();
  help = null;
  waitingFor = 0;
  tour = null;
  room = state.site.rooms[0]!;
  started = true;
  tool = { kind: "select" };
  selectedId = null;
  moving = zone = groupFrom = null;
  picked = [];
  acc = 0;
  speed = 1;
  lastCap = state.site.capKw;
  flashAt = -Infinity;
  requests = new Requests();
  userMoved = false;
  cam = startCamera(viewW, viewH, room);
  mountUi();
}

async function startNewGame(): Promise<void> {
  menuError = null;
  if (!mayLeave("new")) return;
  confirming = null;
  forgetFile();
  fileText = "";
  fileAt = null;
  play(newGameState());
  showStep(enterStep(0, state)); // every new game; "skip" closes it
  menuOpen = false;
  renderMenu();
  // where a file can be rewritten, ask for one now; cancelling is fine
  if (filesSupported()) await chooseSaveFile();
  await save();
}

async function loadGame(): Promise<void> {
  menuError = null;
  if (!mayLeave("load")) return;
  confirming = null;
  const picked = await chooseLoadFile();
  if (!picked) return renderMenu();
  const loaded = deserialize(picked.text);
  if (!loaded) {
    menuError = "load";
    renderMenu();
    return;
  }
  picked.keep();
  play(loaded);
  resumeTour();
  fileText = serialize(loaded);
  fileAt = loaded.minute;
  menuOpen = gameOver(loaded) !== null;
  renderMenu();
  await save();
}

// not while the menu is up: the game is paused, and the player may be about to reload
setInterval(() => void (menuOpen || save()), AUTOSAVE_MS);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void save();
});
// Leaving the page: warn if the game is not in a file yet, or not in its latest state.
window.addEventListener("beforeunload", (e) => {
  if (!started || gameOver(state) || serialize(state) === fileText) return;
  e.preventDefault();
});

// Pointer position on the floor, in dots.
function pointAt(e: MouseEvent): [number, number] {
  const rect = canvas.getBoundingClientRect();
  return toWorld(cam, e.clientX - rect.left, e.clientY - rect.top);
}

// Short card for the equipment under the pointer, select tool only.
function updateHoverTip(): void {
  const at = hover && tool.kind === "select" ? objectAt(room, hover.x, hover.y) : null;
  const item = at && placedItem(at);
  showTip(item ? shortCard(item) : null, hover?.sx ?? 0, hover?.sy ?? 0);
}

let drag: { x: number; y: number } | null = null;
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("mousedown", (e) => {
  if (e.button === 1 || e.button === 2) {
    e.preventDefault();
    drag = { x: e.clientX, y: e.clientY };
    return;
  }
  if (e.button !== 0) return;
  const [x, y] = pointAt(e);
  if (tool.kind === "move") {
    const item = movableAt(room, x, y);
    if (item && picked.some((p) => same(p, item))) {
      groupFrom = { x, y };
      return;
    }
    picked = [];
    const r = item && movableRect(room, item);
    if (item && r) moving = { item, dx: x - r.x, dy: y - r.y };
    else zone = { x, y };
    return;
  }
  if (tool.kind === "select" && carrying) {
    // second half of a move: the rack clicked takes the server
    const to = objectAt(room, x, y);
    const { rack, server } = selection();
    if (to?.kind === "rack" && rack && server) {
      const refused = moveServer(state, rack, server.id, to.rack);
      if (refused) pushLog(state, refused);
      else selectedId = to.rack.id;
    }
    carrying = false;
    refresh();
    return;
  }
  if (tool.kind === "cable") {
    cableClick(x, y);
    refresh();
    return;
  }
  const out = applyTool(state, room, tool, x, y);
  if (out.type === "select") {
    selectedId = out.target ? (placedId(out.target)) : null;
    pickServer(out.target?.kind === "rack" ? serverAt(cam, out.target.rack, e.offsetY) : null);
    if (out.target?.kind === "rack") showRack(out.target.rack.id, selectedServer);
  } else if (out.type === "demolished" && selectedId !== null && !room.racks.some((r) => r.id === selectedId) && !room.clims.some((c) => c.id === selectedId)) {
    selectedId = null;
  }
  refresh();
  updateHoverTip();
});
canvas.addEventListener("mousemove", (e) => {
  const [x, y] = pointAt(e);
  hover = { x, y, sx: e.clientX, sy: e.clientY };
  canvas.style.cursor = moving || groupFrom ? "grabbing" : zone ? "crosshair" : tool.kind === "move" && movableAt(room, x, y) ? "grab" : "";
  updateHoverTip();
});
canvas.addEventListener("mouseleave", () => {
  hover = null;
  showTip(null, 0, 0);
});
window.addEventListener("mousemove", (e) => {
  if (!drag) return;
  cam = clampCamera(pan(cam, e.clientX - drag.x, e.clientY - drag.y), viewW, viewH, room);
  drag = { x: e.clientX, y: e.clientY };
  userMoved = true;
});
window.addEventListener("mouseup", (e) => {
  drag = null;
  const [ux, uy] = pointAt(e);
  if (zone) {
    picked = movablesIn(room, zoneRect(zone, { x: ux, y: uy }));
    zone = null;
    return;
  }
  if (groupFrom) {
    const r = moveGroup(room, picked, Math.round(ux - groupFrom.x), Math.round(uy - groupFrom.y));
    if (r) pushLog(state, r);
    groupFrom = null;
    refresh();
    return;
  }
  if (!moving) return;
  const [x, y] = pointAt(e);
  const r = moveItem(room, moving.item, Math.round(x - moving.dx), Math.round(y - moving.dy));
  if (r) pushLog(state, r);
  moving = null;
  refresh();
});
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const rect = canvas.getBoundingClientRect();
  zoomView(e.clientX - rect.left, e.clientY - rect.top, wheelFactor(e.deltaY, e.ctrlKey));
}, { passive: false });
window.addEventListener("keydown", (e) => {
  if (menuOpen) return;
  // tools left to right on the letters printed a z e r (whatever the layout);
  // a window over the game keeps them, space still pauses
  const shortcut: Record<string, Tool> = { escape: { kind: "select" }, a: { kind: "select" }, z: { kind: "move" }, e: { kind: "cable" }, r: { kind: "demolish" } };
  const next = rackWin || marketWin || teamWin || upgWin || aiWin || shopWin ? undefined : shortcut[e.key.toLowerCase()];
  if (next && !e.metaKey && !e.ctrlKey && !e.altKey) {
    tool = next;
    carrying = false;
    cableFrom = null;
    moving = null;
    picked = [];
    zone = null;
    groupFrom = null;
    refresh();
    return;
  }
  if (e.code !== "Space") return;
  e.preventDefault();
  speed = speed === 0 ? 1 : 0;
  refresh();
});

if (import.meta.env.DEV) Object.defineProperty(window, "state", { get: () => state });

let last = performance.now();
let uiTimer = 0;
// What the floor shows about each contract.
function clientMarks(now: number): Clients {
  const owned = serversByContract(state);
  return new Map(state.contracts.map((c) => {
    const grouped = c.count > 1 ? isTidy(state, c, owned.get(c.id) ?? []) : undefined;
    if (!grouped) tidySince.delete(c.id);
    else if (!tidySince.has(c.id)) tidySince.set(c.id, now);
    const flash = grouped ? Math.max(0, 1 - (now - tidySince.get(c.id)!) / TIDY_FLASH_MS) : 0;
    return [c.id, { client: c.client, no: c.no, grouped, flash }];
  }));
}

// Tips come when the situation does, once per player, with the game paused
// (ui/tips.ts). None while the tutorial or the menu is open.
const tipsSeen = loadSeen();
let help: ReturnType<typeof showFirstHelp> | null = null;
let helpTip: Tip | null = null;
function firstHelp(): void {
  if (!help) {
    if (tour || menuOpen) return;
    const tip = nextTip(state, tipsSeen);
    if (!tip) return;
    tipsSeen.add(tip.id);
    saveSeen(tipsSeen);
    helpTip = tip;
    // bring the rack it is about into view
    const about = tip.rack?.(state);
    if (about) {
      const r = rackRect(about);
      cam = clampCamera(centerOn(cam, viewW, viewH, r.x + r.w / 2, r.y + r.h / 2), viewW, viewH, room);
      userMoved = true;
    }
    const resume = speed || 1;
    speed = 0;
    help = showFirstHelp(tip.id, tip.accent, () => {
      help = null;
      speed = resume;
      refresh();
    });
    refresh();
  }
  // on the rack it is about when there is one, else on its part of the screen
  const rack = helpTip?.rack?.(state);
  if (rack) return help.place(onScreen(rackRect(rack)));
  const target = helpTip && document.querySelector(helpTip.target);
  if (target) {
    const r = target.getBoundingClientRect();
    help.place({ x: r.x, y: r.y, w: r.width, h: r.height });
  }
}

function frame(now: number): void {
  const dt = (now - last) / 1000;
  last = now;
  const running = menuOpen ? 0 : speed;
  const r = advanceClock(acc, dt, running);
  acc = r.acc;
  for (let i = 0; i < r.steps && !gameOver(state); i++) step(state);
  if (!menuOpen && gameOver(state)) {
    menuOpen = true;
    menuError = null;
    confirming = null;
    renderMenu();
  }
  watchFaults();
  watchGoals();
  firstHelp();

  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, viewW, viewH);
  if (state.site.capKw > lastCap) flashAt = now;
  lastCap = state.site.capKw;
  zoomBar.update(cam.zoom);
  if (tour) {
    const next = tickTour(tour, state);
    if (next !== tour) showStep(next);
  }
  // the signing step never leaves the player waiting for an offer
  if (tour && !tour.already && STEPS[tour.step] === "sign") ensureOffer(state);
  if (tour && !menuOpen) aim(targetOf(STEPS[tour.step]!, state, tool));
  drawRoom(ctx, room, cam, !eventRunning(state, "heatwave") && !airing(state));
  const under = hover ? objectAt(room, hover.x, hover.y) : null;
  const hoverId = under ? placedId(under) : null;
  const links = buildLinks(state, room, selectedId);
  requests.update(dt, running, state, room, links);
  drawLinks(ctx, cam, links);
  requests.draw(ctx, cam, room);
  drawFixtures(ctx, room, cam, state.site.capKw, usedKw(state.site), Math.max(0, 1 - (now - flashAt) / FLASH_MS));
  drawEquipment(ctx, room, cam, selectedId, hoverId, clientMarks(now), selectedServer, state);
  if (!powered(state)) {
    // the room goes dark
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillRect(0, 0, viewW, viewH);
  }
  if (eventRunning(state, "heatwave")) drawHeatwave(ctx, viewW);
  if (carrying && hover) {
    const to = objectAt(room, hover.x, hover.y);
    const { server } = selection();
    if (to?.kind === "rack" && server) {
      const other = to.rack.id !== selectedId;
      drawFixtureGhost(ctx, cam, rackRect(to.rack), rackU(to.rack) + SERVERS[server.kind].u <= RACK.u && other);
      if (other) drawServerPreview(ctx, cam, to.rack, server.kind, true);
    }
  }
  if (moving && hover) {
    const from = movableRect(room, moving.item);
    if (from) {
      const target = { ...from, x: Math.round(hover.x - moving.dx), y: Math.round(hover.y - moving.dy) };
      drawFixtureGhost(ctx, cam, target, checkMove(room, moving.item, target.x, target.y) === null);
    }
  }
  picked = picked.filter((m) => movableRect(room, m) !== null); // drop demolished ones
  if (tool.kind === "move") {
    const shift = groupFrom && hover ? { dx: Math.round(hover.x - groupFrom.x), dy: Math.round(hover.y - groupFrom.y) } : { dx: 0, dy: 0 };
    const ok = !groupFrom || checkMoveGroup(room, picked, shift.dx, shift.dy) === null;
    for (const m of picked) {
      const r = movableRect(room, m)!;
      drawFixtureGhost(ctx, cam, { ...r, x: r.x + shift.dx, y: r.y + shift.dy }, ok);
    }
    if (zone && hover) drawZone(ctx, cam, zoneRect(zone, hover));
  }
  if (tool.kind === "cable" && cableFrom) {
    const held = cableFrom;
    const rect = "rack" in held
      ? movableRect(room, { kind: "rack", id: held.rack })
      : held.end === 0 ? room.net : movableRect(room, { kind: "switch", id: held.end });
    if (rect) {
      drawFixtureGhost(ctx, cam, rect, true);
      if (hover) drawCableHint(ctx, cam, rect, hover.x, hover.y);
    }
  } else if (tool.kind !== "cable") cableFrom = null;
  if (hover && !moving && !zone && !groupFrom) drawGhost(ctx, room, cam, tool, hover.x, hover.y, previewTool(state, room, tool, hover.x, hover.y));

  uiTimer += dt;
  if (uiTimer >= 0.2) {
    uiTimer = 0;
    refresh();
  }
  requestAnimationFrame(frame);
}
renderMenu();
requestAnimationFrame(frame);
