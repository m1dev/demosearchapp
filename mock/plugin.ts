// Mock wall API and planner API for developing without the GPU laptop.
//
// Enabled with MOCK_WALL_API=1 and/or MOCK_PLANNER=1 (npm run dev:mock). The shapes follow
// hold_detection's docs/web-app-spec.md and openapi.json, and the planner's planner/api.py.
// The wall is a fixed fixture (mock/fixtures/wall.json, built from the planner's wall C test
// routes by scripts/build_mock_fixture.py), whatever photos are uploaded.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin, Connect } from "vite";
import { mockBeta, type PlannerScene } from "./planner.ts";

interface FrontalHold {
  id: string;
  hold_id: string | null;
  cx: number;
  cy: number;
  w: number;
  h: number;
  mean_color: [number, number, number];
  object_kind: "hold" | "volume";
}
interface Fixture {
  image: { width: number; height: number };
  frontal: FrontalHold[];
  scene3d: PlannerScene;
  bolt_spacing_px: number;
}

const fixture: Fixture = JSON.parse(readFileSync(new URL("./fixtures/wall.json", import.meta.url), "utf-8"));
const wallGlb = readFileSync(new URL("./fixtures/wall.glb", import.meta.url));
// One selectable hold the "3D reconstruction" misses, to exercise unmatched holds in the UI.
const MISSED_3D = new Set(["yellow_v3_holds.007"]);
const PHOTO_EXT = /\.(heic|heif|jpe?g|png|webp)$/i;

