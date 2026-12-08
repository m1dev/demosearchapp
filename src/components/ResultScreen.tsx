import { useMemo, useState } from "react";
import type { AnalysisStatus, BetaPath, FrontalPlannerInput, Limb, PlanStatus } from "../types";
import { LIMB_COLORS, LIMB_NAMES, moveTargetLabel, parseStartState, reverseHoldMap, type HoldBox } from "../scene";
import type { Selection } from "./HoldPicker";
import { WallView } from "./WallView";

const LIMBS: Limb[] = ["LH", "RH", "LF", "RF"];

export function ResultScreen({ analysis, boxes, selection, link, plan, onBack, onRestart }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  link: FrontalPlannerInput;
  plan: PlanStatus;
  onBack: () => void;
  onRestart: () => void;
}) {
  const [active, setActive] = useState<number | null>(null);
  const beta = plan.beta!;
  const path: BetaPath | undefined = plan.status === "succeeded" ? beta.betas[0] : beta.best_partial;
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes]);
  const to2d = useMemo(() => reverseHoldMap(link.hold_map), [link]);
  const unmatched = new Set(link.unmatched_frontal_hold_ids);
  const { width, height } = analysis.image!;

  const boxOf3d = (id: string | null | undefined) => {
    const frontal = id ? to2d.get(id) : undefined;
    return frontal ? byId.get(frontal) : undefined;
  };

  // Where each limb starts: from the planner's start state when its short labels are unambiguous.
  const startState = useMemo(() => path ? parseStartState(path.start.state, link.scene.holds.map((h) => h.id)) : null, [path, link]);

  // Number markers per hold, laid out side by side when several moves target the same hold.
  const markers = useMemo(() => {
    const perHold = new Map<string, number>();
    return (path?.moves ?? []).map((move) => {
      const box = boxOf3d(move.to_hold);
      if (!box) return null;
      const slot = perHold.get(box.id) ?? 0;
      perHold.set(box.id, slot + 1);
      return { move, box, slot };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, to2d, byId]);

  // Each limb's path over the wall, from its start hold through its moves.
  const limbPaths = useMemo(() => {
    const out: Record<Limb, [number, number][]> = { LH: [], RH: [], LF: [], RF: [] };
    for (const limb of LIMBS) {
      const start = boxOf3d(startState?.[limb] ?? null);
      if (start) out[limb].push([start.cx, start.cy]);
    }
    for (const move of path?.moves ?? []) {
      const box = boxOf3d(move.to_hold);
      if (box) for (const limb of move.limbs) out[limb].push([box.cx, box.cy]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, startState, to2d, byId]);

  return (
    <section className="screen result">
      <h2>4. Your beta</h2>
      {plan.status === "no_route" && (
        <div className="notice">
          <strong>No route found.</strong> {beta.search?.message}
          {path && <div className="muted">Showing the planner's best partial attempt.</div>}
        </div>
      )}
      {plan.status === "succeeded" && beta.search?.message && <p className="muted">{beta.search.message}</p>}
      <div className="legend">
        {LIMBS.map((l) => <span key={l}><i style={{ background: LIMB_COLORS[l] }} />{LIMB_NAMES[l]}</span>)}
      </div>
      <div className="result-layout">
        <WallView src={analysis.image_url!} width={width} height={height}>
          {(k) => (
            <>
              {selection.holds.map((id) => {
                const b = byId.get(id);
                if (!b) return null;
                const cls = ["route-hold", unmatched.has(id) && "unmatched", selection.starts.includes(id) && "start", selection.finish === id && "finish"].filter(Boolean).join(" ");
                return <rect key={id} className={cls} x={b.x1} y={b.y1} width={b.x2 - b.x1} height={b.y2 - b.y1} rx={4 * k} vectorEffect="non-scaling-stroke" />;
              })}
              {LIMBS.map((l) => limbPaths[l].length > 1 && (
                <polyline key={l} points={limbPaths[l].map((p) => p.join(",")).join(" ")} fill="none" stroke={LIMB_COLORS[l]}
                  strokeWidth={3} strokeDasharray="6 5" opacity={0.75} vectorEffect="non-scaling-stroke" />
              ))}
              {startState
                ? LIMBS.map((l, i) => {
                    const b = boxOf3d(startState[l] ?? null);
                    if (!b) return null;
                    const dx = (i % 2 ? 1 : -1) * 13 * k;
                    return (
                      <g key={l} transform={`translate(${b.cx + dx} ${b.y2 + 12 * k})`} className="start-marker">
                        <rect x={-13 * k} y={-10 * k} width={26 * k} height={20 * k} rx={4 * k} fill={LIMB_COLORS[l]} />
                        <text fontSize={11 * k} textAnchor="middle" dominantBaseline="central">{l}</text>
                      </g>
                    );
                  })
                : selection.starts.map((id) => {
                    const b = byId.get(id);
                    return b && (
                      <g key={id} transform={`translate(${b.cx} ${b.y2 + 12 * k})`} className="start-marker">
                        <rect x={-22 * k} y={-10 * k} width={44 * k} height={20 * k} rx={4 * k} fill="#111" />
                        <text fontSize={11 * k} textAnchor="middle" dominantBaseline="central">START</text>
                      </g>
                    );
                  })}
              {markers.map((m) => {
                if (!m) return null;
                const limb = m.move.limbs[0];
                const r = (active === m.move.index ? 16 : 12) * k;
                const x = m.box.cx + m.slot * 2.1 * 12 * k;
                return (
                  <g key={m.move.index} className={`move-marker${active === m.move.index ? " active" : ""}`}
                    transform={`translate(${x} ${m.box.cy})`} onClick={() => setActive(m.move.index === active ? null : m.move.index)}>
                    <circle r={r} fill={LIMB_COLORS[limb]} />
                    <text fontSize={(active === m.move.index ? 15 : 12) * k} textAnchor="middle" dominantBaseline="central">{m.move.index}</text>
                  </g>
                );
              })}
            </>
          )}
        </WallView>
        <div className="moves">
          {path ? (
            <ol>
              <li className="start-row">
                <span className="num">0</span>
                <span>Start: {startState ? LIMBS.map((l) => `${l} ${startState[l] ? holdName(startState[l]!) : "—"}`).join(", ") : path.start.state}</span>
              </li>
              {path.moves.map((move) => {
                const onPhoto = !!boxOf3d(move.to_hold);
                const isSmear = !!move.to_hold && move.to_hold in beta.smear_spots;
                return (
                  <li key={move.index} className={active === move.index ? "active" : ""}
                    onClick={() => setActive(move.index === active ? null : move.index)}>
                    <span className="num" style={{ background: LIMB_COLORS[move.limbs[0]] }}>{move.index}</span>
                    <span>
                      <b>{move.limbs.join("+")}</b> → {moveTargetLabel(move, beta.smear_spots)}
                      {move.contact === "heel" && " (heel hook)"}
                      {move.to_hold !== null && <span className="muted"> · {move.move_type.replace(/_/g, " ")}</span>}
                      {move.labels.length > 0 && <span className="labels">{move.labels.map((l) => <em key={l}>{l}</em>)}</span>}
                      {!onPhoto && move.to_hold && <span className="muted"> · {isSmear ? "foot on the bare wall" : "not on the photo"}</span>}
                    </span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="muted">The planner returned no moves.</p>
          )}
          {link.unmatched_frontal_hold_ids.length > 0 && (
            <p className="muted">{link.unmatched_frontal_hold_ids.length} of your holds were not found in 3D and were left out (greyed out).</p>
          )}
          <p className="muted small">
            Scale from {link.calibration.scale_source.replace(/_/g, " ")}, up direction from {link.calibration.up_source.replace(/_/g, " ")}.
            {link.result_source === "replay" && " Saved or mock wall results, not a new analysis."}
          </p>
          <div className="row">
            <button type="button" onClick={onBack}>Change the route</button>
            <button type="button" onClick={onRestart}>New wall</button>
          </div>
        </div>
      </div>
    </section>
  );
}

const holdName = (id: string) => (id.includes(".") ? id.split(".").pop()! : id.slice(-6));
