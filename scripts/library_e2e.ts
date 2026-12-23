/**
 * End-to-end check of the route library through the running app server (npm run dev), with the
 * real wall API and planner API behind its proxies. Run it with Node 22, which runs TypeScript:
 *
 *   node scripts/library_e2e.ts seed --frontal PHOTO --closeups DIR [--only LIST] --picks PICKS
 *        --name NAME [--grade G] [--color C] [--gym G] [--wall W] [--jobs 2D_ID,3D_ID] [--app URL]
 *   node scripts/library_e2e.ts plan [ROUTE_ID] [--expect-wall-down] [--app URL]
 *
 * seed does what the app does for a new route: it uploads the frontal photo and close-ups to the
 * wall API (2D, then 3D), keeps the originals in a library upload session, links the picks to 3D,
 * then saves the route and plans it at the same time. With --jobs it skips the 2D and 3D runs and
 * uses finished wall API jobs of the same photos instead. PICKS is a JSON file of the route's holds
 * as boxes on the frontal photo ({image, holds: [{role, bbox_xyxy}]}); each is matched to the new 2D
 * analysis by box overlap, because 2D hold IDs belong to one analysis.
 *
 * plan does what tapping a stored route does: it reads the route only through /library and sends
 * its stored route JSON to /planner. With --expect-wall-down it first checks that the wall API
 * can't be reached, which shows that no reconstruction is involved.
 *
 * The script talks only to the app server, which adds the API tokens; it never sees them.
 */
import { openAsBlob } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { closeupsToSend, isPhoto } from "../src/files.ts";

/** A hold of the 2D analysis, as the wall API returns it. */
interface Hold2D { id: string; observation_ids: string[] }
/** A 2D observation with its box in the prepared photo's pixels. */
interface Observation { id: string; bbox_xyxy: number[] }
/** The parts of a wall API analysis status this script reads. */
interface Analysis {
  id: string;
  mode: string;
  status: string;
  error?: string;
  frontal_analysis_id?: string;
  image?: { width: number; height: number };
  scene?: { holds: Hold2D[]; observations: Observation[] };
}
/** One pick from the PICKS file. */
interface Pick { role: "start" | "finish" | "hold"; bbox_xyxy: number[] }
/** A planner job's status. */
interface Plan { id: string; status: string; status_url: string; error?: string; beta?: { betas?: { n_moves: number; total_cost: number }[]; search?: { message?: string } } }

/**
 * Read the command line: the first plain word is the command, then positional words and --options.
 *
 * @param argv - process.argv after the script path.
 * @returns The command, positional arguments and options.
 */
function parseArgs(argv: string[]): { command: string; positional: string[]; options: Map<string, string> } {
  const options = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (!word.startsWith("--")) positional.push(word);
    else if (word === "--expect-wall-down") options.set("expect-wall-down", "1");
    else options.set(word.slice(2), argv[++i] ?? "");
  }
  return { command: positional.shift() ?? "", positional, options };
}

/**
 * Wait.
 *
 * @param ms - Milliseconds.
 * @returns Nothing, after the wait.
 */
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** When the script started, for the log. */
const started = Date.now();

/**
 * Print a line with the seconds since the script started.
 *
 * @param text - What to print.
 * @returns Nothing.
 */
function log(text: string): void {
  console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)} s] ${text}`);
}

/**
 * Call the app server and return its JSON answer, or throw with the server's message.
 *
 * @param app - The app server's URL.
 * @param route - The path, such as /library/routes.
 * @param init - Fetch options.
 * @returns The parsed answer.
 */
async function call<T>(app: string, route: string, init?: RequestInit): Promise<T> {
  const res = await fetch(app + route, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${route} answered ${res.status}: ${text.slice(0, 400)}`);
  return (text ? JSON.parse(text) : null) as T;
}

/**
 * Poll a status URL until the job is final.
 *
 * @param app - The app server's URL.
 * @param route - The status path.
 * @param final - The final states.
 * @param label - What to call the job in the log.
 * @returns The final status.
 */
