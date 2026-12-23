/**
 * The route library as the UI sees it: the one module the screens use to list, open, delete and
 * save stored routes. It talks to the app server's /library endpoints (server/library/plugin.ts);
 * nothing in the browser reads library files any other way.
 */
import { errorFromResponse } from "./api";
import type { Selection } from "./components/HoldPicker";
import type { AnalysisStatus, FrontalPlannerInput } from "./types";

/** One stored route as the start screen lists it. */
export interface RouteSummary {
  id: string;
  name: string;
  grade: string | null;
  color: string | null;
  gym: string | null;
  wall: string | null;
  wall_angle_deg: number | null;
  /** ISO 8601 in Eastern Time with its offset, such as 2026-12-18T18:36:05.644-05:00. */
  uploaded_at: string;
  uploaded_by: string | null;
  hold_count: number;
  thumb_url: string;
}

/** The parts of a stored route's route.json the app reads. */
export interface RouteRecord extends Omit<RouteSummary, "hold_count" | "thumb_url"> {
  holds: {
    count: number;
    frontal_hold_ids: string[];
    start_frontal_hold_ids: string[];
    top_frontal_hold_id: string;
  };
}

/** A stored route, ready for the planner, the result screen and the 3D wall. */
export interface LoadedRoute {
  record: RouteRecord;
  /** The frontal photo's 2D analysis, with image_url pointing at the stored photo. */
  analysis: AnalysisStatus;
  /** The route JSON (scene) and the 2D-to-3D hold links, as frontal-planner-input returned them. */
  link: FrontalPlannerInput;
  /** The picks on the frontal photo. */
  selection: Selection;
  /** The stored wall mesh. */
  glbUrl: string;
}

/** The route details the climber enters before planning a new route. */
export interface RouteDetails {
  name: string;
  grade: string | null;
  color: string | null;
  gym: string | null;
  wall: string | null;
  uploaded_by: string | null;
}

/** What the library needs to save a new route besides its details. */
export interface RouteJobs {
  analysis_2d_id: string;
  analysis_3d_id: string;
  selection: { hold_ids: string[]; start_hold_ids: string[]; top_hold_id: string };
  /** The original names of the close-ups sent to the 3D job. */
  sent_closeups: string[];
  /** A route saved earlier from the same upload, which this one replaces. */
  replaces: string | null;
}

/** Whether this server can save routes, and if not, why. */
export interface LibraryStatus {
  saving: boolean;
  reason: string | null;
}

/**
 * Read a JSON answer, or throw the server's message.
 *
 * @param res - The response.
 * @param what - What was asked for, for the error.
 * @returns The parsed body.
 */
async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw await errorFromResponse(res, what);
  return res.json() as Promise<T>;
}

/**
 * The URL of a stored route's file.
 *
 * @param id - The route ID.
 * @param name - The file, such as "wall.glb" or "frontal/prepared.jpg".
 * @returns The URL on this app's server.
 */
export const routeFileUrl = (id: string, name: string) => `/library/routes/${encodeURIComponent(id)}/files/${name}`;

/**
 * Ask whether this server can save routes.
 *
 * @returns The status; saving off when the library can't be reached.
 */
export async function libraryStatus(): Promise<LibraryStatus> {
  try {
    return await json<LibraryStatus>(await fetch("/library/status", { cache: "no-store" }), "Route library");
  } catch (error) {
    return { saving: false, reason: `The route library is unavailable: ${(error as Error).message}` };
  }
}

/**
 * List the stored routes, newest first.
 *
 * @returns The routes.
 */
export async function listRoutes(): Promise<RouteSummary[]> {
  return (await json<{ routes: RouteSummary[] }>(await fetch("/library/routes", { cache: "no-store" }), "Loading your routes")).routes;
}

/**
 * Delete a stored route with its photos and mesh.
 *
 * @param id - The route ID.
 * @returns Nothing.
 */
export async function deleteRoute(id: string): Promise<void> {
  await json(await fetch(`/library/routes/${encodeURIComponent(id)}`, { method: "DELETE" }), "Deleting the route");
}

/**
 * Load a stored route for planning: its record, 2D analysis, route JSON and hold links.
 *
 * @param id - The route ID.
 * @returns The route, with URLs of its stored photo and mesh.
 */
