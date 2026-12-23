/**
 * The route library on disk. This is the only module that reads or writes library files.
 *
 * Every stored route is one folder, ROOT/routes/<route id>/, with its route JSON, photos, mesh and
 * metadata. The browser uploads the original photos into an upload session,
 * ROOT/.staging/<session id>/. A save assembles the route in the session's .build folder (the
 * originals are hard-linked in, not copied) and moves it into place with one rename when it is
 * complete, so a failed or interrupted save never leaves a partial route: staging folders are never
 * listed. The session stays open, so a climber who changes the picks can save again without
 * uploading the photos again. Deleting renames the route folder into ROOT/.trash first.
 * Route IDs are made here from the date and random characters, never from user input.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { copyFile, link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { routeIdDate } from "../../src/routeTime.ts";

/** The format of route.json, written into every record. */
export const ROUTE_FORMAT = "demosearch-route/1";
/** A route ID: "route-", the UTC date, "-", and 8 random base32 characters. */
export const ROUTE_ID = /^route-\d{8}-[a-z2-7]{8}$/;
/** An upload session ID: a random UUID. */
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** Photo extensions the wall API accepts, and so the library. */
export const PHOTO_EXTENSIONS = [".heic", ".heif", ".jpg", ".jpeg", ".png", ".webp"];
/** Upload sessions older than this are removed when the server starts or a session opens. */
export const STALE_SESSION_MS = 6 * 60 * 60 * 1000;
/** The largest photo a session accepts. */
export const MAX_PHOTO_BYTES = 80 * 1024 * 1024;

/** Files of a stored route that the app serves, with their content types. */
export const SERVED_FILES: Record<string, string> = {
  "route.json": "application/json",
  "planner_input.json": "application/json",
  "link.json": "application/json",
  "picks.json": "application/json",
  "closeups.json": "application/json",
  "frontal/analysis2d.json": "application/json",
  "frontal/prepared.jpg": "image/jpeg",
  "thumb.jpg": "image/jpeg",
  "wall.glb": "model/gltf-binary",
};
/** Files a route folder must have before it is committed. */
export const REQUIRED_FILES = ["planner_input.json", "link.json", "picks.json", "closeups.json",
  "frontal/analysis2d.json", "frontal/prepared.jpg", "thumb.jpg", "wall.glb"];

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const SESSION_MARKER = ".session.json";
const UPLOADS_MANIFEST = ".uploads.json";
/** The folder inside a session where a route is assembled before it is moved into routes/. */
const BUILD = ".build";

