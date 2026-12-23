import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, frontalPlannerInput, pollAnalysis, pollPlan, submit2d, submit3d, submitPlan } from "./api";
import { closeupsToSend, MAX_CLOSEUPS, sampleEvenly } from "./files";
import { holdBoxes, routeColour } from "./scene";
import type { AnalysisStatus, BodyProfile, FrontalPlannerInput, PlanStatus } from "./types";
import { uploadDateTime } from "./routeTime";
import { libraryStatus, loadRoute, RouteUpload, type LibraryStatus, type LoadedRoute, type RouteDetails } from "./library";
import { StartScreen } from "./components/StartScreen";
import { rememberedDetails, RouteDetailsScreen } from "./components/RouteDetailsScreen";
import { UploadScreen } from "./components/UploadScreen";
import { HoldPicker, type Selection } from "./components/HoldPicker";
import { StatusScreen, type Stage } from "./components/StatusScreen";
import { LinkScreen } from "./components/LinkScreen";
import { ResultScreen } from "./components/ResultScreen";
import type { Climb, Marker } from "./components/Wall3D";

// three.js is large: load the 3D viewer only when it is opened.
const Wall3D = lazy(() => import("./components/Wall3D"));

type Phase = "start" | "upload" | "picker" | "details" | "planning" | "result";
type PlanStage = "waiting3d" | "linking" | "confirm" | "planning";

interface ThreeD {
  upload: number | null; // fraction of the close-ups sent
  status: AnalysisStatus | null;
  id: string | null;
  error: string | null;
  startedAt: number | null;
  runningSince: number | null;
  photos: File[]; // the close-ups sent to this 3D job: at most 48 of the climber's
}
const NO_3D: ThreeD = { upload: null, status: null, id: null, error: null, startedAt: null, runningSince: null, photos: [] };
const EMPTY: Selection = { holds: [], starts: [], finish: null };

/** Saving a new route to the library: off (or unavailable), waiting, saving, saved or failed. */
interface SaveState {
  state: "off" | "saving" | "saved" | "failed";
  message: string | null;
}
const SAVE_OFF: SaveState = { state: "off", message: null };

