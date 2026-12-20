// Where a game is kept: a file on the player's computer, written in place with the File System Access API
// (Chrome, Edge); elsewhere (Firefox) saving downloads a copy. The pickers are
// not in TypeScript's DOM types yet.
type Handle = FileSystemFileHandle & {
  requestPermission?(o: { mode: "readwrite" }): Promise<PermissionState>;
};
interface Pickers {
  showSaveFilePicker?(o: object): Promise<Handle>;
  showOpenFilePicker?(o: object): Promise<Handle[]>;
}
const pickers = window as unknown as Pickers;
const TYPES = [{ description: "uptime", accept: { "application/json": [".json"] } }];

export function downloadSave(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "uptime.json";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// A plain file field, for browsers without the pickers.
function uploadFile(): Promise<File | null> {
  return new Promise((done) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => done(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => done(null));
    input.click();
  });
}

export const filesSupported = (): boolean => !!pickers.showSaveFilePicker && !!pickers.showOpenFilePicker;

let handle: Handle | null = null;
let queue: Promise<unknown> = Promise.resolve();

export const fileName = (): string | null => handle?.name ?? null;
export const forgetFile = (): void => {
  handle = null;
};

// Asks where to save. False if the player cancels.
export async function chooseSaveFile(): Promise<boolean> {
  try {
    handle = await pickers.showSaveFilePicker!({ suggestedName: "uptime.json", types: TYPES });
    return true;
  } catch {
    return false;
  }
}

// Asks for a save to open; its text, or null if the player cancels. The file is
// only kept for later saves once `keep` is called, when its content is valid.
export async function chooseLoadFile(): Promise<{ text: string; keep(): void } | null> {
  try {
    if (!filesSupported()) {
      const file = await uploadFile();
      return file && { text: await file.text(), keep() {} };
    }
    const [picked] = await pickers.showOpenFilePicker!({ types: TYPES });
    // asked now, while the click still counts, so autosave can write later
    await picked!.requestPermission?.({ mode: "readwrite" }).catch(() => {});
    const text = await (await picked!.getFile()).text();
    return {
      text,
      keep() {
        handle = picked!;
      },
    };
  } catch {
    return null;
  }
}

// Writes to the current file, one write at a time. False without a file or if writing fails.
export function writeSave(text: string): Promise<boolean> {
  const target = handle;
  const done = queue.then(async () => {
    if (!target) return false;
    try {
      const out = await target.createWritable();
      await out.write(text);
      await out.close();
      return true;
    } catch {
      return false;
    }
  });
  queue = done;
  return done;
}

// Where files cannot be rewritten, the game lives in the browser itself: saving
// updates it there, and a file is only made when the player exports one.
const SLOT = "uptime.save";
export function storeSave(text: string): boolean {
  try {
    localStorage.setItem(SLOT, text);
    return true;
  } catch {
    return false; // storage full or blocked
  }
}
export const storedSave = (): string | null => {
  try {
    return localStorage.getItem(SLOT);
  } catch {
    return null;
  }
};
