// Helpers for the wall API's scenes and the planner's beta: hold boxes on the frontal photo,
// 2D↔3D hold links, where each limb is at every step, and plain-language hold descriptions.
import type { AnalysisStatus, BetaPath, HoldLink, Limb } from "./types";

export interface HoldBox {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
  kind: "hold" | "volume";
  color: [number, number, number] | null;
}

/** Boxes of the 2D holds in prepared-image pixels, largest first so small holds sit on top. */
export function holdBoxes(analysis: AnalysisStatus): HoldBox[] {
  const scene = analysis.scene!;
  const { width, height } = analysis.image!;
  const observations = new Map(scene.observations.map((o) => [o.id, o]));
  const boxes: HoldBox[] = [];
  for (const hold of scene.holds) {
    const box = observations.get(hold.observation_ids?.[0] ?? "")?.bbox_xyxy;
    let x1: number, y1: number, x2: number, y2: number;
    if (box) [x1, y1, x2, y2] = box;
    else if (hold.position) {
      // No box: draw a small square around the centre.
      const [px, py] = [hold.position[0] * width, hold.position[1] * height];
      [x1, y1, x2, y2] = [px - 12, py - 12, px + 12, py + 12];
    } else continue;
    const center = hold.position ? [hold.position[0] * width, hold.position[1] * height] : [(x1 + x2) / 2, (y1 + y2) / 2];
    boxes.push({
      id: hold.id, x1, y1, x2, y2, cx: center[0], cy: center[1],
      kind: hold.object_kind === "volume" ? "volume" : "hold",
      color: hold.mean_color ?? null,
    });
  }
  return boxes.sort((a, b) => (b.x2 - b.x1) * (b.y2 - b.y1) - (a.x2 - a.x1) * (a.y2 - a.y1));
}

/** Rough perceptual distance between two RGB colours (redmean). */
export function colorDistance(a: [number, number, number], b: [number, number, number]): number {
  const rm = (a[0] + b[0]) / 2;
  const [dr, dg, db] = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db) / 3;
}

/** 3D hold ID → 2D hold ID. Several 2D holds can match one 3D hold; keep the first. */
export function reverseHoldMap(map: HoldLink[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const link of map) if (!out.has(link.hold_id)) out.set(link.hold_id, link.frontal_hold_id);
  return out;
}

/** The planner's short hold label: the part after the last dot, else the last 6 characters. */
export const shortId = (id: string) => (id.includes(".") ? id.split(".").pop()! : id.slice(-6));

/**
 * Parse the start state ("LH 005 RH 005 LF 002 RF 001") into 3D hold IDs, when every short label
 * maps to exactly one hold of the planner scene. Returns null otherwise; the caller then shows only
 * the start holds the climber picked.
 */
export function parseStartState(state: string, sceneHoldIds: string[]): Partial<Record<Limb, string | null>> | null {
  const byShort = new Map<string, string[]>();
  for (const id of sceneHoldIds) byShort.set(shortId(id), [...(byShort.get(shortId(id)) ?? []), id]);
  const tokens = state.trim().split(/\s+/);
  const out: Partial<Record<Limb, string | null>> = {};
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const limb = tokens[i] as Limb;
    if (!["LH", "RH", "LF", "RF"].includes(limb)) return null;
    const label = tokens[i + 1];
    if (label === "--" || label === "-" || label === "None") {
      out[limb] = null;
      continue;
    }
    const ids = byShort.get(label) ?? [];
    if (ids.length !== 1) return null;
    out[limb] = ids[0];
  }
  return out;
}

/** Each limb's hold: a 3D hold ID, a smear ID (a key of beta.smear_spots), or null when the limb is free. */
export type LimbHolds = Record<Limb, string | null>;

/**
 * Where every limb is at the start and after each move.
 *
 * Reads the planner's `start.contacts` and `moves[].contacts_after` (beta.json 1.1), which also say
 * when a limb lets go: both feet after a cut-feet dyno, a foot that flags, a hand after a dyno.
 * Betas without them (older files, the mock planner) fall back to `start.state`, else to the
 * climber's picked start holds, and then move only the limbs each move names to its `to_hold`.
 *
 * @param path - The beta to read (`betas[0]` or `best_partial`).
 * @param sceneHoldIds - The planner scene's hold IDs, used to parse `start.state` in the fallback.
 * @param pickedStarts - The 3D IDs of the climber's start holds, in the order they were picked.
 * @returns One entry for the start, then one per move.
 */
