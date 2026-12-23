/**
 * Saving a route. Once the climber's picks are linked to the 3D wall, the server collects the 2D
 * analysis, the prepared frontal photo, the mesh and the route JSON from the wall API into the
 * build folder of the route's upload session (where the browser has put the original photos),
 * checks the route JSON with the planner's own check, writes the metadata and commits the build as
 * a stored route. Until the commit nothing is visible in the library, so any failure leaves no
 * partial route.
 */
import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { readFile } from "node:fs/promises";
import { LibraryError, ROUTE_FORMAT, ROUTE_ID, type CodeVersion, type RouteLibrary, type RouteRecord } from "./store.ts";
import type { RouteCheck } from "./tools.ts";
import { zonedIso } from "../../src/routeTime.ts";

/** The body of POST /library/uploads/{session}/save. */
export interface SaveRequest {
  name: string;
  grade: string | null;
  color: string | null;
  gym: string | null;
  wall: string | null;
  uploaded_by: string | null;
  analysis_2d_id: string;
  analysis_3d_id: string;
  /** The picks on the frontal photo, as sent to frontal-planner-input (2D hold IDs). */
  selection: { hold_ids: string[]; start_hold_ids: string[]; top_hold_id: string };
  /** The original names of the close-ups that went to the 3D job. */
  sent_closeups: string[];
  /** A route saved earlier in the same session, replaced by this one (the climber changed the picks). */
  replaces: string | null;
}

/** The calls the save makes to the wall API. */
export interface WallApi {
  /** GET a JSON resource. */
  getJson(path: string): Promise<unknown>;
  /** POST JSON and read the JSON answer. */
  postJson(path: string, body: unknown): Promise<unknown>;
  /** GET a file as a stream. */
  download(path: string): Promise<Readable>;
}

/** Everything a save needs from outside the library. */
export interface SaveDeps {
  wallApi: WallApi;
  /** The planner's route check. */
  checkRoute: (route: unknown) => Promise<RouteCheck>;
  /** Writes a JPEG thumbnail of a box of a photo. */
  thumbnail: (source: string, target: string, box: [number, number, number, number]) => Promise<void>;
  /** The code versions of the mesh-processing and planner checkouts. */
  versions: () => Promise<{ meshProcessing: CodeVersion; planner: CodeVersion }>;
  /** The current time (for tests). */
  now?: () => Date;
}

interface Analysis2d {
  id: string;
  mode: string;
  status: string;
  scene?: { holds: { id: string; observation_ids?: string[] }[]; observations: { id: string; bbox_xyxy?: number[] | null }[] };
  image?: { width: number; height: number } | null;
}

interface Linked {
  scene: {
    schema_version: string;
    holds: { id: string; wall_angle_deg?: number | null }[];
    start_hold_ids: string[];
    top_hold_id: string;
    frontal_camera?: Record<string, unknown> | null;
    wall?: { reconstruction_to_glb?: number[][] | null } | null;
  };
  hold_map: { frontal_hold_id: string; hold_id: string; method: string; iou: number | null }[];
  unmatched_frontal_hold_ids: string[];
  calibration?: { scale_source: string | null; up_source: string | null };
  result_source?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOLD_ID = /^[A-Za-z0-9_.:-]{1,120}$/;

/**
 * Read an optional short text field.
 *
 * @param value - The field's value.
 * @param field - Its name, for the error.
 * @param max - The most characters allowed.
 * @returns The trimmed text, or null when absent or blank.
 * @throws LibraryError 422 for a non-string or too-long value.
 */
function text(value: unknown, field: string, max = 80): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new LibraryError(`${field} must be text.`, 422);
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length > max) throw new LibraryError(`${field} is longer than ${max} characters.`, 422);
  return trimmed || null;
}

/**
 * Read a list of hold IDs.
 *
 * @param value - The field's value.
 * @param field - Its name, for the error.
 * @param min - The fewest IDs allowed.
 * @param max - The most IDs allowed.
 * @returns The IDs.
 * @throws LibraryError 422 for anything else.
 */
function holdIds(value: unknown, field: string, min: number, max: number): string[] {
  if (!Array.isArray(value) || value.length < min || value.length > max || !value.every((v) => typeof v === "string" && HOLD_ID.test(v)))
    throw new LibraryError(`${field} must be a list of ${min} to ${max} hold IDs.`, 422);
  return value as string[];
}

