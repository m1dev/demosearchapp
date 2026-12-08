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
  scene: { holds: { id: string; position: number[] }[]; [key: string]: unknown };
  hold_map: HoldLink[];
  unmatched_frontal_hold_ids: string[];
  calibration: { scale_source: string; up_source: string };
  result_source: ResultSource;
}

export type Limb = "LH" | "RH" | "LF" | "RF";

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
}

export interface BetaPath {
  rank: number;
  total_cost: number;
  n_moves: number;
  start: { state: string; cost?: number };
  moves: Move[];
}

export interface Beta {
  route?: string;
  search: { message?: string; [key: string]: unknown };
  smear_spots: Record<string, number[]>;
  betas: BetaPath[];
  best_partial?: BetaPath;
  hold_warnings?: Record<string, string[]>;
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
