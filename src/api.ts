// Calls to both APIs through this app's own origin. The dev/preview server proxies /api/v1 to the
// wall API and /planner to the planner API and adds the bearer tokens (see vite.config.ts).
import type { AcceptedJob, AnalysisStatus, BodyProfile, FrontalPlannerInput, PlanStatus } from "./types";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly jobId?: string) {
    super(message);
  }
}

/** Turn an error response into one readable sentence. FastAPI sends detail as a string or a list. */
export async function errorFromResponse(res: Response, what: string): Promise<ApiError> {
  let detail = "";
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") detail = body.detail;
    else if (Array.isArray(body?.detail ?? body))
      detail = (body.detail ?? body).map((issue: { loc?: unknown[]; msg?: string }) =>
        `${(issue.loc ?? []).filter((p) => p !== "body").join(".")}: ${issue.msg}`).join("; ");
  } catch {
    /* not JSON */
  }
  return new ApiError(describeStatus(res.status, detail, what), res.status);
}

export function describeStatus(status: number, detail: string, what: string): string {
  switch (status) {
    case 401:
      return `${what}: the server rejected the API token. Check the token in .env.local and restart the app server.`;
    case 413:
      return `${what}: the upload is larger than the server allows (200 MiB by default). Use fewer or smaller photos.`;
    case 415:
      return `${what}: unsupported file type. ${detail || "Use .heic, .heif, .jpg, .jpeg, .png or .webp photos."}`;
    case 429:
      return `${what}: the queue is full. Try again in a few seconds.`;
    default:
      return `${what}: ${detail || `HTTP ${status}`}`;
  }
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  });

/**
 * POST multipart form data with upload progress (fetch has none). Large 3D uploads take a while
 * on Wi-Fi, so the climber sees a percentage. Browsers set Content-Length for FormData, which the
 * wall API requires.
 */
export function uploadForm(url: string, form: FormData, what: string, onProgress?: (fraction: number) => void,
  signal?: AbortSignal): Promise<AcceptedJob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.responseType = "text";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = async () => {
      const response = new Response(xhr.responseText, { status: xhr.status });
      if (xhr.status === 202 || xhr.status === 200) resolve(JSON.parse(xhr.responseText));
      else reject(await errorFromResponse(response, what));
    };
    xhr.onerror = () => reject(new ApiError(`${what}: the network request failed. Is the app server running?`, 0));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    xhr.send(form);
  });
}

export function submit2d(frontal: File, signal?: AbortSignal) {
  const form = new FormData();
  form.append("mode", "2d");
  form.append("file", frontal, frontal.name);
  return uploadForm("/api/v1/analyses", form, "Frontal photo upload", undefined, signal);
}

export function submit3d(frontalAnalysisId: string, photos: File[], onProgress: (f: number) => void, signal?: AbortSignal) {
  const form = new FormData();
  form.append("mode", "3d");
  form.append("frontal_analysis_id", frontalAnalysisId);
  for (const photo of photos) form.append("photos", photo, photo.name);
  return uploadForm("/api/v1/analyses", form, "Close-up upload", onProgress, signal);
}

/** Poll a status URL about once per second until the job reaches a final state. */
export async function poll<T extends { status: string }>(url: string, done: (s: T) => boolean, onUpdate: (s: T) => void,
  what: string, signal?: AbortSignal, intervalMs = 1000): Promise<T> {
  let failures = 0;
  for (;;) {
    let res: Response;
    try {
      res = await fetch(url, { signal, cache: "no-store" });
    } catch (error) {
      if ((error as Error).name === "AbortError") throw error;
      // Brief network hiccups (laptop Wi-Fi) should not lose a 5-minute job.
      if (++failures > 10) throw new ApiError(`${what}: lost contact with the server.`, 0);
      await sleep(2000, signal);
      continue;
    }
    if (!res.ok) {
      if (res.status >= 500 && ++failures <= 10) {
        await sleep(2000, signal);
        continue;
      }
      throw await errorFromResponse(res, what);
    }
    failures = 0;
    const state = (await res.json()) as T;
    onUpdate(state);
    if (done(state)) return state;
    await sleep(intervalMs, signal);
  }
}

export const pollAnalysis = (url: string, onUpdate: (s: AnalysisStatus) => void, what: string, signal?: AbortSignal) =>
  poll<AnalysisStatus>(url, (s) => s.status === "succeeded" || s.status === "failed", onUpdate, what, signal);

export async function frontalPlannerInput(analysis3dId: string, selection: { hold_ids: string[]; start_hold_ids: string[]; top_hold_id: string },
  signal?: AbortSignal): Promise<FrontalPlannerInput> {
  const res = await fetch(`/api/v1/analyses/${analysis3dId}/frontal-planner-input`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(selection),
    signal,
  });
  if (!res.ok) throw await errorFromResponse(res, "Linking the route to 3D");
  return res.json();
}

/** Queue a plan, honouring Retry-After while the planner queue is full. */
export async function submitPlan(scene: unknown, budget: number, body: BodyProfile | null, signal?: AbortSignal): Promise<PlanStatus> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("/planner/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ? { scene, budget, body } : { scene, budget }),
      signal,
    });
    if (res.status === 429 && attempt < 30) {
      await sleep(Number(res.headers.get("Retry-After") ?? 5) * 1000, signal);
      continue;
    }
    if (!res.ok) throw await errorFromResponse(res, "Planner");
    return res.json();
  }
}

export const pollPlan = (status_url: string, onUpdate: (s: PlanStatus) => void, signal?: AbortSignal) =>
  poll<PlanStatus>(`/planner${status_url}`, (s) => ["succeeded", "no_route", "failed"].includes(s.status), onUpdate,
    "Planner", signal);