async function pollUntil<T extends { status: string }>(app: string, route: string, final: string[], label: string): Promise<T> {
  let last = "", lastLog = 0;
  for (;;) {
    const status = await call<T>(app, route);
    if (status.status !== last || Date.now() - lastLog > 30_000) {
      log(`${label}: ${status.status}`);
      last = status.status;
      lastLog = Date.now();
    }
    if (final.includes(status.status)) return status;
    await sleep(2000);
  }
}

/**
 * The overlap of two boxes, as intersection over union.
 *
 * @param a - [left, top, right, bottom].
 * @param b - [left, top, right, bottom].
 * @returns 0 to 1.
 */
function iou(a: number[], b: number[]): number {
  const w = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const h = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = w * h;
  const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Turn the PICKS boxes into hold IDs of a 2D analysis, by the best box overlap.
 *
 * @param analysis - The finished 2D analysis.
 * @param picks - The picks file.
 * @returns The selection for frontal-planner-input.
 * @throws Error when a pick overlaps no hold well enough, or two picks find the same hold.
 */
function selectionFromPicks(analysis: Analysis, picks: { image: { width: number; height: number }; holds: Pick[] }) {
  const image = analysis.image!;
  if (image.width !== picks.image.width || image.height !== picks.image.height)
    throw new Error(`The picks are for a ${picks.image.width}x${picks.image.height} photo, the analysis is ${image.width}x${image.height}.`);
  const boxes = new Map(analysis.scene!.observations.map((o) => [o.id, o.bbox_xyxy]));
  const holds = analysis.scene!.holds.map((h) => ({ id: h.id, box: boxes.get(h.observation_ids[0]) })).filter((h) => h.box);
  const chosen = picks.holds.map((pick) => {
    const best = holds.map((h) => ({ id: h.id, overlap: iou(pick.bbox_xyxy, h.box!) })).sort((a, b) => b.overlap - a.overlap)[0];
    if (!best || best.overlap < 0.5) throw new Error(`No hold of the new analysis overlaps the ${pick.role} pick at ${pick.bbox_xyxy.map(Math.round)} (best ${best?.overlap.toFixed(2)}).`);
    return { ...pick, id: best.id, overlap: best.overlap };
  });
  if (new Set(chosen.map((c) => c.id)).size !== chosen.length) throw new Error("Two picks matched the same hold.");
  log(`picks matched: ${chosen.map((c) => `${c.role} ${c.id} (${c.overlap.toFixed(2)})`).join(", ")}`);
  return {
    hold_ids: chosen.map((c) => c.id),
    start_hold_ids: chosen.filter((c) => c.role === "start").map((c) => c.id),
    top_hold_id: chosen.find((c) => c.role === "finish")!.id,
  };
}

/**
 * Plan a route JSON through the app's planner proxy with the app's settings (budget 500, no body,
 * no style), and wait for the result.
 *
 * @param app - The app server's URL.
 * @param scene - The route JSON.
 * @returns The final plan status.
 */
async function plan(app: string, scene: unknown): Promise<Plan> {
  const job = await call<Plan>(app, "/planner/plans", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scene, budget: 500 }),
  });
  log(`plan ${job.id} queued`);
  const done = await pollUntil<Plan>(app, `/planner${job.status_url}`, ["succeeded", "no_route", "failed"], "plan");
  const best = done.beta?.betas?.[0];
  log(`plan ${done.status}${best ? `: ${best.n_moves} moves, cost ${best.total_cost.toFixed(1)}` : ""}${done.error ? `: ${done.error}` : ""}${done.beta?.search?.message ? ` (${done.beta.search.message})` : ""}`);
  return done;
}

/**
 * The seed command: a new route through the full pipeline (or finished jobs), saved and planned.
 *
 * @param app - The app server's URL.
 * @param options - The command-line options.
 * @returns Nothing; throws on any failure.
 */
