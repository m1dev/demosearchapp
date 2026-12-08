import type { AnalysisStatus, FrontalPlannerInput } from "../types";
import type { HoldBox } from "../scene";
import type { Selection } from "./HoldPicker";
import { Back, Warn } from "./Icons";
import { useHeight, Wall } from "./Wall";

/** "Linking picks to 3D": how many picked holds the 3D wall has, and the ones it doesn't. */
export function LinkScreen({ analysis, boxes, selection, link, onPlan, onBack }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  link: FrontalPlannerInput;
  onPlan: () => void;
  onBack: () => void;
}) {
  const [sheetRef, sheetH] = useHeight<HTMLElement>();
  const missing = new Set(link.unmatched_frontal_hold_ids);
  const route = new Set(selection.holds);
  const { width, height } = analysis.image!;
  const n = missing.size;
  return (
    <section className="screen">
      <Wall src={analysis.image_url!} width={width} height={height} padTop={68} padBottom={sheetH + 20}>
        {(k) => boxes.filter((b) => route.has(b.id)).map((b) => {
          const pad = 4 * k, w = b.x2 - b.x1 + 2 * pad, h = b.y2 - b.y1 + 2 * pad;
          const miss = missing.has(b.id);
          return (
            <g key={b.id} className={`hold route${miss ? " missing" : ""}`}>
              <rect className="ring" x={b.x1 - pad} y={b.y1 - pad} width={w} height={h} rx={Math.min(w, h) / 2.4} vectorEffect="non-scaling-stroke" />
              {miss && (
                <g className="badge" transform={`translate(${b.cx} ${b.cy})`}>
                  <circle r={12 * k} fill="#FF8A3D" />
                  <text fontSize={14 * k} textAnchor="middle" dominantBaseline="central">?</text>
                </g>
              )}
            </g>
          );
        })}
      </Wall>
      <header className="top-bar floating">
        <button type="button" className="glass-btn icon-btn" aria-label="Back to route picking" onClick={onBack}><Back /></button>
        <div className="glass-btn title-pill"><h1>Linking picks to 3D</h1></div>
        <span className="glass-btn icon-btn num" style={{ fontSize: 13, fontWeight: 600 }}>4/4</span>
      </header>
      <section className="glass sheet" ref={sheetRef} style={{ padding: "18px 14px 14px" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0 6px" }}>
          <span className="num" style={{ fontWeight: 700, fontSize: 34, letterSpacing: "-0.025em" }}>
            {selection.holds.length - n}<span className="muted"> / {selection.holds.length}</span>
          </span>
          <span style={{ fontSize: 15, color: "var(--fg-2)" }}>holds found in 3D</span>
        </div>
        <div className="warn-card">
          <Warn />
          <p>
            {n === 1 ? "The hold marked ? isn’t in the 3D wall." : `The ${n} holds marked ? aren’t in the 3D wall.`} It was probably
            hidden or blurred in the close-ups. You can plan without {n === 1 ? "it" : "them"}, or go back and change your picks.
          </p>
        </div>
        <button type="button" className="btn-xl glass-tint" style={{ height: 54 }} onClick={onPlan}>Plan without {n === 1 ? "it" : "them"}</button>
        <button type="button" className="btn-l glass-btn" onClick={onBack}>Change my picks</button>
      </section>
    </section>
  );
}