/**
 * Check and normalise the body of a save request.
 *
 * @param body - The parsed JSON body.
 * @returns The request.
 * @throws LibraryError 422 with the first problem found.
 */
export function parseSaveRequest(body: unknown): SaveRequest {
  if (!body || typeof body !== "object") throw new LibraryError("Send the route's details as a JSON object.", 422);
  const b = body as Record<string, unknown>;
  const name = text(b.name, "name");
  if (!name) throw new LibraryError("Give the route a name.", 422);
  for (const field of ["analysis_2d_id", "analysis_3d_id"]) {
    if (typeof b[field] !== "string" || !UUID.test(b[field] as string)) throw new LibraryError(`${field} must be a wall API job ID.`, 422);
  }
  const s = (b.selection ?? {}) as Record<string, unknown>;
  const selection = {
    hold_ids: holdIds(s.hold_ids, "selection.hold_ids", 2, 300),
    start_hold_ids: holdIds(s.start_hold_ids, "selection.start_hold_ids", 1, 2),
    top_hold_id: holdIds([s.top_hold_id], "selection.top_hold_id", 1, 1)[0],
  };
  const sent = b.sent_closeups ?? [];
  if (!Array.isArray(sent) || sent.length > 1000 || !sent.every((n) => typeof n === "string" && n.length <= 255))
    throw new LibraryError("sent_closeups must be a list of file names.", 422);
  const replaces = b.replaces ?? null;
  if (replaces !== null && (typeof replaces !== "string" || !ROUTE_ID.test(replaces))) throw new LibraryError("replaces must be a route ID.", 422);
  return {
    name, grade: text(b.grade, "grade", 20), color: text(b.color, "color", 30), gym: text(b.gym, "gym"), wall: text(b.wall, "wall"),
    uploaded_by: text(b.uploaded_by, "uploaded_by"), analysis_2d_id: b.analysis_2d_id as string, analysis_3d_id: b.analysis_3d_id as string,
    selection, sent_closeups: sent as string[], replaces: replaces as string | null,
  };
}

/**
 * The box of a 2D hold on the prepared photo, from its first observation.
 *
 * @param analysis - The 2D analysis.
 * @param holdId - The 2D hold ID.
 * @returns Left, top, right and bottom in pixels, or null without a box.
 */
function holdBox(analysis: Analysis2d, holdId: string): [number, number, number, number] | null {
  const hold = analysis.scene!.holds.find((h) => h.id === holdId);
  const observation = analysis.scene!.observations.find((o) => o.id === hold?.observation_ids?.[0]);
  const box = observation?.bbox_xyxy;
  return box && box.length === 4 ? [box[0], box[1], box[2], box[3]] : null;
}

/**
 * The thumbnail's box: the picked holds with a margin, widened or heightened to a 4:5 portrait.
 *
 * @param boxes - The picked holds' boxes.
 * @param image - The photo's size.
 * @returns The box in pixels (the thumbnail tool clamps it to the photo).
 */
export function thumbnailBox(boxes: [number, number, number, number][], image: { width: number; height: number }): [number, number, number, number] {
  if (!boxes.length) return [0, 0, image.width, image.height];
  let [x1, y1, x2, y2] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
  const margin = 0.12 * Math.max(x2 - x1, y2 - y1, 100);
  [x1, y1, x2, y2] = [x1 - margin, y1 - margin, x2 + margin, y2 + margin];
  const [cx, cy] = [(x1 + x2) / 2, (y1 + y2) / 2];
  let [w, h] = [x2 - x1, y2 - y1];
  if (w / h < 0.8) w = h * 0.8;
  else h = w / 0.8;
  // Keep the box on the photo where it fits.
  w = Math.min(w, image.width);
  h = Math.min(h, image.height);
  const left = Math.min(Math.max(0, cx - w / 2), image.width - w), top = Math.min(Math.max(0, cy - h / 2), image.height - h);
  return [Math.round(left), Math.round(top), Math.round(left + w), Math.round(top + h)];
}

/**
 * The median of some numbers.
 *
 * @param values - The numbers; non-finite values are ignored.
 * @returns The median rounded to 0.1, or null without values.
 */
