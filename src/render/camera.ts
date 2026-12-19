import type { Room } from "../sim/state";

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

// Pixels between two floor dots at zoom 1.
export const DOT = 20;
const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2.5;
const MARGIN = 40;
const KEEP = 80; // pixels of the room that always stay on screen

export function fitCamera(viewW: number, viewH: number, room: Room): Camera {
  const zoom = clampZoom(Math.min((viewW - 2 * MARGIN) / (room.w * DOT), (viewH - 2 * MARGIN) / (room.h * DOT)));
  return {
    x: (viewW - room.w * DOT * zoom) / 2,
    y: (viewH - room.h * DOT * zoom) / 2,
    zoom,
  };
}

// First view of a game: close enough to read a rack, centred on the network box;
// the whole room when it already fits at that zoom.
export const START_ZOOM = 0.9;
export function startCamera(viewW: number, viewH: number, room: Room): Camera {
  const fit = fitCamera(viewW, viewH, room);
  if (fit.zoom >= START_ZOOM) return fit;
  const zoom = START_ZOOM;
  const midX = (room.net.x + room.net.w / 2) * DOT * zoom;
  const midY = (room.net.y + room.net.h / 2) * DOT * zoom;
  return clampCamera({ x: viewW / 2 - midX, y: viewH / 2 - midY, zoom }, viewW, viewH, room);
}

// Keeps part of the room on screen on each axis, so the player can never drag it out of sight.
export function clampCamera(cam: Camera, viewW: number, viewH: number, room: Room): Camera {
  const ds = DOT * cam.zoom;
  const x = Math.min(viewW - KEEP, Math.max(KEEP - room.w * ds, cam.x));
  const y = Math.min(viewH - KEEP, Math.max(KEEP - room.h * ds, cam.y));
  return x === cam.x && y === cam.y ? cam : { x, y, zoom: cam.zoom };
}

// Floor position (in dots) to screen pixels.
export function toScreen(cam: Camera, wx: number, wy: number): [number, number] {
  return [cam.x + wx * DOT * cam.zoom, cam.y + wy * DOT * cam.zoom];
}

// Screen pixels to floor position, in dots (fractional).
export function toWorld(cam: Camera, sx: number, sy: number): [number, number] {
  return [(sx - cam.x) / (DOT * cam.zoom), (sy - cam.y) / (DOT * cam.zoom)];
}

export function zoomAt(cam: Camera, sx: number, sy: number, factor: number): Camera {
  const zoom = clampZoom(cam.zoom * factor);
  const r = zoom / cam.zoom;
  return { x: sx - (sx - cam.x) * r, y: sy - (sy - cam.y) * r, zoom };
}

// Zoom factor for one wheel event, proportional to the gesture: a trackpad
// sends many tiny ones, a mouse notch one big one. Pinch (ctrl + wheel) deltas
// are far smaller than scroll ones, hence their own rate.
export function wheelFactor(deltaY: number, pinch: boolean): number {
  const max = pinch ? 10 : 60;
  const d = Math.max(-max, Math.min(max, deltaY));
  return Math.exp(-d * (pinch ? 0.01 : 0.0016));
}

// The camera moved so that a spot of the floor (in dots) sits in the middle of the view.
export function centerOn(cam: Camera, viewW: number, viewH: number, wx: number, wy: number): Camera {
  return { x: viewW / 2 - wx * DOT * cam.zoom, y: viewH / 2 - wy * DOT * cam.zoom, zoom: cam.zoom };
}

export function pan(cam: Camera, dx: number, dy: number): Camera {
  return { x: cam.x + dx, y: cam.y + dy, zoom: cam.zoom };
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}
