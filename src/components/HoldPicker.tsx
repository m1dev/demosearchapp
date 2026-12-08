import { useMemo, useState, type ReactNode } from "react";
import type { AnalysisStatus } from "../types";
import { colorDistance, type HoldBox } from "../scene";
import { Arrow, Back, Warn } from "./Icons";
import { useHeight, Wall } from "./Wall";

export interface Selection {
  holds: string[];
  starts: string[];
  finish: string | null;
}

type Mode = "holds" | "start" | "finish";
const HINTS: Record<Mode, string> = {
  holds: "Tap every hold on your route. Tap again to remove.",
  start: "Tap one or two start holds.",
  finish: "Tap the finish hold.",
};

export function HoldPicker({ analysis, boxes, selection, onChange, missing, problemHolds, onPlan, onBack, threeDChip, error }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  onChange: (s: Selection) => void;
  missing: Set<string>;
  problemHolds: string[];
  onPlan: () => void;
  onBack: () => void;
  threeDChip: ReactNode;
  error: string | null;
}) {
  const [mode, setMode] = useState<Mode>("holds");
  const [last, setLast] = useState<string | null>(null);
  const [sheetRef, sheetH] = useHeight<HTMLElement>();
  const inRoute = useMemo(() => new Set(selection.holds), [selection.holds]);
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes]);
  const { holds, starts, finish } = selection;

  const tap = (id: string) => {
    setLast(id);
    const has = inRoute.has(id);
    if (mode === "holds") {
      if (has) onChange({ holds: holds.filter((h) => h !== id), starts: starts.filter((s) => s !== id), finish: finish === id ? null : finish });
      else onChange({ ...selection, holds: [...holds, id] });
    } else if (mode === "start") {
      if (starts.includes(id)) onChange({ ...selection, starts: starts.filter((s) => s !== id) });
      else onChange({ holds: has ? holds : [...holds, id], starts: [...starts, id].slice(-2), finish: finish === id ? null : finish });
    } else if (finish === id) onChange({ ...selection, finish: null });
    else onChange({ holds: has ? holds : [...holds, id], starts: starts.filter((s) => s !== id), finish: id });
  };

  // Pick the hold under the finger: the smallest box that contains the tap, else the nearest
  // centre within 26 screen pixels (small foot chips are hard to hit).
  const tapAt = (x: number, y: number, k: number) => {
    let best: HoldBox | null = null, bestScore = Infinity;
    for (const b of boxes) {
      const pad = 6 * k;
      if (x >= b.x1 - pad && x <= b.x2 + pad && y >= b.y1 - pad && y <= b.y2 + pad) {
        const area = (b.x2 - b.x1) * (b.y2 - b.y1);
        if (area < bestScore) { best = b; bestScore = area; }
      }
    }
    if (!best) {
      let d = 26 * k;
      for (const b of boxes) {
        const dist = Math.hypot(b.cx - x, b.cy - y);
        if (dist < d) { d = dist; best = b; }
      }
    }
    if (best) tap(best.id);
  };

  const seed = last ? byId.get(last) : undefined;
  const sameColour = () => {
    if (!seed?.color) return;
    const similar = boxes.filter((b) => b.color && b.kind === seed.kind && colorDistance(b.color, seed.color!) < 28).map((b) => b.id);
    onChange({ ...selection, holds: [...new Set([...holds, ...similar])] });
  };

  const ready = holds.length >= 2 && starts.length > 0 && !!finish;
  const blocker = !holds.length ? "Tap the holds of your route" : holds.length < 2 ? "Tap at least two holds"
    : !starts.length ? "Choose a start hold" : "Choose the finish hold";
  const { width, height } = analysis.image!;
  const any = holds.length > 0;

  const seg = (key: Mode, label: string, dot: string, count: string) => (
    <button type="button" aria-pressed={mode === key} onClick={() => setMode(key)}>
      <span className="dot" style={{ background: dot }} />{label}<span className="count num">{count}</span>
    </button>
  );

  return (
    <section className="screen">
      <Wall src={analysis.image_url!} width={width} height={height} padTop={0} padBottom={sheetH + 20} onTap={tapAt}>
        {(k) => boxes.map((b) => {
          const isRoute = inRoute.has(b.id);
          const si = starts.indexOf(b.id);
          const isFinish = finish === b.id;
          const isMissing = isRoute && missing.has(b.id);
          const cls = ["hold", b.kind, isRoute && "route", si >= 0 && "start", isFinish && "finish", isMissing && "missing",
            problemHolds.includes(b.id) && "problem"].filter(Boolean).join(" ");
          const rx = (b.x2 - b.x1) / 2 + 4 * k, ry = (b.y2 - b.y1) / 2 + 4 * k;
          const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2;
          const badge = isFinish ? "F" : si >= 0 ? `S${si + 1}` : isMissing ? "?" : null;
          const badgeColor = isFinish || isMissing ? "#FF8A3D" : "#5CC8FF";
          // The badge sits on the ring at its upper right, like the design.
          const bx = cx + rx * 0.72, by = cy - ry * 0.72;
          return (
            <g key={b.id} data-hold={b.id} className={cls}>
              {any && !isRoute && <ellipse cx={cx} cy={cy} rx={rx - 3 * k} ry={ry - 3 * k} fill="rgba(226,232,238,.5)" />}
              {(b.kind !== "volume" || isRoute) && <ellipse className="ring" cx={cx} cy={cy} rx={rx} ry={ry} vectorEffect="non-scaling-stroke" />}
              {badge && (
                <g className="badge" transform={`translate(${bx} ${by})`}>
                  <rect x={-(badge.length > 1 ? 13 : 10) * k} y={-10 * k} width={(badge.length > 1 ? 26 : 20) * k} height={20 * k} rx={10 * k} fill={badgeColor} />
                  <text fontSize={12 * k} textAnchor="middle" dominantBaseline="central">{badge}</text>
                </g>
              )}
            </g>
          );
        })}
      </Wall>

      <header className="top-bar floating">
        <button type="button" className="glass-btn icon-btn" aria-label="Back to photos" onClick={onBack}><Back /></button>
        <div className="glass-btn title-pill"><h1>Pick your route</h1></div>
        {threeDChip}
      </header>

      <section className="glass sheet" ref={sheetRef}>
        <div className="seg" role="group" aria-label="What a tap sets">
          {seg("holds", "Holds", "#D7F25C", String(holds.length))}
          {seg("start", "Start", "#5CC8FF", `${starts.length}/2`)}
          {seg("finish", "Finish", "#FF8A3D", finish ? "1/1" : "0/1")}
        </div>
        <div className="sheet-row">
          <p>{HINTS[mode]}</p>
          <div style={{ display: "flex", gap: 6, flex: "none" }}>
            <button type="button" className="glass-btn btn-s dark" onClick={sameColour} disabled={!seed?.color}
              title="Add every hold close in colour to the last one you tapped">
              Same colour
            </button>
            <button type="button" className="glass-btn btn-s dark" onClick={() => { onChange({ holds: [], starts: [], finish: null }); setMode("holds"); }}
              disabled={!any}>Clear</button>
          </div>
        </div>
        {missing.size > 0 && [...missing].some((id) => inRoute.has(id)) && (
          <p className="small" style={{ color: "#FBE3D3", padding: "0 4px" }}>Holds marked ? aren’t in the 3D wall and are left out of the plan.</p>
        )}
        {error && <div className="error-card" role="alert"><Warn color="#FF8A8A" /><p>{error}</p></div>}
        {ready ? (
          <button type="button" className="btn-xl glass-tint" style={{ height: 54 }} onClick={onPlan}>Plan my beta <Arrow /></button>
        ) : (
          <button type="button" className="btn-xl btn-disabled" style={{ height: 54, fontSize: 16 }} disabled>{blocker}</button>
        )}
      </section>
    </section>
  );
}
