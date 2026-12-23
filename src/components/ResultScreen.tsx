// The result screen: the planned beta drawn on the frontal photo, one step per hand move, with a
// stick climber at each position, the target hold, the path so far and technique labels.
import { useMemo, useState } from "react";
import type { AnalysisStatus, BetaPath, FrontalPlannerInput, Limb, Move, PlanStatus } from "../types";
import { limbHoldsPerStep, reverseHoldMap, routeColour, type HoldBox } from "../scene";
import type { Selection } from "./HoldPicker";
import { Back, Cube, Share } from "./Icons";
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

/**
 * A stick climber in the design's style, from where the four limbs are, in image pixels.
 *
 * The photo is taken from behind the climber, so the climber's left is the image's left. A free
 * limb hangs: a hand that let go after a dyno drops beside the other hand, and feet that cut loose
 * hang below the hands, each on its own side.
 *
 * @param pose - Each limb's position on the photo, or null when the limb is free or on a smear.
 * @param ppm - Image pixels per metre near the route.
 * @returns The SVG path of the body, the head and which feet are on holds; null when no hand is on the wall.
 */
function figure(pose: Pose, ppm: number) {
  if (!pose.LH && !pose.RH) return null;
  const lh = pose.LH ?? add(pose.RH!, [-0.3 * ppm, 0.5 * ppm]);
  const rh = pose.RH ?? add(pose.LH!, [0.3 * ppm, 0.5 * ppm]);
  const hm = mid(lh, rh);
  const lf = pose.LF ?? add(hm, [-0.12 * ppm, 1.1 * ppm]);
  const rf = pose.RF ?? add(hm, [0.12 * ppm, 1.1 * ppm]);
  const fm = mid(lf, rf);
  const hip = add(fm, mul(sub(hm, fm), 0.35));
  const d = sub(hm, hip), L = len(d), u = mul(d, 1 / L);
  const sh = add(hip, mul(u, Math.min(0.36 * ppm, L * 0.6)));
  const head = add(sh, mul(u, 0.12 * ppm));
  const n: Pt = [-u[1], u[0]];
  const shL = add(sh, mul(n, -0.08 * ppm)), shR = add(sh, mul(n, 0.08 * ppm));
  const hipL = add(hip, mul(n, -0.05 * ppm)), hipR = add(hip, mul(n, 0.05 * ppm));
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
    body: [line(sh, hip), line(shL, shR), line(hipL, hipR), seg(shL, lh), seg(shR, rh), seg(hipL, lf), seg(hipR, rf)].join(" "),
    head, r: 0.075 * ppm, feetKnown: { LF: !!pose.LF, RF: !!pose.RF }, lf, rf,
  };
}

/**
 * The design shows one step per hand move, with the foot moves before it folded in:
 * "Right foot to the sloper, then right hand to the long edge." Foot moves after the last hand
 * move make a step of their own.
 */
function groupSteps(moves: Move[]): number[][] {
  const steps: number[][] = [];
  let feet: number[] = [];
  moves.forEach((m, i) => {
    if (m.limbs.some((l) => l.endsWith("H"))) {
      steps.push([...feet, i]);
      feet = [];
    } else feet.push(i);
  });
  if (feet.length) steps.push(feet);
  return steps;
}

const KNOWN_TYPES = new Set(["jug", "crimp", "sloper", "pinch", "pocket", "edge", "sidepull", "undercling", "volume", "foothold", "chip"]);

/**
 * The planned beta on the frontal photo, stepped one hand move at a time.
 *
 * @param props.analysis - The 2D analysis of the frontal photo.
 * @param props.boxes - Its hold boxes.
 * @param props.selection - The climber's picked holds, starts and finish (2D IDs).
 * @param props.link - The frontal-planner-input response, with the 2D↔3D hold map.
 * @param props.plan - The finished plan job (succeeded or no_route).
 * @param props.onBack - Back to the hold picker, or to the stored routes for a stored route.
 * @param props.onRestart - Back to the stored routes.
 * @param props.onOpen3d - Opens the 3D wall at a planner move (0 = the start), or null without a 3D wall.
 * @param props.stored - True for a route from the library: its picks can't be changed here.
 * @param props.notice - A note under the beta, such as why the route wasn't saved, or null.
 * @returns The result screen.
 */
