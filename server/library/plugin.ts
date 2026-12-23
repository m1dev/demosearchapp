/**
 * The route library's HTTP endpoints, served by the app's own server (Vite dev and preview) under
 * /library. The browser reaches the library only through these endpoints (via src/library.ts),
 * and they reach the files only through store.ts.
 *
 *   GET    /library/status                      can routes be saved here, and why not
 *   GET    /library/routes                      the stored routes, newest first
 *   GET    /library/routes/{id}                 one route's route.json
 *   GET    /library/routes/{id}/files/{name}    a stored file (route JSON, photo, mesh, thumbnail)
 *   DELETE /library/routes/{id}                 delete a route
 *   POST   /library/uploads                     open an upload session for a new route
 *   PUT    /library/uploads/{s}/frontal?name=   the original frontal photo (raw body)
 *   PUT    /library/uploads/{s}/closeups?name=  one original close-up (raw body)
 *   POST   /library/uploads/{s}/save            fetch the results from the wall API, check, store
 *   DELETE /library/uploads/{s}                 throw the session away
 */
import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Connect, Plugin } from "vite";
import { LibraryError, RouteLibrary, type RouteRecord } from "./store.ts";
import { httpWallApi, parseSaveRequest, saveRoute, type WallApi } from "./save.ts";
import { checkRoute, codeVersion, makeThumbnail, type ToolConfig } from "./tools.ts";

/** How the library is set up on this server. */
export interface LibraryOptions {
  /** The library folder. */
  root: string;
  /** Whether new routes may be saved, and if not, why. */
  saving: { enabled: boolean; reason: string | null };
  wallApi: WallApi;
  tools: ToolConfig;
}

/** One stored route as the start screen lists it. */
export interface RouteSummary {
  id: string;
  name: string;
  grade: string | null;
  color: string | null;
  gym: string | null;
  wall: string | null;
  wall_angle_deg: number | null;
  uploaded_at: string;
  uploaded_by: string | null;
  hold_count: number;
  thumb_url: string;
}

/**
 * Read the library's settings from the server's environment.
 *
 * @param env - The environment (.env files and process.env).
 * @param appRoot - The app's folder.
 * @param mockWall - True when the wall API is the built-in mock: saving is then off, so mock
 *   results never enter the library.
 * @returns The options.
 */
export function libraryOptionsFromEnv(env: Record<string, string | undefined>, appRoot: string, mockWall: boolean): LibraryOptions {
  const tools: ToolConfig = {
    python: env.PLANNER_PYTHON || "python",
    plannerDir: path.resolve(appRoot, env.PLANNER_DIR || "../DeMoSearch-planner"),
    meshProcessingDir: path.resolve(appRoot, env.HOLD_DETECTION_DIR || "../DeMoSearch-hold-detection"),
    meshProcessingVersion: env.MESH_PROCESSING_VERSION || undefined,
  };
  const reason = mockWall ? "Saving is off while the wall API is mocked."
    : !existsSync(path.join(tools.plannerDir, "planner", "schema.py"))
      ? `Saving is off: the planner checkout isn't at ${tools.plannerDir} (set PLANNER_DIR), so route JSONs can't be checked.` : null;
  return {
    root: path.resolve(appRoot, env.LIBRARY_DIR || "library"),
    saving: { enabled: !reason, reason },
    wallApi: httpWallApi(env.WALL_API_URL || "http://127.0.0.1:8000", env.DEMO_API_TOKEN),
    tools,
  };
}

/**
 * A stored route as the start screen lists it.
 *
 * @param record - Its route.json.
 * @returns The summary.
 */
export function routeSummary(record: RouteRecord): RouteSummary {
  return {
    id: record.id, name: record.name, grade: record.grade, color: record.color, gym: record.gym, wall: record.wall,
    wall_angle_deg: record.wall_angle_deg, uploaded_at: record.uploaded_at, uploaded_by: record.uploaded_by,
    hold_count: record.holds.count, thumb_url: `/library/routes/${record.id}/files/thumb.jpg`,
  };
}

/**
 * Answer with JSON.
 *
 * @param res - The response.
 * @param status - The HTTP status.
 * @param body - The JSON body.
 * @returns Nothing.
 */
function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

/**
 * Read a small JSON request body.
 *
 * @param req - The request.
 * @param max - The most bytes accepted.
 * @returns The parsed body.
 * @throws LibraryError 413 for a larger body, 400 for invalid JSON.
 */
async function readJson(req: IncomingMessage, max = 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new LibraryError("The request is too large.", 413);
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf-8") || "{}");
  } catch {
    throw new LibraryError("The request isn't valid JSON.", 400);
  }
}

