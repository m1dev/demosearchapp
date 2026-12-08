export interface Step {
  label: string;
  state: "waiting" | "active" | "done" | "failed";
  detail?: string;
}

export function ProgressScreen({ steps, error, onBack, onRetry3d }: {
  steps: Step[];
  error: string | null;
  onBack: () => void;
  onRetry3d?: () => void;
}) {
  return (
    <section className="screen progress">
      <h2>3. Planning</h2>
      <ol className="steps">
        {steps.map((s) => (
          <li key={s.label} className={`step ${s.state}`}>
            <span className="dot" aria-hidden>{s.state === "done" ? "✓" : s.state === "failed" ? "✕" : s.state === "active" ? "" : "○"}</span>
            <span className="label">{s.label}</span>
            {s.detail && <span className="detail">{s.detail}</span>}
          </li>
        ))}
      </ol>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button type="button" onClick={onBack}>Back to the hold picker</button>
        {onRetry3d && <button type="button" onClick={onRetry3d}>Upload the close-ups again</button>}
      </div>
    </section>
  );
}