const isAbort = (e: unknown) => (e as Error)?.name === "AbortError";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function clock(since: number | null, now: number) {
  if (!since) return "";
  const s = Math.max(0, Math.round((now - since) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("start");
  const [frontal, setFrontal] = useState<File | null>(null);
  const [closeups, setCloseups] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [a2d, setA2d] = useState<AnalysisStatus | null>(null);
  const [threeD, setThreeD] = useState<ThreeD>(NO_3D);
  const [selection, setSelection] = useState<Selection>(EMPTY);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [problemHolds, setProblemHolds] = useState<string[]>([]);
  const [link, setLink] = useState<FrontalPlannerInput | null>(null);
  const [planStage, setPlanStage] = useState<PlanStage | null>(null);
  const [plan, setPlan] = useState<PlanStatus | null>(null);
  const [planStartedAt, setPlanStartedAt] = useState<number | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  // The planner's demo climber, and 500 search states: the planner API's maximum and its default.
  // Wall C needs up to 361 (yellow); fewer states end in no_route on real routes.
  const budget = 500;
  const body: BodyProfile | null = null;
  const [show3dStatus, setShow3dStatus] = useState(false);
  // The planner move the 3D wall opens at (0 = the start), or null while it is closed.
  const [show3d, setShow3d] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const abort = useRef(new AbortController());
  const planAbort = useRef<AbortController | null>(null);
  // The route library: whether new routes can be saved, the stored route being planned, the new
  // route's details and upload, and the route saved from this upload (replaced if picks change).
  const [library, setLibrary] = useState<LibraryStatus | null>(null);
  const [stored, setStored] = useState<LoadedRoute | null>(null);
  const [details, setDetails] = useState<RouteDetails | null>(null);
  const [save, setSave] = useState<SaveState>(SAVE_OFF);
  const upload = useRef<RouteUpload | null>(null);
  const savedId = useRef<string | null>(null);
  const lastDetails = useRef<RouteDetails | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const closeupsRef = useRef<File[]>([]);
  closeupsRef.current = closeups;

  useEffect(() => {
    void libraryStatus().then(setLibrary);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const boxes = useMemo(() => (a2d?.status === "succeeded" ? holdBoxes(a2d) : []), [a2d]);
  const missing = useMemo(() => new Set(link?.unmatched_frontal_hold_ids ?? []), [link]);
  const backdrop = a2d?.image_url ?? null;

  const start3d = useCallback(async (frontalId: string, photos: File[]) => {
    const signal = abort.current.signal;
    setThreeD({ ...NO_3D, photos, upload: 0, startedAt: Date.now() });
    try {
      const job = await submit3d(frontalId, photos, (f) => setThreeD((t) => ({ ...t, upload: f })), signal);
      setThreeD((t) => ({ ...t, upload: 1, id: job.id }));
      // The originals go to the library after the 3D upload, so they don't slow it down.
      upload.current?.addCloseups(closeupsRef.current);
      const final = await pollAnalysis(job.status_url, (s) => setThreeD((t) => ({
        ...t, status: s, runningSince: t.runningSince ?? (s.status === "running" ? Date.now() : null),
      })), "3D reconstruction", signal);
      if (final.status === "failed")
        setThreeD((t) => ({ ...t, error: `3D reconstruction failed: ${final.error ?? "no reason given"} (job ${final.id})` }));
    } catch (e) {
      if (!isAbort(e)) setThreeD((t) => ({ ...t, error: message(e) }));
    }
  }, []);

  const startUpload = async () => {
    if (!frontal) return;
    const signal = abort.current.signal;
    setBusy(true);
    setUploadError(null);
    setUploadStatus("Uploading the photo…");
    try {
      const job = await submit2d(frontal, signal);
      const started = Date.now();
      const final = await pollAnalysis(job.status_url, (s) => {
        setUploadStatus(s.status === "queued" ? "Waiting for the wall server…" : `Finding holds… ${clock(started, Date.now())}`);
      }, "Hold detection", signal);
      if (final.status === "failed") throw new ApiError(`Hold detection failed: ${final.error ?? "no reason given"} (job ${final.id})`, 200, final.id);
      if (!final.scene || !final.image || !final.image_url) throw new ApiError(`Hold detection returned no image or holds (job ${final.id})`, 200, final.id);
      setA2d(final);
      setSelection(EMPTY);
      setLink(null);
      setPhase("picker");
      // Keep the original photos for the library while the climber picks.
      const status = library ?? await libraryStatus();
      if (status.saving) {
        try {
          upload.current = await RouteUpload.open();
          upload.current.addFrontal(frontal);
        } catch (e) {
          setSave({ state: "failed", message: `This route can't be saved: ${message(e)}` });
        }
      }
      // The 3D job starts right away; it usually finishes while the climber picks.
      void start3d(final.id, closeupsToSend(closeups));
    } catch (e) {
      if (!isAbort(e)) setUploadError(message(e));
    } finally {
      setBusy(false);
      setUploadStatus(null);
    }
  };

  const plannerRun = useCallback(async (linked: FrontalPlannerInput, signal: AbortSignal) => {
    setPlanStage("planning");
    setPlanStartedAt(Date.now());
    setPlan(null);
    try {
      const queued = await submitPlan(linked.scene, budget, body, signal);
      setPlan(queued);
      const final = await pollPlan(queued.status_url, setPlan, signal);
      if (final.status === "failed") {
        setPlanError(`The planner failed: ${final.error ?? "no reason given"} (plan ${final.id})`);
        return;
      }
      setPlanStage(null);
      setPhase("result");
    } catch (e) {
      if (!isAbort(e)) setPlanError(message(e));
    }
  }, [budget, body]);

  /**
   * Save the route to the library once its picks are linked to 3D, in the background while the
   * planner runs. The server links the picks again itself, so what is stored comes from the wall
   * API, not from the browser. A route saved earlier from this upload is replaced, so changing the
   * picks never leaves two copies.
   */
  const saveLinked = useCallback(() => {
    const up = upload.current;
    if (!up || !details || !a2d || !threeD.id || !selection.finish) return;
    const jobs = {
      analysis_2d_id: a2d.id, analysis_3d_id: threeD.id,
      selection: { hold_ids: selection.holds, start_hold_ids: selection.starts, top_hold_id: selection.finish },
      sent_closeups: threeD.photos.map((f) => f.name),
    };
    setSave({ state: "saving", message: null });
    saving.current = saving.current.then(async () => {
      try {
        const route = await up.save(details, { ...jobs, replaces: savedId.current });
        savedId.current = route.id;
        setSave({ state: "saved", message: null });
      } catch (e) {
        setSave({ state: "failed", message: `Not saved to your routes: ${message(e)}` });
      }
    });
  }, [details, a2d, threeD.id, threeD.photos, selection]);

  const runLink = useCallback(async () => {
    if (!threeD.id || !selection.finish) return;
    planAbort.current?.abort();
    const controller = new AbortController();
    planAbort.current = controller;
    setPlanError(null);
    setPlanStage("linking");
    try {
      const linked = await frontalPlannerInput(threeD.id, {
        hold_ids: selection.holds, start_hold_ids: selection.starts, top_hold_id: selection.finish,
      }, controller.signal);
      setLink(linked);
      if (linked.unmatched_frontal_hold_ids.length) setPlanStage("confirm");
      else {
        saveLinked();
        void plannerRun(linked, controller.signal);
      }
    } catch (e) {
      if (isAbort(e)) return;
      // A start or finish hold without a 3D match, or missing calibration: back to the picker.
      const text = message(e);
      const culprits = [...selection.starts, selection.finish].filter((id): id is string => !!id && text.includes(id));
      setProblemHolds(culprits);
      setPickerError(culprits.length
        ? `${culprits.length === 1 ? "The start or finish hold marked in red isn’t" : "The start or finish holds marked in red aren’t"} in the 3D wall. Pick another hold nearby, or mark a different start or finish.`
        : text);
      setPlanStage(null);
      setPhase("picker");
    }
  }, [threeD.id, selection, plannerRun, saveLinked]);

  // "Plan my beta" waits for the 3D job when it is still running.
  useEffect(() => {
    if (phase === "planning" && planStage === "waiting3d" && threeD.status?.status === "succeeded") void runLink();
  }, [phase, planStage, threeD.status, runLink]);

  const startPlanning = () => {
    setPickerError(null);
    setProblemHolds([]);
    setPlan(null);
    setPlanError(null);
    setPhase("planning");
    setPlanStage("waiting3d");
  };

  // "Plan my beta": the first time, ask for the route's details when it will be saved.
  const onPlan = () => {
    if (upload.current && !details) setPhase("details");
    else startPlanning();
  };

  const detailsDefaults = (): RouteDetails => {
    if (lastDetails.current) return lastDetails.current;
    const colour = routeColour(boxes.filter((b) => selection.holds.includes(b.id)));
    const name = colour ? `${colour[0].toUpperCase()}${colour.slice(1)} route` : "My route";
    return { name, grade: null, color: colour, ...rememberedDetails() };
  };

  /** Open a stored route and send its route JSON to the planner: no 2D, 3D or linking. */
  const openStored = async (id: string) => {
    const route = await loadRoute(id);
    planAbort.current?.abort();
    const controller = new AbortController();
    planAbort.current = controller;
    setStored(route);
    setA2d(route.analysis);
    setSelection(route.selection);
    setLink(route.link);
    setSave(SAVE_OFF);
    setPlanError(null);
    setPhase("planning");
    void plannerRun(route.link, controller.signal);
  };

  // "Add close-ups of that spot": keep every new photo (48 at most), thin the ones sent last time
  // evenly to make room, and run 3D again. Planning continues once it is done.
  const addCloseupsAndRebuild = (files: File[]) => {
    if (!a2d) return;
    const seen = new Set(closeups.map((f) => `${f.name}:${f.size}`));
    const added = files.filter((f) => !seen.has(`${f.name}:${f.size}`));
    const fresh = sampleEvenly(added, MAX_CLOSEUPS);
    const kept = sampleEvenly(threeD.photos.length ? threeD.photos : closeupsToSend(closeups), MAX_CLOSEUPS - fresh.length);
    const next = [...kept, ...fresh];
    setCloseups([...closeups, ...added]);
    setLink(null);
    void start3d(a2d.id, next);
    setPhase("planning");
    setPlanStage("waiting3d");
  };

  /** Stop the jobs of this route and close its library upload (routes saved from it stay). */
  const resetRoute = () => {
    abort.current.abort();
    planAbort.current?.abort();
    abort.current = new AbortController();
    void upload.current?.discard();
    upload.current = null;
    savedId.current = null;
    if (details) lastDetails.current = details;
    setDetails(null);
    setStored(null);
    setSave(SAVE_OFF);
    setA2d(null);
    setThreeD(NO_3D);
    setSelection(EMPTY);
    setLink(null);
    setPlan(null);
    setPlanStage(null);
    setPickerError(null);
    setPlanError(null);
    setUploadError(null);
    setShow3d(null);
    setShow3dStatus(false);
  };

  /** Back to the upload screen, keeping the photos; the details form comes back pre-filled. */
  const restart = () => {
    resetRoute();
    setPhase("upload");
  };

  /** Back to the stored routes, forgetting this route's photos and details. */
  const goHome = () => {
    resetRoute();
    setFrontal(null);
    setCloseups([]);
    lastDetails.current = null;
    setPhase("start");
  };

  const backToPicker = () => {
    if (stored) return goHome();
    planAbort.current?.abort();
    setPlanStage(null);
    setShow3dStatus(false);
    setPhase("picker");
  };

  const retry3d = a2d ? () => void start3d(a2d.id, threeD.photos) : undefined;
  const s3 = threeD.status?.status;
  const uploading = threeD.upload !== null && threeD.upload < 1 && !threeD.error;

  // The wall API reports only queued/running, so progress is estimated from the typical run
  // time (6.3 minutes for 46 close-ups on the laptop, 2026-12-08); it holds at 95% until the job ends.
  const TYPICAL_3D_S = 360;
  const est = threeD.error ? 0 : s3 === "succeeded" ? 100 : uploading ? 10 * threeD.upload!
    : s3 === "running" && threeD.runningSince ? Math.min(95, 10 + (85 * (now - threeD.runningSince)) / 1000 / TYPICAL_3D_S) : 10;
  const STAGES: [string, string, number, string][] = [
    ["Placing cameras", "Your frontal photo is always kept", 25, "Finding where each photo was taken from."],
    ["Dense point cloud", "Every hold on the wall, not just yours", 45, "Measuring depth across the whole wall."],
    ["Wall surface", "Mesh of the whole wall", 55, "Joining the points into one surface."],
    ["Up direction", "From your iPhone’s tilt reading", 58, "Reading which way is up from your photo."],
    ["Metre scale", "Bolt-hole grid spacing", 70, "Reading the bolt-hole grid. No tape measure needed."],
    ["Holds in 3D", "Position and size of each hold", 85, "Placing each hold on the wall."],
    ["Grip shapes", "Facing, slope and incut of each hold", 100, "Measuring how each hold can be gripped."],
  ];
  const activeStage = STAGES.find((st) => est < st[2]) ?? STAGES[STAGES.length - 1];
  const buildStages = (): Stage[] => STAGES.map(([title, sub, until], i) => {
    const from = i ? STAGES[i - 1][2] : 10;
    const state: Stage["state"] = s3 === "succeeded" || est >= until ? "done" : threeD.error ? (est >= from ? "failed" : "todo")
      : est >= from && !uploading ? "active" : "todo";
    return { title, sub, state, meta: i === 0 ? `${threeD.photos.length + 1}/${MAX_CLOSEUPS + 1}` : state === "active" && i > 0 ? "…" : "" };
  });
  const threeDShort = threeD.error ? "failed" : `${Math.round(est)}%`;

  const buildScreen = (fromPlan: boolean) => {
    const done = s3 === "succeeded";
    return (
      <StatusScreen
        backdrop={backdrop} step="Step 3 of 4" title={done ? "3D is ready" : "Building 3D"}
        lead={done ? "Your picks can now be linked to the 3D wall." : fromPlan ? "Your beta is planned as soon as it’s done." : "Runs in the background. Keep adjusting your picks."}
        ring={{ percent: est, label: `${Math.round(est)} percent done` }}
        ringTitle={threeD.error ? "Something went wrong" : uploading ? "Uploading close-ups" : done ? "Done" : s3 === "running" ? activeStage[0] : "Waiting for the GPU"}
        ringSub={threeD.error ? "See the message below." : uploading ? `${threeD.photos.length} photos. Keep this page open until it’s sent.` : done ? "Scale and up direction are set."
          : s3 === "running" ? activeStage[3] : "Another job is running on the wall server."}
        stages={buildStages()} error={threeD.error} onBack={backToPicker}
        footer={<>
          {threeD.error && retry3d && <button type="button" className="btn-xl glass-tint" onClick={retry3d}>Upload the close-ups again</button>}
          <button type="button" className="btn-xl glass-btn" onClick={backToPicker}>Back to my route · {selection.holds.length} holds</button>
        </>}
      />
    );
  };

  const saveStage = (): Stage => ({
    title: "Save to your routes", sub: save.message ?? "Route JSON, photos and 3D wall, for planning again later",
    state: save.state === "saved" ? "done" : save.state === "failed" ? "failed" : save.state === "saving" ? "active" : "todo",
    meta: save.state === "saving" ? "…" : "",
  });
  const planStages = (): Stage[] => stored ? [
    { title: "Stored route", sub: `${stored.record.name} · hold features from ${uploadDateTime(stored.record.uploaded_at)}`, state: "done" },
    { title: "Plan the moves", sub: "Hands, feet, body position and effort for each move", meta: plan?.status ?? "sending",
      state: planError ? "failed" : "active" },
  ] : [
    { title: "3D wall", sub: "Metre scale and up direction", state: "done" },
    { title: "Link picks to 3D", meta: link && planStage === "planning" ? `${link.hold_map.length} of ${selection.holds.length}` : "",
      sub: "Each picked hold found in the 3D wall", state: planStage === "linking" ? "active" : "done" },
    ...(save.state === "off" ? [] : [saveStage()]),
    { title: "Plan the moves", sub: "Hands, feet, body position and effort for each move", meta: planStage === "planning" ? plan?.status ?? "sending" : "",
      state: planError ? "failed" : planStage === "planning" ? "active" : "todo" },
  ];

  const planScreen = () => (
    <StatusScreen
      backdrop={backdrop} step={stored ? "Stored route" : "Step 4 of 4"} title="Planning your beta"
      lead={stored ? "Using the route’s stored hold features: no scanning needed." : "Searching for the cheapest sequence of moves for your body."}
      ring={{ percent: null, label: "Planning" }}
      ringTitle={planError ? "Something went wrong" : planStage === "linking" ? "Linking picks to 3D" : plan?.status === "running" ? "Searching moves" : "Queued"}
      ringSub={planError ? "See the message below." : planStage === "linking" ? "Matching your holds to the 3D wall." : `${clock(planStartedAt, now)} so far · usually 1–4 minutes.`}
      stages={planStages()}
      error={planError} onBack={backToPicker}
      footer={<button type="button" className="btn-xl glass-btn" onClick={backToPicker}>{stored ? "Back to your routes" : planError ? "Back to my route" : "Cancel"}</button>}
    />
  );

  // The route's holds in 3D come from the route JSON, which a stored route has too.
  const markers = useMemo((): Marker[] => {
    if (!link) return [];
    const pos = new Map(link.scene.holds.map((h) => [h.id, (h as { position_glb?: [number, number, number] | null }).position_glb ?? null]));
    const starts = new Set(selection.starts), out: Marker[] = [];
    for (const m of link.hold_map) {
      const p = pos.get(m.hold_id);
      if (p) out.push({ position: p, color: m.frontal_hold_id === selection.finish ? "#FF8A3D" : starts.has(m.frontal_hold_id) ? "#5CC8FF" : "#D7F25C" });
    }
    return out;
  }, [link, selection]);
  const normal = useMemo((): [number, number, number] | null => {
    const ns = (threeD.status?.scene?.holds ?? link?.scene.holds ?? []).map((h) => (h as { wall_normal?: number[] | null }).wall_normal).filter((n): n is number[] => !!n && n.length === 3);
    if (!ns.length) return null;
    return [0, 1, 2].map((i) => ns.reduce((s, n) => s + n[i], 0) / ns.length) as [number, number, number];
  }, [threeD.status, link]);
  const glbUrl = stored ? stored.glbUrl : s3 === "succeeded" ? threeD.status?.glb_url ?? null : null;
  // The plan for the 3D wall: the beta (or the best partial attempt on no_route) with its poses,
  // bones, smear spots and the planner scene's holds, all in wall.glb's frame.
  const climb = useMemo((): Climb | null => {
    const beta = plan?.beta;
    const path = plan?.status === "succeeded" ? beta?.betas[0] : beta?.best_partial;
    if (!beta || !path || !link) return null;
    return { path, segments: beta.stick_figure_segments ?? [], smears: beta.smear_spots ?? {}, holds: link.scene.holds, partial: plan?.status !== "succeeded" };
  }, [plan, link]);

  return (
    <div className="app">
      {phase === "start" && <StartScreen status={library} onNew={() => setPhase("upload")} onOpen={openStored} />}
      {phase === "upload" && (
        <UploadScreen frontal={frontal} closeups={closeups} onFrontal={setFrontal} onCloseups={setCloseups}
          onStart={startUpload} busy={busy} status={uploadStatus} error={uploadError} onBack={goHome} />
      )}
      {phase === "details" && (
        <RouteDetailsScreen backdrop={backdrop} initial={detailsDefaults()} holdCount={selection.holds.length}
          onBack={() => setPhase("picker")} onSubmit={(d) => { setDetails(d); startPlanning(); }} />
      )}
      {phase === "picker" && a2d && !show3dStatus && (
        <HoldPicker analysis={a2d} boxes={boxes} selection={selection} onChange={setSelection} missing={missing}
          problemHolds={problemHolds} onPlan={onPlan} onBack={restart} error={pickerError}
          threeDChip={
            <button type="button" className="glass-btn chip" style={{ height: 44, padding: "0 14px", fontWeight: 600, flex: "none" }}
              onClick={() => setShow3dStatus(true)} aria-label={`3D: ${threeDShort}. Show progress`}>
              <span className={`live-dot${threeD.error ? " failed" : s3 === "succeeded" ? " done" : " pulse"}`} />
              <span>3D</span><span className="num" style={{ color: "rgba(245,245,247,.75)" }}>{threeDShort}</span>
            </button>
          }
        />
      )}
      {phase === "picker" && show3dStatus && buildScreen(false)}
      {phase === "planning" && planStage === "waiting3d" && buildScreen(true)}
      {phase === "planning" && planStage === "confirm" && a2d && link && (
        <LinkScreen analysis={a2d} boxes={boxes} selection={selection} link={link} onBack={backToPicker} onAddCloseups={addCloseupsAndRebuild}
          onPlan={() => {
            if (!planAbort.current) return;
            saveLinked();
            void plannerRun(link, planAbort.current.signal);
          }} />
      )}
      {phase === "planning" && (planStage === "linking" || planStage === "planning") && planScreen()}
      {phase === "result" && a2d && link && plan && (
        <ResultScreen analysis={a2d} boxes={boxes} selection={selection} link={link} plan={plan} stored={!!stored}
          notice={save.state === "failed" ? save.message : null}
          onBack={stored ? goHome : () => setPhase("picker")} onRestart={goHome} onOpen3d={glbUrl ? (move) => setShow3d(move) : null} />
      )}
      {show3d !== null && glbUrl && (
        <Suspense fallback={null}>
          <Wall3D url={glbUrl} markers={markers} normal={normal} climb={climb} startMove={show3d} onClose={() => setShow3d(null)} />
        </Suspense>
      )}
      {a2d?.result_source === "replay" && phase !== "upload" && (
        <span className="visually-hidden">Saved results: the wall API is in replay or mock mode.</span>
      )}
    </div>
  );
}