function median(values: unknown[]): number | null {
  const v = values.filter((x): x is number => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  return Math.round(m * 10) / 10;
}

/**
 * Save a route from a session whose photos are uploaded, once its 3D job has finished.
 *
 * @param library - The route library.
 * @param sessionId - The upload session with the original frontal photo and close-ups.
 * @param request - The route's details, the wall API job IDs and the picks.
 * @param deps - The wall API, the planner check, thumbnails and code versions.
 * @returns The stored route's record.
 * @throws LibraryError when the photos, analyses or route JSON aren't right; nothing is stored then.
 */
export async function saveRoute(library: RouteLibrary, sessionId: string, request: SaveRequest, deps: SaveDeps): Promise<RouteRecord> {
  const release = await library.beginSave(sessionId);
  try {
    const uploads = await library.uploads(sessionId);
    if (!uploads.frontal) throw new LibraryError("The frontal photo hasn't reached the library yet.", 409);
    const { wallApi } = deps;
    const { analysis_2d_id: id2d, analysis_3d_id: id3d, selection } = request;

    const analysis = (await wallApi.getJson(`/api/v1/analyses/${id2d}`)) as Analysis2d;
    if (analysis.mode !== "2d" || analysis.status !== "succeeded" || !analysis.scene || !analysis.image)
      throw new LibraryError("The 2D analysis of the frontal photo hasn't succeeded.", 422);
    const known = new Set(analysis.scene.holds.map((h) => h.id));
    const strangers = [...selection.hold_ids, ...selection.start_hold_ids, selection.top_hold_id].filter((id) => !known.has(id));
    if (strangers.length) throw new LibraryError(`These picks aren't holds of the frontal photo: ${strangers.join(", ")}.`, 422);

    const linked = (await wallApi.postJson(`/api/v1/analyses/${id3d}/frontal-planner-input`, selection)) as Linked;
    const check = await deps.checkRoute(linked.scene);
    if (!check.ok) throw new LibraryError(`The route JSON didn't pass the planner's check, so it wasn't saved. ${check.error}`, 422);

    await library.writeBuildFile(sessionId, "frontal/prepared.jpg", await wallApi.download(`/api/v1/analyses/${id2d}/image.jpg`));
    await library.writeBuildFile(sessionId, "wall.glb", await wallApi.download(`/api/v1/analyses/${id3d}/wall.glb`));
    await library.writeBuildFile(sessionId, "planner_input.json", JSON.stringify(linked.scene));
    await library.writeBuildFile(sessionId, "link.json", JSON.stringify({
      hold_map: linked.hold_map, unmatched_frontal_hold_ids: linked.unmatched_frontal_hold_ids,
      calibration: linked.calibration ?? null, result_source: linked.result_source ?? null,
    }, null, 1));
    await library.writeBuildFile(sessionId, "frontal/analysis2d.json", JSON.stringify(analysis));

    const to3d = new Map(linked.hold_map.map((m) => [m.frontal_hold_id, m]));
    const starts = new Set(selection.start_hold_ids);
    const picks = selection.hold_ids.map((id) => ({
      frontal_hold_id: id,
      role: id === selection.top_hold_id ? "finish" : starts.has(id) ? "start" : "hold",
      bbox_xyxy: holdBox(analysis, id),
      hold_id: to3d.get(id)?.hold_id ?? null,
      method: to3d.get(id)?.method ?? null,
      iou: to3d.get(id)?.iou ?? null,
    }));
    await library.writeBuildFile(sessionId, "picks.json", JSON.stringify({
      note: "Holds picked on frontal/prepared.jpg; boxes are in its pixels (left, top, right, bottom).",
      image: { width: analysis.image.width, height: analysis.image.height }, holds: picks,
    }, null, 1));

    const sent = new Set(request.sent_closeups);
    await library.writeBuildFile(sessionId, "closeups.json", JSON.stringify({
      note: "Every close-up uploaded with the route; sent_to_3d marks the ones the 3D job used.",
      closeups: uploads.closeups.map((p) => ({ ...p, sent_to_3d: sent.has(p.original) })),
    }, null, 1));

    const prepared = await library.buildPath(sessionId, "frontal/prepared.jpg"), thumb = await library.buildPath(sessionId, "thumb.jpg");
    const boxes = picks.map((p) => p.bbox_xyxy).filter((b): b is [number, number, number, number] => !!b);
    try {
      await deps.thumbnail(prepared, thumb, thumbnailBox(boxes, analysis.image));
    } catch (error) {
      // A thumbnail is not worth losing the route over: fall back to the whole photo.
      console.warn(`[library] thumbnail failed, using the frontal photo: ${(error as Error).message}`);
      await library.writeBuildFile(sessionId, "thumb.jpg", await readFile(prepared));
    }

    const versions = await deps.versions();
    const record: Omit<RouteRecord, "id"> = {
      format: ROUTE_FORMAT,
      name: request.name, grade: request.grade, color: request.color, gym: request.gym, wall: request.wall,
      wall_angle_deg: median(linked.scene.holds.map((h) => h.wall_angle_deg)),
      // Eastern Time with its offset, such as 2026-12-18T18:36:05.644-05:00.
      uploaded_at: zonedIso(deps.now?.() ?? new Date()),
      uploaded_by: request.uploaded_by,
      holds: {
        count: linked.scene.holds.length,
        frontal_hold_ids: selection.hold_ids, start_frontal_hold_ids: selection.start_hold_ids, top_frontal_hold_id: selection.top_hold_id,
        hold_ids: linked.scene.holds.map((h) => h.id), start_hold_ids: linked.scene.start_hold_ids, top_hold_id: linked.scene.top_hold_id,
        unmatched_frontal_hold_ids: linked.unmatched_frontal_hold_ids,
      },
      frontal_camera: linked.scene.frontal_camera ?? null,
      reconstruction_to_glb: linked.scene.wall?.reconstruction_to_glb ?? null,
      calibration: linked.calibration ?? { scale_source: null, up_source: null },
      versions: { route_schema: String(linked.scene.schema_version), mesh_processing: versions.meshProcessing, planner_check: versions.planner },
      source: { pipeline: "full", wall_api: { analysis_2d_id: id2d, analysis_3d_id: id3d, result_source: linked.result_source ?? null } },
      files: { frontal_original: uploads.frontal.stored, closeups: uploads.closeups.length, closeups_sent_to_3d: uploads.closeups.filter((p) => sent.has(p.original)).length },
      route_check_warnings: check.warnings,
    };
    const stored = await library.commit(sessionId, record, deps.now?.());
    if (request.replaces) await library.delete(request.replaces).catch(() => undefined);
    return stored;
  } finally {
    release();
  }
}

/**
 * Turn a failed wall API answer into a library error the climber can act on.
 *
 * @param res - The response.
 * @param what - What was asked for.
 * @returns The error.
 */
async function wallApiError(res: Response, what: string): Promise<LibraryError> {
  let detail = "";
  try {
    const body = await res.json();
    detail = typeof body?.detail === "string" ? body.detail : JSON.stringify(body?.detail ?? body);
  } catch {
    /* not JSON */
  }
  if (res.status === 401) return new LibraryError(`${what}: the wall API rejected the token (DEMO_API_TOKEN).`, 502);
  if (res.status === 404) return new LibraryError(`${what}: the wall API doesn't have this job any more.`, 422);
  return new LibraryError(`${what}: ${detail || `the wall API answered ${res.status}`}`, res.status === 409 ? 409 : 422);
}

/**
 * The wall API, called from the app's server with the operator's token.
 *
 * @param baseUrl - The wall API's URL, such as http://127.0.0.1:8000.
 * @param token - Its bearer token, or undefined.
 * @returns The client.
 */
export function httpWallApi(baseUrl: string, token: string | undefined): WallApi {
  const headers = (extra: Record<string, string> = {}) => ({ ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra });
  const call = async (urlPath: string, init: RequestInit, what: string) => {
    let res: Response;
    try {
      res = await fetch(new URL(urlPath, baseUrl), init);
    } catch (error) {
      throw new LibraryError(`${what}: the wall API is unreachable (${(error as Error).message}).`, 502);
    }
    if (!res.ok) throw await wallApiError(res, what);
    return res;
  };
  return {
    getJson: async (urlPath) => (await call(urlPath, { headers: headers() }, "Reading the analysis")).json(),
    postJson: async (urlPath, body) => (await call(urlPath, {
      method: "POST", headers: headers({ "Content-Type": "application/json" }), body: JSON.stringify(body),
    }, "Linking the picks to 3D")).json(),
    download: async (urlPath) => {
      const res = await call(urlPath, { headers: headers() }, `Downloading ${urlPath.split("/").pop()}`);
      if (!res.body) throw new LibraryError(`Downloading ${urlPath}: empty answer.`, 502);
      return Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>);
    },
  };
}
