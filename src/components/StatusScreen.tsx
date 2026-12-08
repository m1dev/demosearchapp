import type { ReactNode } from "react";
import { Back, Check, Warn } from "./Icons";

export interface Stage {
  title: string;
  sub?: string;
  meta?: string;
  state: "done" | "active" | "todo" | "failed";
}

/** A progress screen in the design's "Building 3D" layout: ring, current step, list of stages. */
export function StatusScreen({ backdrop, step, title, lead, ring, ringTitle, ringSub, stages, error, onBack, footer }: {
  backdrop: string | null;
  step: string;
  title: string;
  lead: string;
  ring: { percent: number | null; label: string };
  ringTitle: string;
  ringSub: string;
  stages: Stage[];
  error: string | null;
  onBack: () => void;
  footer: ReactNode;
}) {
  const spin = ring.percent === null;
  const style = spin ? undefined : { background: `conic-gradient(#5CC8FF 0 ${ring.percent}%, rgba(255,255,255,.14) ${ring.percent}% 100%)` };
  return (
    <section className="screen">
      <div className={`backdrop${backdrop ? "" : " plain"}`} aria-hidden="true">{backdrop && <img src={backdrop} alt="" />}</div>
      <div className="screen scroll">
        <header className="top-bar">
          <button type="button" className="glass-btn icon-btn" aria-label="Back to route picking" onClick={onBack}><Back /></button>
          <span className="chip glass-btn">{step}</span>
        </header>
        <div className="hero">
          <h1>{title}</h1>
          <p>{lead}</p>
        </div>
        <div className="body">
          <section className="glass light card" style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
            <div className={`ring${spin ? " spin" : ""}`} style={style} role="img" aria-label={ring.label}>
              <div>{spin ? "" : `${Math.round(ring.percent!)}%`}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
              <span style={{ fontSize: 17, fontWeight: 600 }}>{ringTitle}</span>
              <span className="small muted">{ringSub}</span>
            </div>
          </section>
          <ol className="glass light stages">
            {stages.map((s) => (
              <li key={s.title} className={s.state}>
                <span className="mark">{s.state === "done" && <Check />}{s.state === "failed" && "!"}</span>
                <div className="text">
                  <div className="title"><span>{s.title}</span>{s.meta && <span className="meta">{s.meta}</span>}</div>
                  {s.sub && <span className="sub">{s.sub}</span>}
                </div>
              </li>
            ))}
          </ol>
          {error && <div className="error-card" role="alert"><Warn color="#FF8A8A" /><p>{error}</p></div>}
          <div style={{ flex: 1 }} />
        </div>
        <footer className="foot">{footer}</footer>
      </div>
    </section>
  );
}
