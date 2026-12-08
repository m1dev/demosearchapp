import { useMemo, useState } from "react";
import type { AnalysisStatus, BetaPath, FrontalPlannerInput, Limb, Move, PlanStatus } from "../types";
import { parseStartState, reverseHoldMap, shortId, type HoldBox } from "../scene";
import type { Selection } from "./HoldPicker";
import { Back, Cube, List } from "./Icons";
import { useHeight, Wall } from "./Wall";

type Pt = [number, number];
type Pose = Record<Limb, Pt | null>;
const LIMBS: Limb[] = ["LH", "RH", "LF", "RF"];
export const LIMB_COLOR: Record<Limb, string> = { LH: "#FF8A3D", RH: "#5CC8FF", LF: "#F5F5F7", RF: "#A8EBB2" };
const LIMB_NAME: Record<Limb, string> = { LH: "Left hand", RH: "Right hand", LF: "Left foot", RF: "Right foot" };

const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const len = (a: Pt) => Math.hypot(a[0], a[1]) || 1;
const mid = (a: Pt, b: Pt) => mul(add(a, b), 0.5);
const f1 = (n: number) => n.toFixed(1);

/** Image pixels per metre, from the matched holds' 3D positions (median of pair ratios). */
function pixelsPerMetre(link: FrontalPlannerInput, centre: (id3d: string) => Pt | null, imageHeight: number) {
  const pts = link.scene.holds.map((h) => ({ p3: h.position, p2: centre(h.id) })).filter((x) => x.p2 && x.p3?.length === 3);
  const ratios: number[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++) {
      const d3 = Math.hypot(pts[i].p3[0] - pts[j].p3[0], pts[i].p3[1] - pts[j].p3[1]);
      if (d3 > 0.3) ratios.push(len(sub(pts[i].p2!, pts[j].p2!)) / d3);
    }
  ratios.sort((a, b) => a - b);
  return ratios.length ? ratios[Math.floor(ratios.length / 2)] : imageHeight / 4;
}

/** A stick climber in the design's style, from where the four limbs are. */
function figure(pose: Pose, ppm: number) {
  if (!pose.LH || !pose.RH) return null;
  const hm = mid(pose.LH, pose.RH);
  const lf = pose.LF ?? add(hm, [0.15 * ppm, 1.45 * ppm]);
  const rf = pose.RF ?? add(hm, [-0.15 * ppm, 1.45 * ppm]);
  const fm = mid(lf, rf);
  const hip = add(fm, mul(sub(hm, fm), 0.35));
  const d = sub(hm, hip), L = len(d), u = mul(d, 1 / L);
  const sh = add(hip, mul(u, Math.min(0.5 * ppm, L * 0.6)));
  const head = add(sh, mul(u, 0.17 * ppm));
  const n: Pt = [-u[1], u[0]];
  const shL = add(sh, mul(n, -0.11 * ppm)), shR = add(sh, mul(n, 0.11 * ppm));
  const hipL = add(hip, mul(n, -0.07 * ppm)), hipR = add(hip, mul(n, 0.07 * ppm));
  const core = mid(sh, hip);
  const joint = (a: Pt, b: Pt) => {
    const m = mid(a, b), v = sub(b, a), dist = len(v);
    let p: Pt = [-v[1] / dist, v[0] / dist];
    const bend = Math.max(0.04 * ppm, (0.75 * ppm - dist) * 0.45);
    if (len(sub(add(m, mul(p, bend)), core)) < len(sub(add(m, mul(p, -bend)), core))) p = mul(p, -1);
    return add(m, mul(p, bend));
  };
  const seg = (a: Pt, b: Pt) => { const j = joint(a, b); return `M${f1(a[0])} ${f1(a[1])} L${f1(j[0])} ${f1(j[1])} L${f1(b[0])} ${f1(b[1])}`; };
  const line = (a: Pt, b: Pt) => `M${f1(a[0])} ${f1(a[1])} L${f1(b[0])} ${f1(b[1])}`;
  return {
    body: [line(sh, hip), line(shL, shR), line(hipL, hipR), seg(shL, pose.LH), seg(shR, pose.RH), seg(hipL, lf), seg(hipR, rf)].join(" "),
    head, r: 0.11 * ppm, feetKnown: { LF: !!pose.LF, RF: !!pose.RF }, lf, rf,
  };
}

