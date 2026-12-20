import { fmtClock, getLang, t, type Lang } from "../i18n";
import { el } from "./dom";
import { showGuide } from "./guide";

export interface MenuView {
  over: "cash" | "reputation" | null;
  canResume: boolean;
  canSave: boolean;
  files: boolean; // the browser can rewrite a file by itself
  file: string | null;
  fileAt: number | null; // game minute last written to a file
  minute: number;
  error: "load" | "save" | null;
  justSaved: boolean;
  confirming: "new" | "load" | null; // that button now means "abandon and go on"
  stored: boolean; // a game kept in this browser can be resumed
}

export interface MenuActions {
  resume(): void;
  tutorial(): void;
  newGame(): void;
  load(): void;
  save(): void;
  exportFile(): void;
  continueStored(): void;
  lang(l: Lang): void;
}

// The menu over the game; `null` closes it.
export function showMenu(view: MenuView | null, on: MenuActions): void {
  document.getElementById("menu")?.remove();
  if (!view) return;
  const back = el("div");
  back.id = "menu";
  const box = el("div", "menubox");
  box.append(el("h1", "hi", "uptime"));
  if (view.over) {
    box.append(
      el("h2", "alert", t("menu.over")),
      el("p", "", t(`menu.over.${view.over}`)),
      el("p", "dim", `${t("menu.reached")} ${fmtClock(view.minute)}`),
    );
  }
  const button = (label: string, run: () => void) => {
    const b = el("button", "", label);
    b.type = "button";
    b.addEventListener("click", run);
    box.append(b);
  };
  if (view.canResume) button(t("menu.resume"), on.resume);
  if (view.stored) button(t("menu.continue"), on.continueStored);
  button(t(view.confirming === "new" ? "menu.confirm" : "menu.new"), on.newGame);
  button(t(view.confirming === "load" ? "menu.confirm" : "menu.load"), on.load);
  if (view.canSave) button(t(view.files ? "menu.save" : "menu.saveBrowser"), on.save);
  if (view.canSave && !view.files) button(t("menu.export"), on.exportFile);
  if (view.canResume) button(t("menu.tutorial"), on.tutorial);
  button(t("menu.guide"), showGuide);

  if (view.confirming) box.append(el("p", "heat", t("menu.discard")));

  box.append(el("p", "dim", t(view.files ? "menu.auto" : "menu.autoBrowser")));
  if (view.fileAt !== null) {
    box.append(el("p", "dim", `${view.file ?? t("menu.inBrowser")} · ${t("menu.savedAt")} ${fmtClock(view.fileAt)}`));
  }
  if (view.justSaved) box.append(el("p", "cold saved-ok", `✓ ${t(view.files ? "menu.savedFile" : "menu.savedBrowser")}`));
  if (view.error) box.append(el("p", "alert", t(`menu.error.${view.error}`)));

  const langs = el("div", "langs");
  for (const l of ["fr", "en"] as const) {
    const b = el("button", l === getLang() ? "on" : "", l);
    b.type = "button";
    b.addEventListener("click", () => on.lang(l));
    langs.append(b);
  }
  box.append(langs);
  back.append(box);
  document.body.append(back);
}
