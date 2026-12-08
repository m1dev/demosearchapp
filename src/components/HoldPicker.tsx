import { useMemo, useState } from "react";
import type { AnalysisStatus } from "../types";
import { colorDistance, type HoldBox } from "../scene";
import { WallView } from "./WallView";

export interface Selection {
  holds: string[];
  starts: string[];
  finish: string | null;
}

type Tool = "route" | "start" | "finish";

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: "route", label: "Route holds", hint: "Tap the route's holds to add or remove them." },
  { id: "start", label: "Start (1–2)", hint: "Tap one or two start holds." },
  { id: "finish", label: "Finish", hint: "Tap the finish hold." },
];

export function HoldPicker({ analysis, boxes, selection, onChange, unmatched, problemHolds, onPlan, threeD, error }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  onChange: (s: Selection) => void;
  unmatched: Set<string>;
  problemHolds: string[];
  onPlan: () => void;
  threeD: React.ReactNode;
  error: string | null;
}) {
  const [tool, setTool] = useState<Tool>("route");
  const [lastTapped, setLastTapped] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(true);
  const selected = useMemo(() => new Set(selection.holds), [selection.holds]);
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes]);

  const tap = (id: string) => {
    setLastTapped(id);
    const { holds, starts, finish } = selection;
    if (tool === "route") {
      if (selected.has(id))
        onChange({ holds: holds.filter((h) => h !== id), starts: starts.filter((s) => s !== id), finish: finish === id ? null : finish });
      else onChange({ ...selection, holds: [...holds, id] });
    } else if (tool === "start") {
      const withHold = selected.has(id) ? holds : [...holds, id];
      if (starts.includes(id)) onChange({ ...selection, starts: starts.filter((s) => s !== id) });
      else onChange({ holds: withHold, starts: [...starts, id].slice(-2), finish: finish === id ? null : finish });
    } else {
      const withHold = selected.has(id) ? holds : [...holds, id];
      onChange({ holds: withHold, starts: starts.filter((s) => s !== id), finish: finish === id ? null : id });
    }
  };

  const addSimilarColour = () => {
    const seed = lastTapped ? byId.get(lastTapped) : undefined;
    if (!seed?.color) return;
    const similar = boxes.filter((b) => b.color && b.kind === seed.kind && colorDistance(b.color, seed.color!) < 28).map((b) => b.id);
    onChange({ ...selection, holds: [...new Set([...selection.holds, ...similar])] });
  };

  const ready = selection.holds.length >= 2 && selection.starts.length >= 1 && selection.finish !== null;
  const { width, height } = analysis.image!;
  const seedColor = lastTapped ? byId.get(lastTapped)?.color : null;

  return (
    <section className="screen picker">
      <div className="picker-head">
        <h2>2. Pick your route</h2>
        {threeD}
      </div>
      <div className="tools" role="radiogroup" aria-label="Picking mode">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={tool === t.id}
            className={`tool tool-${t.id}${tool === t.id ? " active" : ""}`} onClick={() => setTool(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <p className="muted hint">{TOOLS.find((t) => t.id === tool)!.hint}</p>
      <WallView src={analysis.image_url!} width={width} height={height}>
        {(k) => boxes.map((b) => {
          const isSelected = selected.has(b.id);
          if (!showAll && !isSelected) return null;
          const isStart = selection.starts.includes(b.id);
          const isFinish = selection.finish === b.id;
          const isUnmatched = isSelected && unmatched.has(b.id);
          const cls = ["hold", b.kind, isSelected && "selected", isStart && "start", isFinish && "finish",
            isUnmatched && "unmatched", problemHolds.includes(b.id) && "problem"].filter(Boolean).join(" ");
          const tag = isStart ? "S" : isFinish ? "F" : isUnmatched ? "?" : null;
          return (
            <g key={b.id} data-hold={b.id} className={cls} onClick={() => tap(b.id)}>
              <rect x={b.x1} y={b.y1} width={b.x2 - b.x1} height={b.y2 - b.y1} rx={4 * k} vectorEffect="non-scaling-stroke" />
              {tag && (
                <g transform={`translate(${b.x2} ${b.y1})`}>
                  <circle r={11 * k} />
                  <text fontSize={14 * k} textAnchor="middle" dominantBaseline="central">{tag}</text>
                </g>
              )}
            </g>
          );
        })}
      </WallView>
      <div className="picker-actions">
        <span className="muted">
          {selection.holds.length} holds · {selection.starts.length} start · {selection.finish ? "finish set" : "no finish"}
          {unmatched.size > 0 && ` · ${[...unmatched].filter((id) => selected.has(id)).length} not found in 3D`}
        </span>
        <button type="button" onClick={addSimilarColour} disabled={!seedColor}
          title="Add every hold whose colour is close to the last hold you tapped">
          {seedColor && <span className="swatch" style={{ background: `rgb(${seedColor.join(",")})` }} />}
          Add same colour
        </button>
        <button type="button" onClick={() => setShowAll((v) => !v)}>{showAll ? "Hide other holds" : "Show all holds"}</button>
        <button type="button" onClick={() => onChange({ holds: [], starts: [], finish: null })} disabled={!selection.holds.length}>Clear</button>
      </div>
      {unmatched.size > 0 && (
        <p className="muted">Holds marked <b>?</b> were not found in the 3D wall. They are left out of the plan; the route can still be planned without them.</p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="button" disabled={!ready} onClick={onPlan}>Plan route</button>
    </section>
  );
}
