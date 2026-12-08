import type { AnalysisStatus, FrontalPlannerInput } from "../types";
import { describeHold, type HoldBox } from "../scene";
import { isPhoto } from "../files";
import type { Selection } from "./HoldPicker";
import { Back, Warn } from "./Icons";
import { useHeight, Wall } from "./Wall";

/** "Linking picks to 3D": how many picked holds the 3D wall has, and the ones it doesn't. */
export function LinkScreen({ analysis, boxes, selection, link, onPlan, onBack, onAddCloseups }: {
  analysis: AnalysisStatus;
  boxes: HoldBox[];
  selection: Selection;
  link: FrontalPlannerInput;
  onPlan: () => void;
  onBack: () => void;
  onAddCloseups: (files: File[]) => void;
}) {
  const [sheetRef, sheetH] = useHeight<HTMLElement>();
  const missing = new Set(link.unmatched_frontal_hold_ids);
  const route = new Set(selection.holds);
  const { width, height } = analysis.image!;
  const n = missing.size;
  const routeBoxes = boxes.filter((b) => route.has(b.id));
  const first = routeBoxes.find((b) => missing.has(b.id));
  const what = n === 1 && first ? describeHold(first, routeBoxes) : null;
  return (
    <section className="screen">
      <Wall src={analysis.image_url!} width={width} height={height} padTop={0} padBottom={sheetH + 20}>
        {(k) => boxes.map((b) => {
          const cx = (b.x1 + b.x2) / 2, cy = (b.y1 + b.y2) / 2, rx = (b.x2 - b.x1) / 2 + 4 * k, ry = (b.y2 - b.y1) / 2 + 4 * k;
          if (!route.has(b.id)) return <ellipse key={b.id} cx={cx} cy={cy} rx={rx - 2 * k} ry={ry - 2 * k} fill="rgba(226,232,238,.6)" />;
          const miss = missing.has(b.id);
          return (
            <g key={b.id} className={`hold route${miss ? " missing" : ""}`}>
              <ellipse className="ring" cx={cx} cy={cy} rx={rx} ry={ry} vectorEffect="non-scaling-stroke" />
              {miss && (
                <g className="badge" transform={`translate(${cx + rx * 0.9} ${cy - ry * 0.9})`}>
                  <circle r={11 * k} fill="#FF8A3D" />
                  <text fontSize={13 * k} textAnchor="middle" dominantBaseline="central">?</text>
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
            {what ? `${what[0].toUpperCase()}${what.slice(1)} isn’t in the 3D wall. It was probably hidden in the close-ups.`
              : `${n} of your holds, marked ?, aren’t in the 3D wall. They were probably hidden in the close-ups.`}
          </p>
        </div>
        <button type="button" className="btn-xl glass-tint" style={{ height: 54 }} onClick={onPlan}>Plan without {n === 1 ? "it" : "them"}</button>
        <label className="btn-l glass-btn file-label" style={{ cursor: "pointer", background: "rgba(14,16,19,.72)" }}>
          Add close-ups of {n === 1 ? "that spot" : "those spots"}
          <input type="file" accept=".png,.jpg,.jpeg,image/png,image/jpeg" multiple aria-label="More close-up photos"
            onChange={(e) => { const files = Array.from(e.target.files ?? []).filter(isPhoto); e.target.value = ""; if (files.length) onAddCloseups(files); }} />
        </label>
      </section>
    </section>
  );
}