/** An error with the HTTP status the library's server answers with. */
export class LibraryError extends Error {
  /**
   * Create a library error.
   *
   * @param message - A sentence for the person using the app.
   * @param status - The HTTP status, such as 404 or 422.
   */
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** One version of a code base, as recorded in route.json. */
export interface CodeVersion {
  /** The full commit hash, or null when unknown. */
  commit: string | null;
  /** `git describe --always --dirty`, or the configured override. */
  describe: string | null;
  /** True when the checkout had uncommitted changes. */
  dirty: boolean | null;
  /** Where the version came from: "git" (the checkout), "env" (an override) or "unknown". */
  source: "git" | "env" | "unknown";
}

/** route.json: the metadata of one stored route. */
export interface RouteRecord {
  format: typeof ROUTE_FORMAT;
  id: string;
  name: string;
  grade: string | null;
  color: string | null;
  gym: string | null;
  wall: string | null;
  /** The median wall angle at the route's holds, in degrees (negative = overhang), or null. */
  wall_angle_deg: number | null;
  /** ISO 8601 in Eastern Time with its offset (src/routeTime.ts), such as 2026-12-18T18:36:05.644-05:00. */
  uploaded_at: string;
  uploaded_by: string | null;
  holds: {
    count: number;
    /** The holds picked on the frontal photo (2D IDs), with the starts and the finish. */
    frontal_hold_ids: string[];
    start_frontal_hold_ids: string[];
    top_frontal_hold_id: string;
    /** The route JSON's holds (3D IDs), with its starts and finish. */
    hold_ids: string[];
    start_hold_ids: string[];
    top_hold_id: string;
    /** Picked holds that were not found in 3D and are not in the route JSON. */
    unmatched_frontal_hold_ids: string[];
  };
  /** The frontal photo's COLMAP camera (world to camera) in reconstruction coordinates, or null. */
  frontal_camera: Record<string, unknown> | null;
  /** The 4 x 4 transform from reconstruction coordinates to wall.glb's frame (metres, Y up), or null. */
  reconstruction_to_glb: number[][] | null;
  calibration: { scale_source: string | null; up_source: string | null };
  versions: {
    /** The route JSON's schema_version. */
    route_schema: string;
    mesh_processing: CodeVersion;
    /** The planner whose route check the route JSON passed. */
    planner_check: CodeVersion;
  };
  source: {
    /** How the route was made: always the full pipeline (2D, 3D, then linking the picks). */
    pipeline: "full";
    wall_api: { analysis_2d_id: string; analysis_3d_id: string; result_source: string | null };
  };
  files: { frontal_original: string; closeups: number; closeups_sent_to_3d: number };
  /** The planner's non-fatal warnings about the route JSON. */
  route_check_warnings: string[];
}

/** One uploaded photo of a session, as kept in its manifest. */
export interface UploadedPhoto {
  /** The path inside the route folder, such as "closeups/003_IMG_0001.HEIC". */
  stored: string;
  /** The file name as uploaded. */
  original: string;
  size: number;
}

/** What a session holds so far: the frontal photo and the close-ups. */
export interface UploadManifest {
  frontal: UploadedPhoto | null;
  closeups: UploadedPhoto[];
}

/**
 * Make a new route ID: "route-YYYYMMDD-" and 8 random base32 characters. The date is the upload
 * day in Eastern Time, the time zone of every route (src/routeTime.ts).
 *
 * @param now - The time to date it with.
 * @returns The ID, safe as a folder name.
 */
export function newRouteId(now: Date = new Date()): string {
  const date = routeIdDate(now);
  const random = [...randomBytes(8)].map((b) => BASE32[b & 31]).join("");
  return `route-${date}-${random}`;
}

/**
 * Reduce an uploaded file name to safe characters, keeping its extension.
 *
 * @param name - The name as uploaded, possibly with a path.
 * @returns Letters, digits, dots, dashes and underscores only, at most 80 characters.
 */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const ext = path.extname(base).toLowerCase();
  const stem = base.slice(0, base.length - ext.length).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/\.{2,}/g, ".")
    .replace(/^[._]+/, "").slice(0, 60).replace(/\.+$/, "");
  return `${stem || "photo"}${ext.replace(/[^a-z0-9.]/g, "")}`;
}

/**
 * Check that a file name has a photo extension.
 *
 * @param name - The file name.
 * @returns The lower-case extension, such as ".heic".
 * @throws LibraryError 415 for any other extension.
 */
export function photoExtension(name: string): string {
  const ext = path.extname(name).toLowerCase();
  if (!PHOTO_EXTENSIONS.includes(ext)) throw new LibraryError(`${name} is not a photo (use ${PHOTO_EXTENSIONS.join(", ")}).`, 415);
  return ext;
}

/**
 * A stream step that fails once more than a number of bytes have passed.
 *
 * @param max - The most bytes allowed.
 * @param what - The upload's name, for the error.
 * @returns The transform.
 */
function limitBytes(max: number, what: string): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      if (seen > max) done(new LibraryError(`${what} is larger than ${Math.round(max / 1024 / 1024)} MB.`, 413));
      else done(null, chunk);
    },
  });
}

/**
 * Rename a file or folder, retrying briefly when Windows reports it busy (an indexer or virus
 * scanner can hold a just-written file for a moment).
 *
 * @param from - The current path.
 * @param to - The new path.
 * @returns Nothing.
 */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 10 || !["EPERM", "EBUSY", "EACCES"].includes(code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}

/**
 * Say whether a path exists.
 *
 * @param target - The path.
 * @returns True when it exists.
 */
async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/** The route library in one folder. */
export class RouteLibrary {
  /** Per-session promise chains, so manifest updates of one session never interleave. */
  private readonly locks = new Map<string, Promise<unknown>>();
  /** Sessions being saved right now; they accept no more uploads. */
  private readonly saving = new Set<string>();

  /**
   * Open a library folder. Call init() before use.
   *
   * @param root - The library folder, such as the app's library/.
   */
  constructor(readonly root: string) {}

  /** The folder of stored routes. */
  get routesDir(): string {
    return path.join(this.root, "routes");
  }

  /** The folder of upload sessions. */
  get stagingDir(): string {
    return path.join(this.root, ".staging");
  }