async function seed(app: string, options: Map<string, string>): Promise<void> {
  const need = (key: string) => options.get(key) || (() => { throw new Error(`--${key} is required`); })();
  const status = await call<{ saving: boolean; reason: string | null }>(app, "/library/status");
  if (!status.saving) throw new Error(`The app can't save routes: ${status.reason}`);

  // The photos the climber adds: the frontal photo, and every close-up (or those in --only).
  const frontalPath = need("frontal");
  const dir = need("closeups");
  const only = options.get("only") ? new Set((await readFile(options.get("only")!, "utf-8")).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) : null;
  const names = (await readdir(dir)).filter((n) => isPhoto({ name: n, type: "" } as File) && (!only || only.has(n)));
  const closeups = await Promise.all(names.map(async (n) => new File([await openAsBlob(path.join(dir, n))], n)));
  const toSend = closeupsToSend(closeups);
  const frontal = new File([await openAsBlob(frontalPath)], path.basename(frontalPath));
  log(`${closeups.length} close-ups added, ${toSend.length} go to 3D`);

  // The wall API jobs: new ones, as the app makes them, or finished ones given with --jobs.
  let a2d: Analysis, a3dId: string;
  if (options.get("jobs")) {
    const [id2d, id3d] = options.get("jobs")!.split(",");
    a2d = await call<Analysis>(app, `/api/v1/analyses/${id2d}`);
    const a3d = await call<Analysis>(app, `/api/v1/analyses/${id3d}`);
    if (a2d.status !== "succeeded" || a3d.status !== "succeeded" || a3d.frontal_analysis_id !== id2d)
      throw new Error("--jobs must be a finished 2D job and the finished 3D job made from it.");
    a3dId = id3d;
    log(`using finished jobs 2D ${id2d} and 3D ${id3d}`);
  } else {
    const form2d = new FormData();
    form2d.append("mode", "2d");
    form2d.append("file", frontal, frontal.name);
    const job2d = await call<Analysis>(app, "/api/v1/analyses", { method: "POST", body: form2d });
    a2d = await pollUntil<Analysis>(app, `/api/v1/analyses/${job2d.id}`, ["succeeded", "failed"], "2D");
    if (a2d.status !== "succeeded") throw new Error(`2D failed: ${a2d.error}`);
    const form3d = new FormData();
    form3d.append("mode", "3d");
    form3d.append("frontal_analysis_id", a2d.id);
    for (const photo of toSend) form3d.append("photos", photo, photo.name);
    log(`uploading ${toSend.length} close-ups for 3D`);
    const job3d = await call<Analysis>(app, "/api/v1/analyses", { method: "POST", body: form3d });
    a3dId = job3d.id;
  }

  // The originals go to the library while 3D runs, as in the app.
  const session = (await call<{ id: string }>(app, "/library/uploads", { method: "POST" })).id;
  const put = (kind: string, file: File) =>
    call(app, `/library/uploads/${session}/${kind}?name=${encodeURIComponent(file.name)}`, { method: "PUT", body: file });
  await put("frontal", frontal);
  for (const photo of closeups) await put("closeups", photo);
  log(`library session ${session}: frontal photo and ${closeups.length} close-ups uploaded`);

  const a3d = await pollUntil<Analysis>(app, `/api/v1/analyses/${a3dId}`, ["succeeded", "failed"], "3D");
  if (a3d.status !== "succeeded") throw new Error(`3D failed: ${a3d.error}`);

  // Link the picks to 3D, then save and plan at the same time.
  const selection = selectionFromPicks(a2d, JSON.parse(await readFile(need("picks"), "utf-8")));
  const linked = await call<{ scene: unknown; hold_map: unknown[]; unmatched_frontal_hold_ids: string[] }>(
    app, `/api/v1/analyses/${a3dId}/frontal-planner-input`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(selection) });
  log(`linked ${linked.hold_map.length} of ${selection.hold_ids.length} picks to 3D`);
  if (linked.unmatched_frontal_hold_ids.length) throw new Error(`Picks not found in 3D: ${linked.unmatched_frontal_hold_ids.join(", ")}`);
  const clean = (key: string) => options.get(key)?.trim() || null;
  const request = {
    name: need("name"), grade: clean("grade"), color: clean("color"), gym: clean("gym"), wall: clean("wall"), uploaded_by: clean("by"),
    analysis_2d_id: a2d.id, analysis_3d_id: a3dId, selection, sent_closeups: toSend.map((f) => f.name), replaces: null,
  };
  const [saved, planned] = await Promise.all([
    call<{ id: string; hold_count: number }>(app, `/library/uploads/${session}/save`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
    }).then((route) => (log(`saved route ${route.id} (${route.hold_count} holds)`), route)),
    plan(app, linked.scene),
  ]);
  await call(app, `/library/uploads/${session}`, { method: "DELETE" });

  const listed = (await call<{ routes: { id: string }[] }>(app, "/library/routes")).routes.map((r) => r.id);
  if (!listed.includes(saved.id)) throw new Error("The saved route isn't listed.");
  log(`route ${saved.id} is listed; the plan of the new route ${planned.status}`);
}