export function limbHoldsPerStep(path: BetaPath, sceneHoldIds: string[], pickedStarts: (string | null)[]): LimbHolds[] {
  const fromContacts = (contacts: NonNullable<BetaPath["start"]["contacts"]>): LimbHolds => ({
    LH: contacts.LH?.hold_id ?? null, RH: contacts.RH?.hold_id ?? null, LF: contacts.LF?.hold_id ?? null, RF: contacts.RF?.hold_id ?? null,
  });
  let current: LimbHolds;
  if (path.start.contacts) current = fromContacts(path.start.contacts);
  else {
    const parsed = parseStartState(path.start.state, sceneHoldIds);
    current = parsed
      ? { LH: parsed.LH ?? null, RH: parsed.RH ?? null, LF: parsed.LF ?? null, RF: parsed.RF ?? null }
      : { LH: pickedStarts[0] ?? null, RH: pickedStarts[1] ?? pickedStarts[0] ?? null, LF: null, RF: null };
  }
  const steps: LimbHolds[] = [current];
  for (const move of path.moves) {
    if (move.contacts_after) current = fromContacts(move.contacts_after);
    else {
      current = { ...current };
      for (const limb of move.limbs) current[limb] = move.to_hold;
    }
    steps.push(current);
  }
  return steps;
}

export const LIMB_COLORS: Record<Limb, string> = { LH: "#2563eb", RH: "#dc2626", LF: "#16a34a", RF: "#d97706" };
export const LIMB_NAMES: Record<Limb, string> = { LH: "Left hand", RH: "Right hand", LF: "Left foot", RF: "Right foot" };

export function moveTargetLabel(move: BetaPath["moves"][number], smears: Record<string, number[]>): string {
  if (move.to_hold === null) return "off the wall";
  if (move.to_hold in smears) return "smear";
  return move.to_hold_short ?? shortId(move.to_hold);
}

/** A plain colour name for a hold's mean RGB, for sentences like "the small yellow foot chip". */
export function colourName(rgb: [number, number, number] | null | undefined): string | null {
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const sat = max === 0 ? 0 : d / max;
  if (max < 0.22) return "black";
  if (sat < 0.18) return max > 0.78 ? "white" : "grey";
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 340) return max > 0.75 && sat < 0.5 ? "pink" : "red";
  if (h < 40) return max < 0.6 ? "brown" : "orange";
  if (h < 70) return "yellow";
  if (h < 165) return "green";
  if (h < 195) return "teal";
  if (h < 255) return "blue";
  if (h < 290) return "purple";
  return "pink";
}

/** The most common colour name among some holds, for "Yellow · 11 holds". */
export function routeColour(boxes: HoldBox[]): string | null {
  const counts = new Map<string, number>();
  for (const b of boxes) {
    const n = colourName(b.color);
    if (n) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0];
  return best && best[1] * 2 > boxes.length ? best[0] : null;
}

/** "the small yellow foot chip at the bottom": a hold described against the rest of the route. */
export function describeHold(hold: HoldBox, route: HoldBox[]): string {
  const areas = route.map((b) => (b.x2 - b.x1) * (b.y2 - b.y1)).sort((a, b) => a - b);
  const median = areas[Math.floor(areas.length / 2)] || 1;
  const small = (hold.x2 - hold.x1) * (hold.y2 - hold.y1) < median * 0.5;
  const colour = colourName(hold.color);
  const ys = route.map((b) => b.cy), xs = route.map((b) => b.cx);
  const [y0, y1, x0, x1] = [Math.min(...ys), Math.max(...ys), Math.min(...xs), Math.max(...xs)];
  const fy = (hold.cy - y0) / Math.max(1, y1 - y0), fx = (hold.cx - x0) / Math.max(1, x1 - x0);
  const where = fy > 0.75 ? "at the bottom" : fy < 0.25 ? "at the top" : fx < 0.3 ? "on the left" : fx > 0.7 ? "on the right" : "in the middle";
  const noun = hold.kind === "volume" ? "volume" : small ? "foot chip" : "hold";
  return ["the", small && hold.kind !== "volume" ? "small" : null, colour, noun, where].filter(Boolean).join(" ");
}