  /** The folder deleted routes pass through. */
  get trashDir(): string {
    return path.join(this.root, ".trash");
  }

  /**
   * Create the library's folders, empty the trash and remove stale upload sessions.
   *
   * @returns Nothing.
   */
  async init(): Promise<void> {
    await mkdir(this.routesDir, { recursive: true });
    await mkdir(this.stagingDir, { recursive: true });
    await mkdir(this.trashDir, { recursive: true });
    for (const entry of await readdir(this.trashDir)) await rm(path.join(this.trashDir, entry), { recursive: true, force: true });
    await this.removeStaleSessions();
  }

  /**
   * Remove upload sessions older than STALE_SESSION_MS, and staging entries that aren't sessions.
   *
   * @param now - The current time in milliseconds.
   * @returns The number of entries removed.
   */
  async removeStaleSessions(now: number = Date.now()): Promise<number> {
    let removed = 0;
    for (const entry of await readdir(this.stagingDir)) {
      const folder = path.join(this.stagingDir, entry);
      let created = 0;
      try {
        created = Date.parse(JSON.parse(await readFile(path.join(folder, SESSION_MARKER), "utf-8")).created_at);
      } catch {
        created = 0;
      }
      if (!SESSION_ID.test(entry) || !(now - created < STALE_SESSION_MS)) {
        await rm(folder, { recursive: true, force: true });
        removed++;
      }
    }
    return removed;
  }