export function ResultScreen({ analysis, boxes, selection, link, plan, onBack, onRestart, onOpen3d, stored = false, notice = null }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  link: FrontalPlannerInput;
  plan: PlanStatus;
  onBack: () => void;
  onRestart: () => void;
  onOpen3d: ((move: number) => void) | null;
  stored?: boolean;
  notice?: string | null;
}) {
  const [step, setStep] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [sheetRef, sheetH] = useHeight<HTMLElement>();
  const beta = plan.beta!;
  const path: BetaPath | undefined = plan.status === "succeeded" ? beta.betas[0] : beta.best_partial;
  const moves = path?.moves ?? [];
  const steps = useMemo(() => groupSteps(moves), [moves]);
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes]);
  const to2d = useMemo(() => reverseHoldMap(link.hold_map), [link]);
  const to3d = useMemo(() => new Map(link.hold_map.map((m) => [m.frontal_hold_id, m.hold_id])), [link]);
  const types = useMemo(() => new Map(link.scene.holds.map((h) => [h.id, String((h as { hold_type?: string | null }).hold_type ?? "")])), [link]);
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

  // Where every limb is at the start and after each planner move: hold IDs (smears included) from
  // the planner's contacts, and their places on the photo (null for a free limb or a smear).
  const { poses, holdsAfter } = useMemo(() => {
    const s3 = selection.starts.map((id) => to3d.get(id) ?? null);
    const after = path
      ? limbHoldsPerStep(path, link.scene.holds.map((h) => h.id), s3)
      : [{ LH: s3[0] ?? null, RH: s3[1] ?? s3[0] ?? null, LF: null, RF: null }];
    const out: Pose[] = after.map((h) => ({ LH: centre(h.LH), RH: centre(h.RH), LF: centre(h.LF), RF: centre(h.RF) }));
    return { poses: out, holdsAfter: after };
  }, [path, link, selection, to3d, byId]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish3d = selection.finish ? to3d.get(selection.finish) ?? null : null;
  const total = steps.length;
  const s = Math.min(step, total);
  const stepMoves = s > 0 ? steps[s - 1] : [];
  const lastMove = stepMoves.length ? stepMoves[stepMoves.length - 1] + 1 : 0; // index into poses
  const pose = poses[lastMove];
  const fig = figure(pose, ppm);
  const mainMove = stepMoves.length ? moves[stepMoves[stepMoves.length - 1]] : null;
  const target = mainMove ? boxOf3d(mainMove.to_hold) : undefined;

  const noun = (id: string, isHand: boolean) => {
    if (id === finish3d) return "the finish hold";
    const t = (types.get(id) ?? "").toLowerCase().replace(/_/g, " ");
    if (KNOWN_TYPES.has(t)) return `the ${t}`;
    return isHand ? "the next hold" : "a foothold";
  };
  const phrase = (i: number, first: boolean) => {
    const m = moves[i];
    const limb = m.limbs[0];
    const who = m.limbs.length > 1 ? m.limbs.map((l) => LIMB_NAME[l].toLowerCase()).join(" and ") : LIMB_NAME[limb].toLowerCase();
    const Who = first ? who[0].toUpperCase() + who.slice(1) : who;
    if (m.to_hold === null) return `${Who} off the wall`;
    if (m.to_hold in beta.smear_spots) return `${Who} smears on the wall`;
    const other = limb === "LH" ? holdsAfter[i].RH : limb === "RH" ? holdsAfter[i].LH : null;
    if (limb.endsWith("H") && m.to_hold === other) return first ? `Match hands on ${noun(m.to_hold, true)}` : `match hands on ${noun(m.to_hold, true)}`;
    return `${Who} to ${noun(m.to_hold, limb.endsWith("H"))}`;
  };

  let text: string;
  if (s === 0) {
    // The start as the planner set it: which picked start hold (S1, S2) each hand is on, and the feet.
    const start = holdsAfter[0];
    const startName = (id: string) => {
      const picked = selection.starts.indexOf(to2d.get(id) ?? "");
      return picked >= 0 ? `S${picked + 1}` : "a start hold";
    };
    const parts: string[] = [];
    if (start.LH && start.LH === start.RH) parts.push(`both hands matched on ${startName(start.LH)}`);
    else if (start.LH && start.RH) parts.push(`left hand on ${startName(start.LH)}, right hand on ${startName(start.RH)}`);
    else if (start.LH || start.RH) parts.push(`${start.LH ? "left" : "right"} hand on ${startName((start.LH ?? start.RH)!)}`);
    const feet = (["LF", "RF"] as Limb[]).map((l) => start[l]).filter((id): id is string => !!id);
    const smearing = feet.filter((id) => id in beta.smear_spots).length;
    const onHolds = feet.length - smearing;
    if (onHolds) parts.push(onHolds === 2 ? "feet on the footholds" : "one foot on a foothold");
    if (smearing) parts.push(smearing === 2 ? "both feet smearing on the wall" : `${onHolds ? "the other" : "one"} foot smearing on the wall`);
    text = parts.length ? `Start with ${parts.join(", ")}.` : "Start on the start holds.";
  } else text = stepMoves.map((i, j) => phrase(i, j === 0)).join(", then ") + ".";

  const handLimb = mainMove?.limbs.find((l) => l.endsWith("H")) ?? mainMove?.limbs[0];
  const chip = !mainMove ? { label: "Start", bg: "#F5F5F7" }
    : mainMove.limbs.length > 1 ? { label: "Both hands", bg: "#F5F5F7" } : { label: LIMB_NAME[handLimb!], bg: LIMB_COLOR[handLimb!] };
  const tags = stepMoves.flatMap((i) => moves[i].labels).filter((t, i, a) => a.indexOf(t) === i);

  // The dashed route: the hands' start, then every hand target in order.
  const startHands = poses[0].LH && poses[0].RH ? mid(poses[0].LH, poses[0].RH) : null;
  const handTargets = steps.map((st) => centre(moves[st[st.length - 1]].limbs.some((l) => l.endsWith("H")) ? moves[st[st.length - 1]].to_hold : null));
  const trail: Pt[] = [...(startHands ? [startHands] : []), ...handTargets.filter((p): p is Pt => !!p)];
  const doneCount = (startHands ? 1 : 0) + handTargets.slice(0, s).filter(Boolean).length;
  const pts = (arr: Pt[]) => arr.map((p) => `${f1(p[0])},${f1(p[1])}`).join(" ");
  const route = new Set(selection.holds);
  const colour = routeColour(boxes.filter((b) => route.has(b.id)));
  const noRoute = plan.status === "no_route";
  const subtitle = [colour && colour[0].toUpperCase() + colour.slice(1), `${link.hold_map.length} holds`, noRoute ? "no full route" : `${total} moves`].filter(Boolean).join(" · ");

  const share = async () => {
    const lines = [`My ${colour ?? ""} beta, ${total} moves (DeMo):`.replace("  ", " "),
      ...steps.map((st, i) => `${i + 1}. ${st.map((m, j) => phrase(m, j === 0)).join(", then ")}`)];
    const textOut = lines.join("\n");
    try {
      if (navigator.share) await navigator.share({ title: "My beta", text: textOut });
      else {
        await navigator.clipboard.writeText(textOut);
        setToast("Moves copied");
        setTimeout(() => setToast(null), 1800);
      }
    } catch {
      /* the climber closed the share sheet */
    }
  };

  return (
    <section className="screen">
      <Wall src={analysis.image_url!} width={width} height={height} padTop={0} padBottom={sheetH + 20}
        focus={target ? [target.cx, target.cy] : pose.LH && pose.RH ? mid(pose.LH, pose.RH) : null}>
        {(k) => (
          <>
            {boxes.filter((b) => !route.has(b.id)).map((b) => (
              <ellipse key={b.id} cx={(b.x1 + b.x2) / 2} cy={(b.y1 + b.y2) / 2} rx={(b.x2 - b.x1) / 2 + 2 * k} ry={(b.y2 - b.y1) / 2 + 2 * k} fill="rgba(226,232,238,.72)" />
            ))}
            {target && (
              <ellipse cx={(target.x1 + target.x2) / 2} cy={(target.y1 + target.y2) / 2} rx={(target.x2 - target.x1) / 2 + 6 * k} ry={(target.y2 - target.y1) / 2 + 6 * k}
                fill="none" stroke="#D7F25C" strokeWidth={3} vectorEffect="non-scaling-stroke" />
            )}
            {trail.length > 1 && <polyline className="path-all" points={pts(trail)} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
            {doneCount > 1 && <polyline className="path-done" points={pts(trail.slice(0, doneCount))} strokeWidth={3} vectorEffect="non-scaling-stroke" />}
            {fig && (
              <g role="img" aria-label={s ? `Climber figure after move ${s}` : "Climber figure at the start"}>
                <path d={fig.body} fill="none" stroke="rgba(14,16,19,.75)" strokeWidth={5.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                <circle cx={fig.head[0]} cy={fig.head[1]} r={fig.r} fill="none" stroke="rgba(14,16,19,.75)" strokeWidth={5.5} vectorEffect="non-scaling-stroke" />
                <path d={fig.body} fill="none" stroke="#F5F5F7" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                <circle cx={fig.head[0]} cy={fig.head[1]} r={fig.r} fill="#F5F5F7" />
              </g>
            )}
            {LIMBS.map((l) => {
              const p = pose[l];
              if (!p) return null;
              return <circle key={l} cx={p[0]} cy={p[1]} r={(l.endsWith("H") ? 6 : 5) * k} fill={LIMB_COLOR[l]} stroke="#0E1013" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />;
            })}
          </>
        )}
      </Wall>

      <header className="top-bar floating">
        <button type="button" className="glass-btn icon-btn" aria-label={stored ? "Back to your routes" : "Back to route picking"} onClick={onBack}><Back /></button>
        <div className="glass-btn title-pill">
          <h1 style={{ fontSize: 16 }}>Your beta</h1>
          <span className="num">{subtitle}</span>
        </div>
        <button type="button" className="glass-btn icon-btn" aria-label="Share beta" onClick={share}><Share /></button>
      </header>

      <section className="glass sheet" ref={sheetRef} style={{ padding: "18px 14px 14px" }}>
        {toast && <p className="small" style={{ textAlign: "center", color: "var(--lime)" }}>{toast}</p>}
        {notice && <div className="info-card">{notice}</div>}
        {noRoute && (
          <div className="info-card">
            No complete route found: {beta.search?.message ?? "no reason given"}.{path ? " This is the planner’s best partial attempt." : ""}
          </div>
        )}
        {path ? (
          <>
            <div className="move-head">
              <span className="num" style={{ fontSize: 13, fontWeight: 600, color: "rgba(245,245,247,.75)" }}>
                {s === 0 ? "Start" : `Move ${s} of ${total}`}
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {onOpen3d && (
                  <button type="button" className="chip glass-btn" style={{ height: 28 }} onClick={() => onOpen3d(lastMove)}
                    aria-label={s === 0 ? "Show the start in 3D" : `Show move ${s} in 3D`}>
                    <Cube />3D
                  </button>
                )}
                <span className="limb-chip" style={{ background: chip.bg }}>{chip.label}</span>
              </span>
            </div>
            <p className="move-text">{text}</p>
            {tags.length > 0 && <div className="labels">{tags.map((t) => <span key={t}>{t}</span>)}</div>}
            <div className="dots" aria-hidden="true">
              {Array.from({ length: total + 1 }, (_, i) => <span key={i} className={i <= s ? "on" : ""} />)}
            </div>
            <div className="two" style={{ marginTop: 2 }}>
              <button type="button" className="btn-xl glass-btn dark-fill" style={{ height: 54 }} onClick={() => setStep(Math.max(0, s - 1))} disabled={s === 0}>Previous</button>
              <button type="button" className="btn-xl glass-tint" style={{ height: 54 }} onClick={() => setStep(s >= total ? 0 : s + 1)}>
                {s >= total ? "Replay" : "Next move"}
              </button>
            </div>
            {s >= total && (
              <div className="two">
                {onOpen3d ? <button type="button" className="btn-l glass-btn dark-fill" onClick={() => onOpen3d(0)}><Cube />&nbsp;3D wall</button> : <span />}
                <button type="button" className="btn-l glass-btn dark-fill" onClick={onRestart}>All routes</button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="move-text">The planner returned no moves for this route.</p>
            <div className="two">
              <button type="button" className="btn-l glass-btn dark-fill" onClick={onRestart}>All routes</button>
              {!stored && <button type="button" className="btn-l glass-tint" onClick={onBack}>Change my picks</button>}
            </div>
          </>
        )}
      </section>
    </section>
  );
}