function describe(move: Move, before: Pose, after: Pose, smears: Record<string, number[]>, finish3d: string | null, otherHand3d: string | null) {
  const limb = move.limbs[0];
  const isHand = limb.endsWith("H");
  if (move.limbs.length > 1) return `${move.limbs.map((l) => LIMB_NAME[l]).join(" and ")} move together`;
  if (move.to_hold === null) return `${LIMB_NAME[limb]} comes off the wall`;
  if (move.to_hold in smears) return `${LIMB_NAME[limb]} smears on the bare wall`;
  if (isHand && move.to_hold === otherHand3d) return move.to_hold === finish3d ? "Match hands on the finish hold" : "Match hands on the same hold";
  if (isHand && move.to_hold === finish3d) return `${LIMB_NAME[limb]} to the finish hold`;
  const from = before[limb], to = after[limb];
  let dir = isHand ? "to" : "onto";
  if (from && to) {
    const dy = from[1] - to[1], dx = Math.abs(to[0] - from[0]);
    dir = dy > dx * 0.6 ? (isHand ? "up to" : "up onto") : dy < -dx * 0.6 ? (isHand ? "down to" : "down onto") : (isHand ? "across to" : "across onto");
  }
  return `${LIMB_NAME[limb]} ${dir} the marked hold`;
}