/**
 * The request handler for everything under /library.
 *
 * @param library - The route library.
 * @param options - The library's settings.
 * @param ready - Resolves once the library folder is set up.
 * @returns A Connect handler; the mount path is already stripped from req.url.
 */
export function libraryHandler(library: RouteLibrary, options: LibraryOptions, ready: Promise<void>): Connect.NextHandleFunction {
  const deps = {
    wallApi: options.wallApi,
    checkRoute: (route: unknown) => checkRoute(options.tools, route),
    thumbnail: (source: string, target: string, box: [number, number, number, number]) => makeThumbnail(options.tools, source, target, box),
    versions: async () => {
      const [meshProcessing, planner] = await Promise.all([
        codeVersion(options.tools.meshProcessingDir, options.tools.meshProcessingVersion), codeVersion(options.tools.plannerDir)]);
      return { meshProcessing, planner };
    },
  };
  const requireSaving = () => {
    if (!options.saving.enabled) throw new LibraryError(options.saving.reason ?? "Saving is off.", 409);
  };

  return async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://library");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const method = req.method ?? "GET";
    try {
      await ready;
      const [section, id, action, ...rest] = parts;
      if (method === "GET" && section === "status" && !id)
        return send(res, 200, { saving: options.saving.enabled, reason: options.saving.reason });

      if (section === "routes") {
        if (method === "GET" && !id) return send(res, 200, { routes: (await library.list()).map(routeSummary) });
        if (method === "GET" && id && !action) return send(res, 200, await library.get(id));
        if (method === "DELETE" && id && !action) {
          await library.delete(id);
          return send(res, 200, { deleted: id });
        }
        if (method === "GET" && id && action === "files" && rest.length) {
          const file = await library.file(id, rest.join("/"));
          // A stored route never changes: a changed route is a new ID.
          res.writeHead(200, { "Content-Type": file.type, "Content-Length": String(file.size), "Cache-Control": "private, max-age=31536000, immutable" });
          return createReadStream(file.path).on("error", () => res.destroy()).pipe(res);
        }
      }

      if (section === "uploads") {
        if (method === "POST" && !id) {
          requireSaving();
          return send(res, 201, { id: await library.createSession() });
        }
        if (method === "PUT" && id && (action === "frontal" || action === "closeups") && !rest.length) {
          requireSaving();
          const name = url.searchParams.get("name") ?? "";
          const photo = await library.addPhoto(id, action === "frontal" ? "frontal" : "closeup", name, req);
          return send(res, 200, photo);
        }
        if (method === "POST" && id && action === "save" && !rest.length) {
          requireSaving();
          const record = await saveRoute(library, id, parseSaveRequest(await readJson(req)), deps);
          return send(res, 201, routeSummary(record));
        }
        if (method === "DELETE" && id && !action) {
          await library.abort(id);
          return send(res, 200, { deleted: id });
        }
      }
      next();
    } catch (error) {
      if (error instanceof LibraryError) return send(res, error.status, { detail: error.message });
      console.error("[library]", error);
      send(res, 500, { detail: `Route library error: ${(error as Error).message}` });
    }
  };
}

/**
 * The Vite plugin that serves the route library on the dev and preview servers.
 *
 * @param options - The library's settings, from libraryOptionsFromEnv.
 * @returns The plugin.
 */
export function routeLibrary(options: LibraryOptions): Plugin {
  const library = new RouteLibrary(options.root);
  let ready: Promise<void> | null = null;
  const install = (middlewares: Connect.Server, log: (text: string) => void) => {
    ready ??= library.init();
    ready.catch((error) => console.error(`[library] can't open ${options.root}: ${(error as Error).message}`));
    middlewares.use("/library", libraryHandler(library, options, ready));
    log(`  [demosearch] route library at ${options.root}${options.saving.enabled ? "" : ` (${options.saving.reason})`}`);
  };
  return {
    name: "demosearch-route-library",
    /**
     * Keep Vite's file watcher out of the library. On Windows the watcher holds the folders it
     * watches open, which makes moving a finished route into routes/ fail with EPERM.
     *
     * @returns The setting to merge into Vite's config.
     */
    config() {
      return { server: { watch: { ignored: [`${options.root.replace(/\\/g, "/")}/**`] } } };
    },
    configureServer(server) {
      install(server.middlewares, (text) => server.config.logger.info(text));
    },
    configurePreviewServer(server) {
      install(server.middlewares, (text) => server.config.logger.info(text));
    },
  };
}
