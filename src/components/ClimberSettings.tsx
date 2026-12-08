import { useState } from "react";
import type { BodyProfile } from "../types";

/** Optional climber profile and search budget. Without a profile the planner uses its demo climber. */
export function ClimberSettings({ budget, onBudget, body, onBody }: {
  budget: number;
  onBudget: (b: number) => void;
  body: BodyProfile | null;
  onBody: (b: BodyProfile | null) => void;
}) {
  const [draft, setDraft] = useState({ height: "", span: "", weight: "", sex: "male" as "male" | "female" });
  const apply = (next: typeof draft) => {
    setDraft(next);
    const h = Number(next.height) / 100;
    const s = Number(next.span) / 100;
    const w = Number(next.weight);
    const valid = h >= 1 && h <= 2.4 && s >= 0.9 && s <= 2.7 && w >= 25 && w <= 200;
    // Leg length (floor to hip joint) is about 0.53 × height.
    onBody(valid ? { name: "climber", height_m: h, arm_span_m: s, leg_length_m: Math.round(h * 0.53 * 100) / 100, weight_kg: w, sex: next.sex } : null);
  };
  return (
    <details className="settings">
      <summary>Climber and search settings{body ? ` · ${Math.round(body.height_m * 100)} cm, ${body.weight_kg} kg` : " · demo climber"}</summary>
      <div className="grid">
        <label>Height (cm)<input inputMode="decimal" value={draft.height} onChange={(e) => apply({ ...draft, height: e.target.value })} placeholder="170" /></label>
        <label>Arm span (cm)<input inputMode="decimal" value={draft.span} onChange={(e) => apply({ ...draft, span: e.target.value })} placeholder="172" /></label>
        <label>Weight (kg)<input inputMode="decimal" value={draft.weight} onChange={(e) => apply({ ...draft, weight: e.target.value })} placeholder="68" /></label>
        <label>Sex
          <select value={draft.sex} onChange={(e) => apply({ ...draft, sex: e.target.value as "male" | "female" })}>
            <option value="male">male</option>
            <option value="female">female</option>
          </select>
        </label>
        <label>Search budget (states)
          <input type="number" min={1} max={500} value={budget} onChange={(e) => onBudget(Math.min(500, Math.max(1, Number(e.target.value) || 100)))} />
        </label>
      </div>
      <p className="muted small">Leave the body fields empty to use the planner's demo climber. A bigger budget searches longer (up to the planner's 5-minute limit).</p>
    </details>
  );
}
