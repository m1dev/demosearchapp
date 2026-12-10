// Tests for reading the planner's beta: where each limb is at every step (scene.ts) and the 3D
// climber helpers (pose3d.ts).
import { describe, expect, it } from "vitest";
import { limbHoldsPerStep } from "../src/scene";
import { boneLimb, contactPoints, lerpJoints, moveCaption, poseKeyframes, routeCamera } from "../src/pose3d";
import type { BetaPath, Contacts, Move, Vec3 } from "../src/types";

/**
 * Build contacts from hold IDs; a "smear(" ID becomes a smear, null a free limb.
 *
 * @param lh - Left hand hold.
 * @param rh - Right hand hold.
 * @param lf - Left foot hold.
 * @param rf - Right foot hold.
 * @returns The contacts in beta.json 1.1 form.
 */
function contacts(lh: string | null, rh: string | null, lf: string | null, rf: string | null): Contacts {
  const c = (id: string | null, hand: boolean) => (id ? { hold_id: id, kind: id.startsWith("smear(") ? "smear" : hand ? "hand" : "toe" } : null);
  return { LH: c(lh, true), RH: c(rh, true), LF: c(lf, false), RF: c(rf, false) };
}

/**
 * A pose whose every joint sits at one point, enough for keyframe and blend tests.
 *
 * @param x - The x coordinate of every joint.
 * @returns The pose.
 */
const pose = (x: number) => ({ joints: { pelvis: [x, 1, 0] as Vec3, neck: [x, 1.5, 0] as Vec3 } });

/**
 * One planner move with the fields these tests read.
 *
 * @param fields - The move's fields; index, limbs, to_hold and move_type are required.
 * @returns The move.
 */
const move = (fields: Partial<Move> & Pick<Move, "index" | "limbs" | "to_hold" | "move_type">): Move => ({ contact: null, labels: [], ...fields });

// Wall C blue, as planned on 2026-12-08: a foot move, then a double dyno that cuts both feet loose.
const blue: BetaPath = {
  rank: 1, total_cost: 73.9, n_moves: 3,
  start: { state: "LH 8c3f3e RH 1f0fc9 LF b11cfc RF s+1.05,0.31(smear)", contacts: contacts("h_start1", "h_start2", "h_foot", "smear(+1.05,-1.05)"), pose: pose(0) },
  moves: [
    move({ index: 1, limbs: ["RF"], to_hold: "h_foot", move_type: "foot", contacts_after: contacts("h_start1", "h_start2", "h_foot", "h_foot"), mid_pose: pose(1), end_pose: pose(2) }),
    move({ index: 2, limbs: ["LH", "RH"], to_hold: "h_ring", move_type: "double_dyno", labels: ["cut feet", "dyno"],
      contacts_after: contacts("h_ring", "h_ring", null, null), mid_pose: null, end_pose: pose(3), dynamic: { com_arc: [[0, 1, 0], [0, 2, 0]] } }),
    move({ index: 3, limbs: ["LF"], to_hold: "h_high", move_type: "foot", contacts_after: contacts("h_ring", "h_ring", "h_high", null), end_pose: pose(4) }),
  ],
};

describe("limbHoldsPerStep", () => {
  it("follows the planner's contacts, so feet come off after a cut-feet dyno", () => {
    const steps = limbHoldsPerStep(blue, [], []);
    expect(steps).toHaveLength(4);
    expect(steps[0]).toEqual({ LH: "h_start1", RH: "h_start2", LF: "h_foot", RF: "smear(+1.05,-1.05)" });
    expect(steps[2]).toEqual({ LH: "h_ring", RH: "h_ring", LF: null, RF: null });
    // The right foot stays off: the old to_hold-only logic kept it on h_foot.
    expect(steps[3]).toEqual({ LH: "h_ring", RH: "h_ring", LF: "h_high", RF: null });
  });

  it("falls back to start.state and to_hold for betas without contacts (mock planner)", () => {
    const old: BetaPath = {
      rank: 1, total_cost: 1, n_moves: 1, start: { state: "LH 005 RH 005 LF 002 RF --" },
      moves: [move({ index: 1, limbs: ["RH"], to_hold: "r.009", move_type: "static" })],
    };
    const steps = limbHoldsPerStep(old, ["r.005", "r.002", "r.009"], []);
    expect(steps[0]).toEqual({ LH: "r.005", RH: "r.005", LF: "r.002", RF: null });
    expect(steps[1]).toEqual({ LH: "r.005", RH: "r.009", LF: "r.002", RF: null });
  });

  it("falls back to the picked start holds when start.state cannot be read", () => {
    const old: BetaPath = { rank: 1, total_cost: 1, n_moves: 0, start: { state: "LH abc RH s+1,2(smear)" }, moves: [] };
    expect(limbHoldsPerStep(old, ["x.001"], ["s1", "s2"])[0]).toEqual({ LH: "s1", RH: "s2", LF: null, RF: null });
  });
});

describe("3D climber", () => {
  it("steps through the start, then each move's in-between and end poses", () => {
    const frames = poseKeyframes(blue).map((keys) => keys.map((j) => j.pelvis[0]));
    expect(frames).toEqual([[0], [1, 2], [3], [4]]);
  });

  it("has no keyframes for a beta without poses", () => {
    expect(poseKeyframes({ ...blue, start: { state: "" } })).toEqual([]);
  });

  it("blends poses joint by joint", () => {
    expect(lerpJoints(pose(0).joints, pose(2).joints, 0.25).pelvis).toEqual([0.5, 1, 0]);
  });

  it("colours bones by limb, and side-joining bones as torso", () => {
    expect(boneLimb("l_elbow", "l_wrist")).toBe("LH");
    expect(boneLimb("r_knee", "r_ankle")).toBe("RF");
    expect(boneLimb("l_hip", "l_knee")).toBe("LF");
    expect(boneLimb("neck", "r_shoulder")).toBe("torso");
    expect(boneLimb("pelvis", "l_hip")).toBe("torso");
  });

  it("places contacts at hold positions and smear spots, unscaled", () => {
    const holds = new Map<string, Vec3>([["h_start1", [1, 2, 3]], ["h_foot", [0, 0.4, 0]]]);
    const points = contactPoints(blue.start.contacts, holds, { "smear(+1.05,-1.05)": [1.05, -1.05, 0.2] });
    expect(points).toEqual([
      { limb: "LH", position: [1, 2, 3], kind: "hand" },
      { limb: "LF", position: [0, 0.4, 0], kind: "toe" },
      { limb: "RF", position: [1.05, -1.05, 0.2], kind: "smear" },
    ]);
  });

  it("puts the camera 3.5 m in front of the route along the level wall normal", () => {
    const view = routeCamera([{ position: [0, 1, 0], wall_normal: [0, 0.6, 0.8] }, { position: [2, 3, 0], wall_normal: [0, -0.6, 0.8] }]);
    expect(view?.target).toEqual([1, 2, 0]);
    expect(view?.position[0]).toBeCloseTo(1);
    expect(view?.position[1]).toBeCloseTo(2);
    expect(view?.position[2]).toBeCloseTo(3.5);
  });

  it("names moves in climbers' words", () => {
    expect(moveCaption(blue.moves[1])).toBe("Both hands · double dyno · cut feet");
    expect(moveCaption(blue.moves[0])).toBe("Right foot · foot move");
  });
});