export function ResultScreen({ analysis, boxes, selection, link, plan, onBack, onRestart, onOpen3d }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  link: FrontalPlannerInput;
  plan: PlanStatus;
  onBack: () => void;
  onRestart: () => void;
  onOpen3d: (() => void) | null;
}) {
  const [step, setStep] = useState(0);
  const [showList, setShowList] = useState(false);
  const [sheetRef, sheetH] = useHeight<HTMLElement>();
  const beta = plan.beta!;
  const path: BetaPath | undefined = plan.status === "succeeded" ? beta.betas[0] : beta.best_partial;
  const moves = path?.moves ?? [];
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes]);
  const to2d = useMemo(() => reverseHoldMap(link.hold_map), [link]);
  const to3d = useMemo(() => new Map(link.hold_map.map((m) => [m.frontal_hold_id, m.hold_id])), [link]);
  const { width, height } = analysis.image!;
  const boxOf3d = (id: string | null | undefined) => {
    const f = id ? to2d.get(id) : undefined;
    return f ? byId.get(f) : undefined;
  };
  const centre = (id: string | null | undefined): Pt | null => {
    const b = boxOf3d(id);
    return b ? [b.cx, b.cy] : null;
  };
  const ppm = useMemo(() => pixelsPerMetre(link, centre, height), [link, byId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where every limb is at the start and after each move, plus which 3D hold each hand holds.
  const { poses, hands } = useMemo(() => {
    const start = path ? parseStartState(path.start.state, link.scene.holds.map((h) => h.id)) : null;
    const s3 = selection.starts.map((id) => to3d.get(id) ?? null);
    const holdOf: Record<Limb, string | null> = start
      ? { LH: start.LH ?? null, RH: start.RH ?? null, LF: start.LF ?? null, RF: start.RF ?? null }
      : { LH: s3[0] ?? null, RH: s3[1] ?? s3[0] ?? null, LF: null, RF: null };
    const pose = (): Pose => ({ LH: centre(holdOf.LH), RH: centre(holdOf.RH), LF: centre(holdOf.LF), RF: centre(holdOf.RF) });
    const out: Pose[] = [pose()];
    const handHolds: Record<"LH" | "RH", string | null>[] = [{ LH: holdOf.LH, RH: holdOf.RH }];
    for (const m of moves) {
      for (const l of m.limbs) holdOf[l] = m.to_hold && !(m.to_hold in beta.smear_spots) ? m.to_hold : null;
      out.push(pose());
      handHolds.push({ LH: holdOf.LH, RH: holdOf.RH });
    }
    return { poses: out, hands: handHolds };
  }, [path, link, selection, to3d, byId]); // eslint-disable-line react-hooks/exhaustive-deps

  const s = Math.min(step, moves.length);
  const move = s > 0 ? moves[s - 1] : null;
  const finish3d = selection.finish ? to3d.get(selection.finish) ?? null : null;
  const pose = poses[s];
  const fig = figure(pose, ppm);
  const target = move ? boxOf3d(move.to_hold) : undefined;
  const startHands = pose && poses[0].LH && poses[0].RH ? mid(poses[0].LH, poses[0].RH) : null;
  const trail: Pt[] = [...(startHands ? [startHands] : []), ...moves.map((m) => centre(m.to_hold)).filter((p): p is Pt => !!p)];
  const doneCount = (startHands ? 1 : 0) + moves.slice(0, s).filter((m) => centre(m.to_hold)).length;
  const pts = (arr: Pt[]) => arr.map((p) => `${f1(p[0])},${f1(p[1])}`).join(" ");
  const route = new Set(selection.holds);

  let text: string;
  if (!move) {
    const parts: string[] = [];
    if (pose.LH && pose.RH) parts.push(pose.LH[0] === pose.RH[0] && pose.LH[1] === pose.RH[1] ? "both hands matched on the start hold" : "left hand on S1, right hand on S2");
    const feet = (["LF", "RF"] as Limb[]).filter((l) => pose[l]).length;
    if (feet) parts.push(feet === 2 ? "both feet on footholds" : "one foot on a foothold");
    text = parts.length ? `Start: ${parts.join(", ")}.` : `Start position: ${path?.start.state ?? "—"}`;
  } else {
    const other = move.limbs[0] === "LH" ? hands[s - 1].RH : move.limbs[0] === "RH" ? hands[s - 1].LH : null;
    text = describe(move, poses[s - 1], pose, beta.smear_spots, finish3d, other) + ".";
  }
  const limb = move?.limbs[0];
  const chip = !move ? { label: "Start", bg: "#F5F5F7" }
    : move.limbs.length > 1 ? { label: move.limbs.join(" + "), bg: "#F5F5F7" } : { label: LIMB_NAME[limb!], bg: LIMB_COLOR[limb!] };
  const total = moves.length;
  const tags = move ? [...(move.move_type && !["static", "foot", "foot_off", "hand"].includes(move.move_type) ? [move.move_type.replace(/_/g, " ")] : []), ...move.labels] : [];
  const noRoute = plan.status === "no_route";

  return (
    <section className="screen">
      <Wall src={analysis.image_url!} width={width} height={height} padTop={68} padBottom={sheetH + 20}
        focus={target ? [target.cx, target.cy] : pose.LH && pose.RH ? mid(pose.LH, pose.RH) : null}>
        {(k) => (
          <>
            <defs>
              <mask id="route-mask">
                <rect x="0" y="0" width={width} height={height} fill="white" />
                {boxes.filter((b) => route.has(b.id)).map((b) => (
                  <rect key={b.id} x={b.x1 - 6 * k} y={b.y1 - 6 * k} width={b.x2 - b.x1 + 12 * k} height={b.y2 - b.y1 + 12 * k}
                    rx={Math.min(b.x2 - b.x1, b.y2 - b.y1) / 2} fill="black" />
                ))}
              </mask>
            </defs>
            <rect x="0" y="0" width={width} height={height} fill="rgba(14,16,19,.5)" mask="url(#route-mask)" />
            {target && (
              <rect x={target.x1 - 5 * k} y={target.y1 - 5 * k} width={target.x2 - target.x1 + 10 * k} height={target.y2 - target.y1 + 10 * k}
                rx={Math.min(target.x2 - target.x1, target.y2 - target.y1) / 2.2} fill="none" stroke="#D7F25C" strokeWidth={3} vectorEffect="non-scaling-stroke" />
            )}
            {trail.length > 1 && <polyline className="path-all" points={pts(trail)} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
            {doneCount > 1 && <polyline className="path-done" points={pts(trail.slice(0, doneCount))} strokeWidth={3} vectorEffect="non-scaling-stroke" />}
            {fig && (
              <g role="img" aria-label={`Climber figure at ${move ? `move ${s}` : "the start"}`}>
                <path d={fig.body} fill="none" stroke="rgba(14,16,19,.75)" strokeWidth={8} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                <circle cx={fig.head[0]} cy={fig.head[1]} r={fig.r} fill="none" stroke="rgba(14,16,19,.75)" strokeWidth={8} vectorEffect="non-scaling-stroke" />
                <path d={fig.body} fill="none" stroke="#F5F5F7" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                <circle cx={fig.head[0]} cy={fig.head[1]} r={fig.r} fill="#F5F5F7" />
              </g>
            )}
            {LIMBS.map((l) => {
              const p = pose[l];
              if (!p) return null;
              const r = (l.endsWith("H") ? 7 : 6) * k;
              return <circle key={l} cx={p[0]} cy={p[1]} r={r} fill={LIMB_COLOR[l]} stroke="#0E1013" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
            })}
          </>
        )}
      </Wall>

      <header className="top-bar floating">
        <button type="button" className="glass-btn icon-btn" aria-label="Back to route picking" onClick={onBack}><Back /></button>
        <div className="glass-btn title-pill">
          <h1>Your beta</h1>
          <span className="num">{noRoute ? "No full route found" : `${link.hold_map.length} holds · ${total} moves`}</span>
        </div>
        {onOpen3d
          ? <button type="button" className="glass-btn icon-btn" aria-label="View the 3D wall" onClick={onOpen3d}><Cube /></button>
          : <span style={{ width: 44 }} />}
      </header>

      <section className="glass sheet" ref={sheetRef} style={{ padding: "18px 14px 14px" }}>
        {noRoute && (
          <div className="info-card">
            The planner found no complete route: {beta.search?.message ?? "no reason given"}.{path ? " This is its best partial attempt." : ""}
          </div>
        )}
        {showList ? (
          <>
            <ol className="move-list">
              <li><button type="button" aria-current={s === 0} onClick={() => setStep(0)}><span className="n" style={{ background: "#F5F5F7" }}>S</span>Start position</button></li>
              {moves.map((m, i) => (
                <li key={m.index}>
                  <button type="button" aria-current={s === i + 1} onClick={() => { setStep(i + 1); setShowList(false); }}>
                    <span className="n" style={{ background: LIMB_COLOR[m.limbs[0]] }}>{i + 1}</span>
                    <span style={{ flex: 1 }}>
                      {m.limbs.join("+")} {m.to_hold === null ? "off" : m.to_hold in beta.smear_spots ? "smear" : `→ ${shortId(m.to_hold)}`}
                      <span className="muted"> · {m.move_type.replace(/_/g, " ")}{m.labels.length ? ` · ${m.labels.join(", ")}` : ""}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="small muted" style={{ padding: "0 6px", fontSize: 12 }}>
              Scale from {link.calibration.scale_source.replace(/_/g, " ")}, up from {link.calibration.up_source.replace(/_/g, " ")}.
              {link.result_source === "replay" && " Saved or mock results."}
            </p>
            <div className="two">
              <button type="button" className="btn-l glass-btn" onClick={onRestart}>New wall</button>
              <button type="button" className="btn-l glass-tint" onClick={() => setShowList(false)}>Back to moves</button>
            </div>
          </>
        ) : path ? (
          <>
            <div className="move-head">
              <span className="num" style={{ fontSize: 13, fontWeight: 600, color: "rgba(245,245,247,.75)" }}>
                {s === 0 ? "Start" : `Move ${s} of ${total}`}
              </span>
              <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="limb-chip" style={{ background: chip.bg }}>{chip.label}</span>
                <button type="button" className="glass-btn icon-btn" style={{ width: 34, height: 34 }} aria-label="All moves" onClick={() => setShowList(true)}><List /></button>
              </span>
            </div>
            <p className="move-text">{text}</p>
            {tags.length > 0 && <div className="labels">{tags.map((t) => <span key={t}>{t}</span>)}</div>}
            <div className="dots" aria-hidden="true">
              {[0, ...moves.map((_, i) => i + 1)].map((i) => <span key={i} className={i <= s ? "on" : ""} />)}
            </div>
            <div className="two" style={{ marginTop: 2 }}>
              <button type="button" className="btn-xl glass-btn" style={{ height: 54 }} onClick={() => setStep(Math.max(0, s - 1))} disabled={s === 0}>Previous</button>
              <button type="button" className="btn-xl glass-tint" style={{ height: 54 }} onClick={() => setStep(s >= total ? 0 : s + 1)}>
                {s >= total ? "Replay" : "Next move"}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="move-text">The planner returned no moves for this route.</p>
            <div className="two">
              <button type="button" className="btn-l glass-btn" onClick={onRestart}>New wall</button>
              <button type="button" className="btn-l glass-tint" onClick={onBack}>Change my picks</button>
            </div>
          </>
        )}
      </section>
    </section>
  );
}
