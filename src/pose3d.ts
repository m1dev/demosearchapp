// Pure helpers for the 3D climber on the wall: which poses to step through, how to blend them,
// which colour each bone gets, where each limb's hold is, where to put the camera and how to name a
// move. No three.js here, so these are unit-tested. All positions are in the planner scene's frame,
// which is wall.glb's frame (metres, Y up): nothing is rescaled, scene_scale included.
import type { BetaPath, Contacts, Limb, Move, Vec3 } from "./types";

/** Joint name → position. */
export type Joints = Record<string, Vec3>;

/**
 * The poses to show for each step: the start pose, then for every move its in-between pose (when
 * the planner gives one, the moving limb in the air) and its end pose.
 *
 * @param path - The beta (`betas[0]` or `best_partial`).
 * @returns Keyframes per step (index 0 is the start), or an empty list when the beta has no poses
 *   (the mock planner and betas older than format 1.1).
 */
export function poseKeyframes(path: BetaPath): Joints[][] {
  if (!path.start.pose) return [];
  const steps: Joints[][] = [[path.start.pose.joints]];
  let last = path.start.pose.joints;
  for (const move of path.moves) {
    const keys = [move.mid_pose?.joints, move.end_pose?.joints].filter((j): j is Joints => !!j);
    if (!keys.length) keys.push(last);
    last = keys[keys.length - 1];
    steps.push(keys);
  }
  return steps;
}

/**
 * Blend two poses joint by joint in a straight line. Bones stretch a little in between, which is
 * fine for a short animation.
 *
 * @param a - The pose at t = 0.
 * @param b - The pose at t = 1.
 * @param t - The blend fraction, 0 to 1.
 * @returns The blended pose, with the joints both poses have.
 */
export function lerpJoints(a: Joints, b: Joints, t: number): Joints {
  const out: Joints = {};
  for (const name of Object.keys(b)) {
    const p = a[name], q = b[name];
    out[name] = p ? [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t] : q;
  }
  return out;
}

const LEG_JOINT = /^[lr]_(hip|knee|ankle|heel|toe)$/;

/**
 * The limb a bone belongs to, for its colour: both ends on the same side and in an arm or a leg.
 * Bones that join the sides or the spine (neck to shoulder, pelvis to hip) belong to the torso.
 *
 * @param a - One joint name of the bone, e.g. "l_elbow".
 * @param b - The other joint name, e.g. "l_wrist".
 * @returns "LH", "RH", "LF", "RF" or "torso".
 */
export function boneLimb(a: string, b: string): Limb | "torso" {
  const side = (joint: string) => (joint.startsWith("l_") ? "L" : joint.startsWith("r_") ? "R" : null);
  const sa = side(a);
  if (!sa || sa !== side(b)) return "torso";
  return `${sa}${LEG_JOINT.test(a) && LEG_JOINT.test(b) ? "F" : "H"}` as Limb;
}

/** A limb's hold at one step, ready to mark in 3D. */
export interface ContactPoint {
  limb: Limb;
  position: Vec3;
  kind: string;
}

/**
 * Where each limb holds on at one step: the hold's scene position, or the smear spot for a foot on the bare wall.
 *
 * @param contacts - The step's contacts (`start.contacts` or `moves[i].contacts_after`), if the beta has them.
 * @param holds - Planner scene hold positions by 3D hold ID.
 * @param smears - `beta.smear_spots`.
 * @returns One point per limb that is on the wall and whose position is known.
 */
export function contactPoints(contacts: Contacts | undefined, holds: Map<string, Vec3>, smears: Record<string, number[]>): ContactPoint[] {
  if (!contacts) return [];
  const out: ContactPoint[] = [];
  for (const limb of ["LH", "RH", "LF", "RF"] as Limb[]) {
    const contact = contacts[limb];
    if (!contact) continue;
    const spot = smears[contact.hold_id];
    const position = spot?.length === 3 ? (spot as Vec3) : holds.get(contact.hold_id);
    if (position) out.push({ limb, position, kind: contact.kind });
  }
  return out;
}

/**
 * The camera for the route, as the planner addendum suggests: aimed at the centre of the route's
 * holds, from about 3.5 m in front of the wall. "In front" is the mean of the holds' wall normals
 * (which point out of the wall, towards the climber) with the vertical part removed.
 *
 * @param holds - The route's holds from the planner scene, with `position` and `wall_normal`.
 * @param distance - Metres from the route centre to the camera.
 * @returns The camera target and position, or null without positions or normals.
 */
export function routeCamera(holds: { position: number[]; wall_normal?: number[] | null }[], distance = 3.5): { target: Vec3; position: Vec3 } | null {
  const placed = holds.filter((h) => h.position?.length === 3);
  const normals = placed.map((h) => h.wall_normal).filter((n): n is number[] => !!n && n.length === 3);
  if (!placed.length || !normals.length) return null;
  const mean = (rows: number[][], i: number) => rows.reduce((s, r) => s + r[i], 0) / rows.length;
  const target: Vec3 = [mean(placed.map((h) => h.position), 0), mean(placed.map((h) => h.position), 1), mean(placed.map((h) => h.position), 2)];
  const nx = mean(normals, 0), nz = mean(normals, 2), length = Math.hypot(nx, nz);
  if (length < 1e-6) return null;
  return { target, position: [target[0] + (nx / length) * distance, target[1], target[2] + (nz / length) * distance] };
}

const LIMB_WORDS: Record<Limb, string> = { LH: "Left hand", RH: "Right hand", LF: "Left foot", RF: "Right foot" };
const MOVE_WORDS: Record<string, string> = {
  static: "reach", match: "match", foot: "foot move", heel: "heel hook", smear: "smear", foot_off: "foot off",
  cut_feet: "cut feet", deadpoint: "deadpoint", dyno: "dyno", dyno_cut: "dyno, feet cut", full_dyno: "dyno, one hand",
  double_dyno: "double dyno",
};

/**
 * A short caption for one planner move, such as "Left foot · foot move · high step".
 *
 * @param move - The planner move.
 * @returns The limbs, the move type in climbers' words, and the technique labels.
 */
export function moveCaption(move: Move): string {
  const who = move.limbs.length === 2 && move.limbs.every((l) => l.endsWith("H")) ? "Both hands"
    : move.limbs.length === 2 && move.limbs.every((l) => l.endsWith("F")) ? "Both feet"
    : move.limbs.map((l) => LIMB_WORDS[l]).join(" and ");
  const kind = MOVE_WORDS[move.move_type] ?? move.move_type.replace(/_/g, " ");
  const labels = move.labels.filter((label) => !kind.includes(label));
  return [who, kind, ...labels].join(" · ");
}
