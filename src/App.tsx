import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, frontalPlannerInput, pollAnalysis, pollPlan, submit2d, submit3d, submitPlan } from "./api";
import { holdBoxes } from "./scene";
import type { AnalysisStatus, BodyProfile, FrontalPlannerInput, PlanStatus } from "./types";
import { UploadScreen } from "./components/UploadScreen";
import { HoldPicker, type Selection } from "./components/HoldPicker";
import { ProgressScreen, type Step } from "./components/ProgressScreen";
import { ResultScreen } from "./components/ResultScreen";
import { ClimberSettings } from "./components/ClimberSettings";

type Phase = "upload" | "picker" | "planning" | "result";

interface ThreeD {
  upload: number | null; // fraction uploaded while the close-ups are sent
  status: AnalysisStatus | null;
  id: string | null;
  error: string | null;
  startedAt: number | null;
}
const NO_3D: ThreeD = { upload: null, status: null, id: null, error: null, startedAt: null };
const EMPTY: Selection = { holds: [], starts: [], finish: null };

const isAbort = (e: unknown) => (e as Error)?.name === "AbortError";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function elapsed(since: number | null, now: number) {
  if (!since) return "";
  const s = Math.max(0, Math.round((now - since) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("upload");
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
  const [planStage, setPlanStage] = useState<"waiting3d" | "linking" | "planning" | null>(null);
  const [plan, setPlan] = useState<PlanStatus | null>(null);
  const [planStartedAt, setPlanStartedAt] = useState<number | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [budget, setBudget] = useState(100);
  const [body, setBody] = useState<BodyProfile | null>(null);
  const [now, setNow] = useState(Date.now());
  const abort = useRef(new AbortController());
  const planAbort = useRef<AbortController | null>(null);

  // A clock for elapsed times while something runs.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const boxes = useMemo(() => (a2d?.status === "succeeded" ? holdBoxes(a2d) : []), [a2d]);
  const unmatched = useMemo(() => new Set(link?.unmatched_frontal_hold_ids ?? []), [link]);

  const start3d = useCallback(async (frontalId: string, photos: File[]) => {
    const signal = abort.current.signal;
    setThreeD({ ...NO_3D, upload: 0, startedAt: Date.now() });
    try {
      const job = await submit3d(frontalId, photos, (f) => setThreeD((t) => ({ ...t, upload: f })), signal);
      setThreeD((t) => ({ ...t, upload: 1, id: job.id }));
      const final = await pollAnalysis(job.status_url, (s) => setThreeD((t) => ({ ...t, status: s })), "3D reconstruction", signal);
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
    setUploadStatus("Uploading the frontal photo…");
    try {
      const job = await submit2d(frontal, signal);
      const started = Date.now();
      const final = await pollAnalysis(job.status_url, (s) => {
        setUploadStatus(s.status === "queued" ? "Waiting for the wall API…" : `Finding holds… ${elapsed(started, Date.now())}`);
      }, "Hold detection", signal);
      if (final.status === "failed") throw new ApiError(`Hold detection failed: ${final.error ?? "no reason given"} (job ${final.id})`, 200, final.id);
      if (!final.scene || !final.image || !final.image_url) throw new ApiError(`Hold detection returned no image or holds (job ${final.id})`, 200, final.id);
      setA2d(final);
      setSelection(EMPTY);
      setPhase("picker");
      // Start the 3D upload right away; it usually finishes while the climber picks.
      void start3d(final.id, closeups);
    } catch (e) {
      if (!isAbort(e)) setUploadError(message(e));
    } finally {
      setBusy(false);
      setUploadStatus(null);
    }
  };

  const runPlan = useCallback(async () => {
    if (!threeD.id || !selection.finish) return;
    planAbort.current?.abort();
    const controller = new AbortController();
    planAbort.current = controller;
    const signal = controller.signal;
    setPlanError(null);
    setPlanStage("linking");
    let linked: FrontalPlannerInput;
    try {
      linked = await frontalPlannerInput(threeD.id, {
        hold_ids: selection.holds, start_hold_ids: selection.starts, top_hold_id: selection.finish,
      }, signal);
      setLink(linked);
    } catch (e) {
      if (isAbort(e)) return;
      // A start or finish hold without a 3D match, or missing calibration: back to the picker.
      const text = message(e);
      const culprits = [...selection.starts, selection.finish].filter((id): id is string => !!id && text.includes(id));
      setProblemHolds(culprits);
      setPickerError(culprits.length
        ? `${culprits.length === 1 ? "The start or finish hold marked in orange was" : "The start or finish holds marked in orange were"} not found in the 3D wall. Pick another hold nearby, or mark a different start or finish.`
        : text);
      setPlanStage(null);
      setPhase("picker");
      return;
    }
    setPlanStage("planning");
    setPlanStartedAt(Date.now());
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
  }, [threeD.id, selection, budget, body]);

  // "Plan route" waits for the 3D job when it is still running.
  useEffect(() => {
    if (phase === "planning" && planStage === "waiting3d" && threeD.status?.status === "succeeded") void runPlan();
  }, [phase, planStage, threeD.status, runPlan]);

  const onPlan = () => {
    setPickerError(null);
    setProblemHolds([]);
    setPlan(null);
    setPlanError(null);
    setPhase("planning");
    setPlanStage("waiting3d");
  };

  const backToPicker = () => {
    planAbort.current?.abort();
    setPlanStage(null);
    setPhase("picker");
  };

  const restart = () => {
    abort.current.abort();
    planAbort.current?.abort();
    abort.current = new AbortController();
    setPhase("upload");
    setA2d(null);
    setThreeD(NO_3D);
    setSelection(EMPTY);
    setLink(null);
    setPlan(null);
    setPickerError(null);
    setPlanError(null);
    setUploadError(null);
  };

  const threeDLabel = (): { text: string; state: Step["state"] } => {
    if (threeD.error) return { text: threeD.error, state: "failed" };
    const s = threeD.status?.status;
    if (s === "succeeded") return { text: `ready${threeD.status?.result_source === "replay" ? " (saved result)" : ""}`, state: "done" };
    if (threeD.upload !== null && threeD.upload < 1) return { text: `uploading close-ups ${Math.round(threeD.upload * 100)}%`, state: "active" };
    if (s === "running") return { text: `reconstructing · ${elapsed(threeD.startedAt, now)} (usually about 5 min)`, state: "active" };
    return { text: "queued", state: "active" };
  };

  const retry3d = threeD.error && a2d ? () => void start3d(a2d.id, closeups) : undefined;

  const progressSteps = (): Step[] => {
    const t = threeDLabel();
    const planState: Step["state"] = planError ? "failed" : planStage === "planning" ? "active" : phase === "result" ? "done" : "waiting";
    return [
      { label: "Holds found on the frontal photo", state: "done", detail: `${boxes.length} holds` },
      { label: "3D wall", state: t.state, detail: t.text },
      {
        label: "Link your holds to 3D",
        state: link && planStage !== "linking" && planStage !== "waiting3d" ? "done" : planStage === "linking" ? "active" : "waiting",
        detail: link && planStage === "planning"
          ? `${link.hold_map.length} of ${selection.holds.length} holds found in 3D` : undefined,
      },
      {
        label: "Plan the moves",
        state: planState,
        detail: planStage === "planning" ? `${plan?.status ?? "submitting"} · ${elapsed(planStartedAt, now)}` : undefined,
      },
    ];
  };

  const t = threeDLabel();
  return (
    <div className="app">
      <header>
        <h1>DeMoSearch</h1>
        <span className="muted">Plan a beta for your route</span>
        {phase !== "upload" && <button type="button" className="link" onClick={restart}>New wall</button>}
      </header>
      {a2d?.result_source === "replay" && phase !== "upload" && (
        <div className="notice small">Saved results: the wall API is in replay or mock mode, so this is not an analysis of your photos.</div>
      )}
      {phase === "upload" && (
        <UploadScreen frontal={frontal} closeups={closeups} onFrontal={setFrontal} onCloseups={setCloseups}
          onStart={startUpload} busy={busy} status={uploadStatus} error={uploadError} />
      )}
      {phase === "picker" && a2d && (
        <>
          <HoldPicker analysis={a2d} boxes={boxes} selection={selection} onChange={setSelection} unmatched={unmatched}
            problemHolds={problemHolds} onPlan={onPlan} error={pickerError}
            threeD={
              <div className={`badge ${t.state}`}>
                3D: {t.text}
                {retry3d && <button type="button" className="link" onClick={retry3d}>retry</button>}
              </div>
            } />
          {a2d.image?.gravity_available === false && (
            <p className="notice small">This photo has no phone gravity reading (not an iPhone photo?), so the 3D wall may come back without an up direction and planning may fail.</p>
          )}
          <ClimberSettings budget={budget} onBudget={setBudget} body={body} onBody={setBody} />
        </>
      )}
      {phase === "planning" && (
        <ProgressScreen steps={progressSteps()} error={planError ?? (threeD.error && planStage === "waiting3d" ? threeD.error : null)}
          onBack={backToPicker} onRetry3d={retry3d} />
      )}
      {phase === "result" && a2d && link && plan && (
        <ResultScreen analysis={a2d} boxes={boxes} selection={selection} link={link} plan={plan}
          onBack={() => setPhase("picker")} onRestart={restart} />
      )}
    </div>
  );
}