interface Job {
  id: string;
  mode: "2d" | "3d";
  created: number;
  seconds: number;
  frontal_analysis_id?: string;
  photoCount?: number;
}
interface Plan {
  id: string;
  created: number;
  seconds: number;
  beta: ReturnType<typeof mockBeta>;
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

async function readForm(req: IncomingMessage): Promise<FormData> {
  const body = await readBody(req);
  const request = new Request("http://mock/", {
    method: "POST",
    headers: { "content-type": req.headers["content-type"] ?? "" },
    body: new Uint8Array(body),
  });
  return request.formData();
}

function scene2d() {
  const { width, height } = fixture.image;
  return {
    schema_version: "5.0",
    analysis_mode: "2d",
    units: "normalized_image",
    up_axis: null,
    wall_bottom_height: null,
    wall: { glb_path: null, glb_up_axis: null, scale_m_per_unit: null },
    holds: fixture.frontal.map((f) => ({
      id: f.id,
      position: [f.cx / width, f.cy / height],
      position_glb: null,
      height_m: null,
      hold_type: f.object_kind === "volume" ? "volume" : "unknown",
      hold_type_confidence: null,
      mean_color: f.mean_color,
      object_kind: f.object_kind,
      observation_ids: [`frame_00000:${f.id}`],
    })),
    observations: fixture.frontal.map((f) => ({
      id: `frame_00000:${f.id}`,
      frame_id: "frame_00000",
      detection_confidence: 0.9,
      bbox_xyxy: [f.cx - f.w / 2, f.cy - f.h / 2, f.cx + f.w / 2, f.cy + f.h / 2].map((v) => Math.round(v * 10) / 10),
    })),
    start_hold_ids: [],
    top_hold_id: null,
  };
}

function scene3d(jobId: string) {
  return {
    ...fixture.scene3d,
    schema_version: "5.0",
    analysis_mode: "3d",
    wall: { glb_path: `/api/v1/analyses/${jobId}/wall.glb`, glb_up_axis: "y", scale_m_per_unit: 1 },
    frontal_frame_id: "frame_00046",
    holds: fixture.scene3d.holds.map((h) => ({ ...h, position_glb: h.position })),
  };
}

// A synthetic "prepared frontal photo": plywood, the bolt-hole grid and the holds.
function frontalSvg(): string {
  const { width, height } = fixture.image;
  const step = fixture.bolt_spacing_px;
  const bolts: string[] = [];
  for (let y = step / 2; y < height; y += step)
    for (let x = step / 2; x < width; x += step) bolts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.5"/>`);
  const holds = fixture.frontal.map((f) => {
    const [r, g, b] = f.mean_color;
    const fill = `rgb(${r},${g},${b})`;
    if (f.object_kind === "volume")
      return `<polygon points="${f.cx - f.w / 2},${f.cy + f.h / 2} ${f.cx},${f.cy - f.h / 2} ${f.cx + f.w / 2},${f.cy + f.h / 2}" fill="${fill}" stroke="#0004" stroke-width="2"/>`;
    return `<ellipse cx="${f.cx}" cy="${f.cy}" rx="${f.w / 2.3}" ry="${f.h / 2.3}" fill="${fill}" stroke="#0005" stroke-width="2"/><circle cx="${f.cx}" cy="${f.cy}" r="3" fill="#0006"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<defs><linearGradient id="wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#d9c3a0"/><stop offset="1" stop-color="#c4a87f"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#wood)"/>
<g fill="#5a4a36">${bolts.join("")}</g>
${holds.join("\n")}
<text x="12" y="${height - 14}" font-family="sans-serif" font-size="18" fill="#5a4a36">MOCK WALL · not a real photo</text>
</svg>`;
}

function jobStatus(job: Job) {
  const elapsed = (Date.now() - job.created) / 1000;
  const base = { id: job.id, mode: job.mode, status_url: `/api/v1/analyses/${job.id}` };
  if (elapsed < 1) return { ...base, status: "queued" };
  if (elapsed < job.seconds) return { ...base, status: "running" };
  if (job.mode === "2d") {
    const { width, height } = fixture.image;
    return {
      ...base,
      status: "succeeded",
      result_source: "replay",
      scene: scene2d(),
      image: { width, height, gravity_available: true },
      image_url: `/api/v1/analyses/${job.id}/image.jpg`,
      glb_url: null,
    };
  }
  return {
    ...base,
    status: "succeeded",
    result_source: "replay",
    scene: scene3d(job.id),
    image: null,
    image_url: null,
    glb_url: `/api/v1/analyses/${job.id}/wall.glb`,
    frontal_analysis_id: job.frontal_analysis_id,
  };
}

function frontalPlannerInput(selection: { hold_ids?: string[]; start_hold_ids?: string[]; top_hold_id?: string }) {
  const { hold_ids = [], start_hold_ids = [], top_hold_id } = selection;
  if (hold_ids.length < 2) return [422, { detail: "Select at least two holds" }] as const;
  if (start_hold_ids.length < 1 || start_hold_ids.length > 2) return [422, { detail: "Give one or two start holds" }] as const;
  if (!top_hold_id || !hold_ids.includes(top_hold_id)) return [422, { detail: "The finish hold must be among the selected holds" }] as const;
  if (start_hold_ids.includes(top_hold_id)) return [422, { detail: "The finish hold cannot also be a start hold" }] as const;
  const byId = new Map(fixture.frontal.map((f) => [f.id, f]));
  const hold_map: { frontal_hold_id: string; hold_id: string; method: "box" | "projection"; iou: number | null }[] = [];
  const unmatched: string[] = [];
  for (const [i, id] of hold_ids.entries()) {
    const f = byId.get(id);
    if (!f) return [422, { detail: `Unknown frontal hold ${id}` }] as const;
    if (!f.hold_id || MISSED_3D.has(f.hold_id)) unmatched.push(id);
    else
      hold_map.push(i % 5 === 4
        ? { frontal_hold_id: id, hold_id: f.hold_id, method: "projection", iou: null }
        : { frontal_hold_id: id, hold_id: f.hold_id, method: "box", iou: Math.round((0.7 + ((i * 37) % 25) / 100) * 100) / 100 });
  }
  const to3d = new Map(hold_map.map((m) => [m.frontal_hold_id, m.hold_id]));
  // Same wording as hold_detection's scene/frontal_match.py.
  const missing = [...start_hold_ids, top_hold_id].filter((id) => !to3d.has(id));
  if (missing.length)
    return [422, { detail: `These start or finish holds were not found in 3D: ${missing.join(", ")}. Pick other start or finish holds.` }] as const;
  const wanted = new Set(hold_map.map((m) => m.hold_id));
  const starts = start_hold_ids.map((id) => to3d.get(id)!);
  const top = to3d.get(top_hold_id)!;
  const scene: PlannerScene = {
    ...fixture.scene3d,
    holds: fixture.scene3d.holds
      .filter((h) => wanted.has(h.id))
      .map((h) => ({ ...h, is_start: starts.includes(h.id), is_top: h.id === top })),
    start_hold_ids: starts,
    top_hold_id: top,
  };
  return [200, {
    scene,
    hold_map,
    unmatched_frontal_hold_ids: unmatched,
    calibration: { scale_source: "bolt_grid", up_source: "photo_gravity" },
    result_source: "replay",
  }] as const;
}

export function mockApis(options: { wall: boolean; planner: boolean; env: Record<string, string | undefined> }): Plugin {
  const jobs = new Map<string, Job>();
  const plans = new Map<string, Plan>();
  const seconds2d = Number(options.env.MOCK_2D_SECONDS ?? 3);
  const seconds3d = Number(options.env.MOCK_3D_SECONDS ?? 20);

  const wall: Connect.NextHandleFunction = async (req, res, next) => {
    const url = new URL(req.url ?? "/", "http://mock");
    const path = url.pathname.replace(/^\/api\/v1\/analyses/, "");
    try {
      if (req.method === "POST" && path === "") {
        const form = await readForm(req);
        const mode = form.get("mode");
        if (mode === "2d") {
          const file = form.get("file");
          if (!(file instanceof File)) return send(res, 422, { detail: "Send one file, or a 3D photo set as photos parts" });
          if (!PHOTO_EXT.test(file.name)) return send(res, 415, { detail: "Upload a photo for 2D, and a video or photos for 3D" });
          const job: Job = { id: randomUUID(), mode: "2d", created: Date.now(), seconds: seconds2d };
          jobs.set(job.id, job);
          return send(res, 202, { id: job.id, mode: "2d", status: "queued", status_url: `/api/v1/analyses/${job.id}` });
        }
        if (mode === "3d") {
          const photos = form.getAll("photos").filter((p): p is File => p instanceof File);
          const frontalId = String(form.get("frontal_analysis_id") ?? "");
          const frontal = jobs.get(frontalId);
          if (!frontal || frontal.mode !== "2d") return send(res, 422, { detail: "Unknown frontal analysis" });
          if (jobStatus(frontal).status !== "succeeded") return send(res, 409, { detail: "The frontal analysis must complete first" });
          if (photos.some((p) => !PHOTO_EXT.test(p.name))) return send(res, 415, { detail: "Upload a photo for 2D, and a video or photos for 3D" });
          if (photos.length < 2) return send(res, 422, { detail: "3D needs at least three overlapping photos" });
          const job: Job = { id: randomUUID(), mode: "3d", created: Date.now(), seconds: seconds3d, frontal_analysis_id: frontalId, photoCount: photos.length };
          jobs.set(job.id, job);
          return send(res, 202, { id: job.id, mode: "3d", status: "queued", status_url: `/api/v1/analyses/${job.id}` });
        }
        return send(res, 422, [{ loc: ["body", "mode"], msg: "Input should be '2d' or '3d'", type: "literal_error" }]);
      }
      const match = path.match(/^\/([0-9a-f-]{36})(\/image\.jpg|\/wall\.glb|\/frontal-planner-input)?$/);
      const job = match ? jobs.get(match[1]) : undefined;
      if (!match || !job) return send(res, 404, { detail: "Unknown analysis" });
      const status = jobStatus(job);
      if (req.method === "GET" && !match[2]) return send(res, 200, status);
      if (req.method === "GET" && match[2] === "/image.jpg") {
        if (job.mode !== "2d" || status.status !== "succeeded") return send(res, 404, { detail: "A completed 2D analysis is required" });
        res.writeHead(200, { "Content-Type": "image/svg+xml" });
        return res.end(frontalSvg());
      }
      if (req.method === "GET" && match[2] === "/wall.glb") {
        if (job.mode !== "3d" || status.status !== "succeeded") return send(res, 404, { detail: "A completed 3D wall is required" });
        res.writeHead(200, { "Content-Type": "model/gltf-binary" });
        return res.end(wallGlb);
      }
      if (req.method === "POST" && match[2] === "/frontal-planner-input") {
        if (job.mode !== "3d") return send(res, 422, { detail: "Frontal planner input requires a 3D analysis" });
        if (status.status !== "succeeded") return send(res, 409, { detail: "The analysis must complete before preparing planner input" });
        const [code, body] = frontalPlannerInput(JSON.parse((await readBody(req)).toString() || "{}"));
        return send(res, code, body);
      }
      next();
    } catch (error) {
      send(res, 500, { detail: `Mock wall API error: ${(error as Error).message}` });
    }
  };

  const planner: Connect.NextHandleFunction = async (req, res) => {
    const path = new URL(req.url ?? "/", "http://mock").pathname;
    if (req.method === "POST" && path === "/plans") {
      const payload = JSON.parse((await readBody(req)).toString() || "{}");
      const scene = payload.scene as PlannerScene | undefined;
      if (!scene || scene.analysis_mode === "2d" || scene.units !== "meters" || scene.up_axis !== "y")
        return send(res, 422, { detail: "The planner requires a metric 3D scene with Y up." });
      const plan: Plan = { id: randomUUID(), created: Date.now(), seconds: 4, beta: mockBeta(scene) };
      plans.set(plan.id, plan);
      return send(res, 202, { id: plan.id, status: "queued", status_url: `/plans/${plan.id}` }, { Location: `/plans/${plan.id}` });
    }
    const match = path.match(/^\/plans\/([0-9a-f-]{36})$/);
    const plan = match ? plans.get(match[1]) : undefined;
    if (req.method !== "GET" || !plan) return send(res, 404, { detail: "Unknown plan." });
    const elapsed = (Date.now() - plan.created) / 1000;
    const base = { id: plan.id, status_url: `/plans/${plan.id}` };
    if (elapsed < 1) return send(res, 200, { ...base, status: "queued" });
    if (elapsed < plan.seconds) return send(res, 200, { ...base, status: "running" });
    return send(res, 200, { ...base, status: plan.beta.betas.length ? "succeeded" : "no_route", beta: plan.beta });
  };

  const install = (middlewares: Connect.Server) => {
    if (options.wall) middlewares.use("/api/v1/analyses", (req, res, next) => {
      // Connect strips the mount path; restore it for the router above.
      req.url = "/api/v1/analyses" + (req.url === "/" ? "" : req.url);
      wall(req, res, next);
    });
    if (options.planner) middlewares.use("/planner", planner);
  };

  return {
    name: "demosearch-mock-apis",
    configureServer(server) {
      install(server.middlewares);
      if (options.wall || options.planner)
        server.config.logger.info(`  [demosearch] mock ${[options.wall && "wall API", options.planner && "planner API"].filter(Boolean).join(" and ")}`);
    },
    configurePreviewServer(server) {
      install(server.middlewares);
    },
  };
}