/**
 * The plan command: a stored route planned through /library and /planner only.
 *
 * @param app - The app server's URL.
 * @param id - The route ID, or undefined for the newest route.
 * @param expectWallDown - Whether to check first that the wall API can't be reached.
 * @returns Nothing; throws unless the planner finds a beta.
 */
async function planStored(app: string, id: string | undefined, expectWallDown: boolean): Promise<void> {
  const routes = (await call<{ routes: { id: string; name: string }[] }>(app, "/library/routes")).routes;
  const routeId = id ?? routes[0]?.id;
  if (!routeId) throw new Error("The library has no routes.");
  const record = await call<{ name: string; uploaded_at: string; source: { wall_api: { analysis_3d_id: string } } }>(app, `/library/routes/${routeId}`);
  log(`route ${routeId}: ${record.name}, uploaded ${record.uploaded_at}`);

  if (expectWallDown) {
    // The same request the app would make for this route's 3D job, if it needed the wall API.
    const res = await fetch(`${app}/api/v1/analyses/${record.source.wall_api.analysis_3d_id}`).catch(() => null);
    if (res && res.ok) throw new Error("The wall API is still reachable; stop it first to show no reconstruction is involved.");
    log(`wall API unreachable through the app (${res ? `HTTP ${res.status}` : "no answer"}), as expected`);
  }

  // What the start screen, result screen and 3D view load for a stored route.
  for (const name of ["thumb.jpg", "frontal/prepared.jpg", "frontal/analysis2d.json", "link.json", "wall.glb"]) {
    const res = await fetch(`${app}/library/routes/${routeId}/files/${name}`);
    const bytes = (await res.arrayBuffer()).byteLength;
    if (!res.ok || !bytes) throw new Error(`${name} answered ${res.status}`);
    log(`${name}: ${(bytes / 1024).toFixed(0)} KB`);
  }
  const scene = await call<unknown>(app, `/library/routes/${routeId}/files/planner_input.json`);
  const done = await plan(app, scene);
  if (done.status !== "succeeded") throw new Error(`The planner answered ${done.status}.`);
}

/**
 * Run the command given on the command line.
 *
 * @returns Nothing; sets a non-zero exit code on failure.
 */
async function main(): Promise<void> {
  const { command, positional, options } = parseArgs(process.argv.slice(2));
  const app = (options.get("app") || "http://127.0.0.1:5173").replace(/\/$/, "");
  if (command === "seed") await seed(app, options);
  else if (command === "plan") await planStored(app, positional[0], options.has("expect-wall-down"));
  else throw new Error("Usage: node scripts/library_e2e.ts seed|plan … (see the comment at the top of the script)");
}

main().catch((error) => {
  log(`FAILED: ${(error as Error).message}`);
  process.exitCode = 1;
});
