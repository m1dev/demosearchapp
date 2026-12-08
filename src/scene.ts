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

export const LIMB_COLORS: Record<Limb, string> = { LH: "#2563eb", RH: "#dc2626", LF: "#16a34a", RF: "#d97706" };
export const LIMB_NAMES: Record<Limb, string> = { LH: "Left hand", RH: "Right hand", LF: "Left foot", RF: "Right foot" };

export function moveTargetLabel(move: BetaPath["moves"][number], smears: Record<string, number[]>): string {
  if (move.to_hold === null) return "off the wall (foot off)";
  if (move.to_hold in smears) return "smear";
  return move.to_hold_short ?? shortId(move.to_hold);
}