export async function loadRoute(id: string): Promise<LoadedRoute> {
  const what = "Opening the route";
  const [record, analysis, links, scene] = await Promise.all([
    fetch(`/library/routes/${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => json<RouteRecord>(r, what)),
    fetch(routeFileUrl(id, "frontal/analysis2d.json")).then((r) => json<AnalysisStatus>(r, what)),
    fetch(routeFileUrl(id, "link.json")).then((r) => json<Omit<FrontalPlannerInput, "scene">>(r, what)),
    fetch(routeFileUrl(id, "planner_input.json")).then((r) => json<FrontalPlannerInput["scene"]>(r, what)),
  ]);
  return {
    record,
    analysis: { ...analysis, image_url: routeFileUrl(id, "frontal/prepared.jpg") },
    link: { ...links, scene },
    selection: { holds: record.holds.frontal_hold_ids, starts: record.holds.start_frontal_hold_ids, finish: record.holds.top_frontal_hold_id },
    glbUrl: routeFileUrl(id, "wall.glb"),
  };
}

/**
 * The uploads of one new route. The original photos go to the library in the background, one at a
 * time, while the climber picks holds; save() waits for them, then asks the server to collect the
 * results from the wall API and store the route.
 */
export class RouteUpload {
  private queue: Promise<void> = Promise.resolve();
  private readonly sent = new Set<string>();
  private failed: { kind: "frontal" | "closeups"; file: File }[] = [];

  /**
   * Use an open upload session.
   *
   * @param id - The session ID from the server.
   */
  private constructor(readonly id: string) {}

  /**
   * Open an upload session on the server.
   *
   * @returns The upload.
   */
  static async open(): Promise<RouteUpload> {
    const { id } = await json<{ id: string }>(await fetch("/library/uploads", { method: "POST" }), "Starting the route upload");
    return new RouteUpload(id);
  }

  /**
   * Send one photo now.
   *
   * @param kind - "frontal" or "closeups".
   * @param file - The photo as the climber added it.
   * @returns Nothing.
   */
  private async put(kind: "frontal" | "closeups", file: File): Promise<void> {
    const res = await fetch(`/library/uploads/${this.id}/${kind}?name=${encodeURIComponent(file.name)}`, { method: "PUT", body: file });
    await json(res, `Saving ${file.name}`);
  }

  /**
   * Queue photos for upload, skipping any already sent.
   *
   * @param kind - "frontal" or "closeups".
   * @param files - The photos.
   * @returns Nothing; the upload runs in the background.
   */
  private enqueue(kind: "frontal" | "closeups", files: File[]): void {
    for (const file of files) {
      const key = `${kind}:${file.name}:${file.size}`;
      if (this.sent.has(key)) continue;
      this.sent.add(key);
      this.queue = this.queue.then(() => this.put(kind, file).catch(() => {
        this.failed.push({ kind, file });
      }));
    }
  }

  /**
   * Upload the original frontal photo in the background.
   *
   * @param file - The photo.
   * @returns Nothing.
   */
  addFrontal(file: File): void {
    this.enqueue("frontal", [file]);
  }

  /**
   * Upload close-ups in the background (all the climber added, not only those sent to 3D).
   *
   * @param files - The close-ups.
   * @returns Nothing.
   */
  addCloseups(files: File[]): void {
    this.enqueue("closeups", files);
  }

  /**
   * Wait for the queued photos, sending any that failed once more.
   *
   * @returns Nothing.
   * @throws Error when a photo still can't be sent.
   */
  async idle(): Promise<void> {
    await this.queue;
    const retry = this.failed;
    this.failed = [];
    for (const { kind, file } of retry) await this.put(kind, file);
  }

  /**
   * Store the route once its picks are linked to 3D.
   *
   * @param details - The name, grade, colour and other details.
   * @param jobs - The wall API jobs, the picks and the close-ups sent to 3D.
   * @returns The stored route.
   */
  async save(details: RouteDetails, jobs: RouteJobs): Promise<RouteSummary> {
    await this.idle();
    const res = await fetch(`/library/uploads/${this.id}/save`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...details, ...jobs }),
    });
    return json<RouteSummary>(res, "Saving the route");
  }

  /**
   * Close the session on the server. Routes saved from it keep their photos.
   *
   * @returns Nothing.
   */
  async discard(): Promise<void> {
    await this.queue.catch(() => undefined);
    await fetch(`/library/uploads/${this.id}`, { method: "DELETE" }).catch(() => undefined);
  }
}
