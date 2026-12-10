// Response shapes of the wall API (hold_detection openapi.json) and the planner API
// (DeMoSearch-planner planner/api.py). Only the fields this app reads are typed.

export type JobState = "queued" | "running" | "succeeded" | "failed";
export type ResultSource = "inference" | "replay";

export interface AcceptedJob {
  id: string;
  mode: "2d" | "3d";
  status: "queued";
  status_url: string;
}

export interface Hold2D {
  id: string;
  position: [number, number] | null;
  observation_ids: string[];
  object_kind?: "hold" | "volume" | null;
  hold_type?: string | null;
  mean_color?: [number, number, number] | null;
}

export interface Observation {
  id: string;
  bbox_xyxy: [number, number, number, number] | null;
}

export interface Scene {
  schema_version: string;
  analysis_mode: "2d" | "3d";
  units: string | null;
  up_axis: string | null;
  holds: Hold2D[];
  observations: Observation[];
  [key: string]: unknown;
}

export interface AnalysisStatus {
  id: string;
  mode: "2d" | "3d";
  status: JobState;
  error?: string;
  scene?: Scene;
  image?: { width: number; height: number; gravity_available?: boolean | null } | null;
  image_url?: string | null;
  glb_url?: string | null;
  result_source?: ResultSource;
  frontal_analysis_id?: string | null;
}

export interface HoldLink {
  frontal_hold_id: string;
  hold_id: string;
  method: "box" | "projection";
  iou: number | null;
}

export interface FrontalPlannerInput {
  scene: { holds: { id: string; position: number[]; wall_normal?: number[] | null }[]; [key: string]: unknown };
  hold_map: HoldLink[];
  unmatched_frontal_hold_ids: string[];
  calibration: { scale_source: string; up_source: string };
  result_source: ResultSource;
}

export type Limb = "LH" | "RH" | "LF" | "RF";
export type Vec3 = [number, number, number];

/** A limb's hold in beta.json 1.1: a 3D hold ID or a smear ID (a key of smear_spots), and how it is held. */
export interface Contact {
  hold_id: string;
  kind: "hand" | "toe" | "heel" | "smear" | string;
}

/** Every limb's contact; null when the limb is free (a flag, cut feet, a hand off after a dyno). */
export type Contacts = Record<Limb, Contact | null>;

/** An optimized pose: named joints in metres, in the planner scene's frame, which is also wall.glb's frame. */
export interface Pose {
  joints: Record<string, Vec3>;
  com?: Vec3;
}

export interface Move {
  index: number;
  limbs: Limb[];
  from_holds?: string[];
  to_hold: string | null;
  to_hold_short?: string | null;
  contact: "hand" | "toe" | "heel" | "smear" | null | string;
  move_type: string;
  labels: string[];
  cost?: { total?: number };
  state_after?: string;
  /** Every limb's hold after the move (beta.json 1.1). Older betas and the mock planner leave it out. */
  contacts_after?: Contacts;
  /** The pose halfway through the move, or null for move types without one. */
  mid_pose?: Pose | null;
  end_pose?: Pose | null;
  /** Dynamic moves only: com_arc is the centre of mass path, 15 points. */
  dynamic?: { com_arc?: Vec3[]; [key: string]: unknown } | null;
}

export interface BetaPath {
  rank: number;
  total_cost: number;
  n_moves: number;
  start: { state: string; cost?: number; contacts?: Contacts; pose?: Pose };
  moves: Move[];
}

export interface Beta {
  route?: string;
  search: { message?: string; [key: string]: unknown };
  smear_spots: Record<string, number[]>;
  betas: BetaPath[];
  best_partial?: BetaPath;
  hold_warnings?: Record<string, string[]>;
  /** Pairs of joint names to connect with lines (the bones). */
  stick_figure_segments?: [string, string][];
  /** The factor the planner scaled the scene by internally. Positions in the beta are already back in the scene's frame. */
  scene_scale?: number;
}

export type PlanState = "queued" | "running" | "succeeded" | "no_route" | "failed";

export interface PlanStatus {
  id: string;
  status: PlanState;
  status_url: string;
  beta?: Beta;
  error?: string;
}

export interface BodyProfile {
  name?: string;
  height_m: number;
  arm_span_m: number;
  leg_length_m: number;
  weight_kg: number;
  sex: "male" | "female";
}