  /**
   * Run a task after every earlier task of the same session.
   *
   * @param id - The session ID.
   * @param task - The task.
   * @returns The task's result.
   */
  private async locked<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.locks.set(id, next.catch(() => undefined));
    return next;
  }

  /**
   * Open an upload session: a staging folder the route is assembled in.
   *
   * @returns The session ID.
   */
  async createSession(): Promise<string> {
    await this.removeStaleSessions();
    const id = randomUUID();
    await mkdir(path.join(this.stagingDir, id));
    await writeFile(path.join(this.stagingDir, id, SESSION_MARKER), JSON.stringify({ created_at: new Date().toISOString() }));
    await writeFile(path.join(this.stagingDir, id, UPLOADS_MANIFEST), JSON.stringify({ frontal: null, closeups: [] } satisfies UploadManifest));
    return id;
  }

  /**
   * The folder of an open session.
   *
   * @param id - The session ID.
   * @returns The folder.
   * @throws LibraryError 404 for an invalid or unknown session.
   */
  async sessionDir(id: string): Promise<string> {
    if (!SESSION_ID.test(id)) throw new LibraryError("Unknown upload session.", 404);
    const folder = path.join(this.stagingDir, id);
    if (!(await exists(path.join(folder, SESSION_MARKER)))) throw new LibraryError("Unknown upload session.", 404);
    return folder;
  }

  /**
   * Resolve a path inside a folder, refusing anything that would leave it.
   *
   * @param folder - The session or build folder.
   * @param relative - A path such as "frontal/prepared.jpg".
   * @returns The absolute path.
   * @throws LibraryError 400 for an unsafe path.
   */
  private inside(folder: string, relative: string): string {
    if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9._-]+)*(\.[A-Za-z0-9]+)?$/.test(relative) || relative.includes(".."))
      throw new LibraryError(`Unsafe file path ${JSON.stringify(relative)}.`, 400);
    const target = path.resolve(folder, relative);
    if (!target.startsWith(path.resolve(folder) + path.sep)) throw new LibraryError(`Unsafe file path ${JSON.stringify(relative)}.`, 400);
    return target;
  }

  /**
   * Write a file inside a folder.
   *
   * @param folder - The session or build folder.
   * @param relative - The file's path in it.
   * @param data - The content: a string, bytes or a stream.
   * @param maxBytes - The most bytes accepted.
   * @returns The number of bytes written.
   * @throws LibraryError 413 when the content is too large; no file is left then.
   */
  private async writeInside(folder: string, relative: string, data: string | Uint8Array | Readable, maxBytes: number): Promise<number> {
    const target = this.inside(folder, relative);
    await mkdir(path.dirname(target), { recursive: true });
    if (typeof data === "string" || data instanceof Uint8Array) {
      if (data.length > maxBytes) throw new LibraryError(`${path.basename(relative)} is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413);
      await writeFile(target, data);
    } else {
      try {
        await pipeline(data, limitBytes(maxBytes, path.basename(relative)), createWriteStream(target));
      } catch (error) {
        await rm(target, { force: true });
        throw error;
      }
    }
    return (await stat(target)).size;
  }

  /**
   * Read a session's upload manifest.
   *
   * @param id - The session ID.
   * @returns The frontal photo and close-ups uploaded so far.
   */
  async uploads(id: string): Promise<UploadManifest> {
    const folder = await this.sessionDir(id);
    return JSON.parse(await readFile(path.join(folder, UPLOADS_MANIFEST), "utf-8")) as UploadManifest;
  }

  /**
   * Store an uploaded photo in a session: the frontal photo (replacing an earlier one) or a close-up.
   * A close-up already stored under the same name and size is kept, so retries are harmless.
   *
   * @param id - The session ID.
   * @param kind - "frontal" or "closeup".
   * @param originalName - The file name as uploaded; only its extension and safe characters are used.
   * @param body - The photo's bytes.
   * @returns The stored photo.
   */
  async addPhoto(id: string, kind: "frontal" | "closeup", originalName: string, body: Readable | Uint8Array): Promise<UploadedPhoto> {
    const ext = photoExtension(originalName);
    return this.locked(id, async () => {
      if (this.saving.has(id)) throw new LibraryError("This route is being saved; send the photo again in a moment.", 409);
      const folder = await this.sessionDir(id);
      const manifest = await this.uploads(id);
      const original = originalName.split(/[\\/]/).pop() ?? originalName;
      const stored = kind === "frontal" ? `frontal/original${ext}`
        : `closeups/${String(manifest.closeups.length).padStart(3, "0")}_${safeFileName(original)}`;
      if (kind === "frontal" && manifest.frontal && manifest.frontal.stored !== stored) await rm(this.inside(folder, manifest.frontal.stored), { force: true });
      const size = await this.writeInside(folder, stored, body, MAX_PHOTO_BYTES);
      const photo = { stored, original, size };
      if (kind === "frontal") manifest.frontal = photo;
      else {
        const same = manifest.closeups.find((p) => p.original === original && p.size === size);
        if (same) {
          await rm(this.inside(folder, stored), { force: true });
          return same;
        }
        manifest.closeups.push(photo);
      }
      await writeFile(path.join(folder, UPLOADS_MANIFEST), JSON.stringify(manifest));
      return photo;
    });
  }

  /**
   * Start saving a route from a session: mark the session as saving (no uploads or second save
   * meanwhile) and empty its build folder.
   *
   * @param id - The session ID.
   * @returns A function that clears the mark.
   * @throws LibraryError 409 when the session is already being saved.
   */
  async beginSave(id: string): Promise<() => void> {
    const folder = await this.sessionDir(id);
    return this.locked(id, async () => {
      if (this.saving.has(id)) throw new LibraryError("This route is already being saved.", 409);
      this.saving.add(id);
      await rm(path.join(folder, BUILD), { recursive: true, force: true });
      await mkdir(path.join(folder, BUILD));
      return () => this.saving.delete(id);
    });
  }

  /**
   * Write a file of the route being built from a session.
   *
   * @param id - The session ID.
   * @param relative - Its path in the route folder, such as "planner_input.json".
   * @param data - The content: a string, bytes or a stream.
   * @returns The number of bytes written.
   */
  async writeBuildFile(id: string, relative: string, data: string | Uint8Array | Readable): Promise<number> {
    return this.writeInside(path.join(await this.sessionDir(id), BUILD), relative, data, Infinity);
  }

  /**
   * The absolute path of a file of the route being built, for tools that write files themselves.
   *
   * @param id - The session ID.
   * @param relative - Its path in the route folder, such as "thumb.jpg".
   * @returns The path.
   */
  async buildPath(id: string, relative: string): Promise<string> {
    const target = this.inside(path.join(await this.sessionDir(id), BUILD), relative);
    await mkdir(path.dirname(target), { recursive: true });
    return target;
  }

  /**
   * Store the route built from a session: put the original photos in (hard links, or copies where
   * links aren't possible), write route.json, check every required file, and move the build folder
   * into place with one rename. The session stays open for another save.
   *
   * @param id - The session ID.
   * @param record - The route's metadata; its id is set here.
   * @param now - The time the route ID is dated with.
   * @returns The stored record.
   * @throws LibraryError 422 when a required file is missing; nothing is stored then.
   */
  async commit(id: string, record: Omit<RouteRecord, "id">, now: Date = new Date()): Promise<RouteRecord> {
    const folder = await this.sessionDir(id);
    const build = path.join(folder, BUILD);
    const manifest = await this.uploads(id);
    for (const photo of [manifest.frontal, ...manifest.closeups]) {
      if (!photo) continue;
      const target = this.inside(build, photo.stored);
      await mkdir(path.dirname(target), { recursive: true });
      await rm(target, { force: true });
      await link(this.inside(folder, photo.stored), target).catch(() => copyFile(this.inside(folder, photo.stored), target));
    }
    const missing = [];
    for (const file of [...REQUIRED_FILES, record.files.frontal_original]) if (!(await exists(path.join(build, file)))) missing.push(file);
    if (missing.length) throw new LibraryError(`The route is incomplete: ${missing.join(", ")} missing.`, 422);
    let routeId = newRouteId(now);
    while (await exists(path.join(this.routesDir, routeId))) routeId = newRouteId(now);
    const stored: RouteRecord = { ...record, id: routeId } as RouteRecord;
    await writeFile(path.join(build, "route.json"), JSON.stringify(stored, null, 2) + "\n");
    await renameWithRetry(build, path.join(this.routesDir, routeId));
    return stored;
  }

  /**
   * Throw away an upload session and everything in it. Routes saved from it keep their photos.
   *
   * @param id - The session ID.
   * @returns Nothing.
   */
  async abort(id: string): Promise<void> {
    const folder = await this.sessionDir(id);
    await rm(folder, { recursive: true, force: true });
    this.locks.delete(id);
    this.saving.delete(id);
  }

  /**
   * The folder of a stored route.
   *
   * @param id - The route ID.
   * @returns The folder.
   * @throws LibraryError 404 for an invalid ID.
   */
  private routeDir(id: string): string {
    if (!ROUTE_ID.test(id)) throw new LibraryError("Unknown route.", 404);
    return path.join(this.routesDir, id);
  }

  /**
   * Read one stored route's metadata.
   *
   * @param id - The route ID.
   * @returns Its route.json.
   * @throws LibraryError 404 for an unknown route.
   */
  async get(id: string): Promise<RouteRecord> {
    try {
      return JSON.parse(await readFile(path.join(this.routeDir(id), "route.json"), "utf-8")) as RouteRecord;
    } catch (error) {
      if (error instanceof LibraryError) throw error;
      throw new LibraryError("Unknown route.", 404);
    }
  }

  /**
   * List every stored route, newest first. Folders that aren't complete routes are skipped.
   *
   * @returns The records.
   */
  async list(): Promise<RouteRecord[]> {
    const records: RouteRecord[] = [];
    for (const entry of await readdir(this.routesDir)) {
      if (!ROUTE_ID.test(entry)) continue;
      try {
        const record = await this.get(entry);
        if (record.format === ROUTE_FORMAT && record.id === entry) records.push(record);
      } catch {
        /* not a readable route: skip it */
      }
    }
    // By the moment, not the text: upload times may carry different offsets (UTC, EST or EDT).
    return records.sort((a, b) => Date.parse(b.uploaded_at) - Date.parse(a.uploaded_at));
  }

  /**
   * The path of a file the app may serve from a stored route.
   *
   * @param id - The route ID.
   * @param name - A key of SERVED_FILES, such as "wall.glb".
   * @returns The absolute path and its content type.
   * @throws LibraryError 404 for an unknown route or file.
   */
  async file(id: string, name: string): Promise<{ path: string; type: string; size: number }> {
    const type = SERVED_FILES[name];
    if (!type) throw new LibraryError("Unknown file.", 404);
    const target = path.join(this.routeDir(id), ...name.split("/"));
    try {
      return { path: target, type, size: (await stat(target)).size };
    } catch {
      throw new LibraryError("Unknown route or file.", 404);
    }
  }

  /**
   * Delete a stored route: rename it into the trash, then remove it.
   *
   * @param id - The route ID.
   * @returns Nothing.
   * @throws LibraryError 404 for an unknown route.
   */
  async delete(id: string): Promise<void> {
    const folder = this.routeDir(id);
    if (!(await exists(path.join(folder, "route.json")))) throw new LibraryError("Unknown route.", 404);
    const trash = path.join(this.trashDir, `${id}-${randomUUID()}`);
    await renameWithRetry(folder, trash);
    await rm(trash, { recursive: true, force: true });
  }
}
