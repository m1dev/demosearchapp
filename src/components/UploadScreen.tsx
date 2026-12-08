import { useEffect, useMemo, useState } from "react";
import { formatBytes, isPhoto, MAX_CLOSEUPS, MAX_UPLOAD_BYTES, MIN_CLOSEUPS } from "../files";
import { Arrow, Check, Close, Logo, Plus, Warn } from "./Icons";

function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

function Thumb({ file, onRemove }: { file: File; onRemove?: () => void }) {
  const url = useObjectUrl(file);
  return (
    <div className="thumb" title={`${file.name} · ${formatBytes(file.size)}`}>
      {url && <img src={url} alt="" />}
      {onRemove && <button type="button" className="x" aria-label={`Remove ${file.name}`} onClick={onRemove}><Close /></button>}
    </div>
  );
}

const ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg";
const SHOWN = 11;

export function UploadScreen({ frontal, closeups, onFrontal, onCloseups, onStart, busy, status, error }: {
  frontal: File | null;
  closeups: File[];
  onFrontal: (f: File | null) => void;
  onCloseups: (f: File[]) => void;
  onStart: () => void;
  busy: boolean;
  status: string | null;
  error: string | null;
}) {
  const [rejected, setRejected] = useState<string[]>([]);
  const frontalUrl = useObjectUrl(frontal);
  const total = useMemo(() => closeups.reduce((s, f) => s + f.size, 0), [closeups]);

  const split = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    setRejected(files.filter((f) => !isPhoto(f)).map((f) => f.name));
    return files.filter(isPhoto);
  };
  const addCloseups = (list: FileList | null) => {
    const seen = new Set(closeups.map((f) => `${f.name}:${f.size}`));
    onCloseups([...closeups, ...split(list).filter((f) => !seen.has(`${f.name}:${f.size}`))]);
  };

  const blocker = !frontal ? "Add the frontal photo"
    : closeups.length < MIN_CLOSEUPS ? `Add at least ${MIN_CLOSEUPS} close-ups`
    : closeups.length > MAX_CLOSEUPS ? `Remove ${closeups.length - MAX_CLOSEUPS} close-ups (max ${MAX_CLOSEUPS})`
    : total > MAX_UPLOAD_BYTES ? "Close-ups are over 200 MB" : null;

  return (
    <section className="screen">
      <div className={`backdrop${frontalUrl ? "" : " plain"}`} aria-hidden="true">{frontalUrl && <img src={frontalUrl} alt="" />}</div>
      <div className="screen scroll">
        <header className="top-bar">
          <div className="logo glass-btn"><Logo /><span>DeMo</span></div>
          <span className="chip glass-btn">Step 1 of 4</span>
        </header>
        <div className="hero">
          <h1>Scan a wall</h1>
          <p>One frontal photo and a set of close-ups. We find every hold, then you pick your route.</p>
        </div>
        <div className="body">
          <section className="glass light card frontal">
            <div className="thumb">
              {frontalUrl ? <img src={frontalUrl} alt="Frontal photo" /> : <Plus />}
            </div>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <h2>Frontal photo</h2>
                {frontal && <span className="tag">Added</span>}
              </div>
              <p className="small" style={{ color: "rgba(245,245,247,.78)" }}>Straight on, with every hold of your route in frame. PNG or JPEG.</p>
              {frontal && <p className="ok-line"><Check /> <span>{frontal.name}</span></p>}
              <label className={`file-label glass-btn btn-s${busy ? " btn-disabled" : ""}`} style={{ alignSelf: "flex-start", marginTop: "auto" }}>
                {frontal ? "Replace" : "Choose photo"}
                <input type="file" accept={ACCEPT} disabled={busy} aria-label="Frontal photo"
                  onChange={(e) => { onFrontal(split(e.target.files)[0] ?? frontal); e.target.value = ""; }} />
              </label>
            </div>
          </section>

          <section className="glass light card">
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
              <h2>Close-ups for 3D</h2>
              <span className="num" style={{ fontSize: 14, fontWeight: 600, color: closeups.length > MAX_CLOSEUPS ? "#FFA266" : undefined }}>
                {closeups.length}<span className="muted" style={{ fontWeight: 500 }}> / {MAX_CLOSEUPS}</span>
              </span>
            </div>
            <div className="bar" role="img" aria-label={`${closeups.length} of ${MAX_CLOSEUPS} close-ups added`}>
              <div style={{ width: `${Math.min(100, (closeups.length / MAX_CLOSEUPS) * 100)}%` }} />
            </div>
            <div className="grid4">
              {closeups.slice(0, SHOWN).map((f, i) => (
                <Thumb key={`${f.name}:${f.size}`} file={f} onRemove={busy ? undefined : () => onCloseups(closeups.filter((_, j) => j !== i))} />
              ))}
              {closeups.length > SHOWN && <div className="thumb num" style={{ fontSize: 15, fontWeight: 600 }}>+{closeups.length - SHOWN}</div>}
              <label className={`file-label glass-btn thumb add-tile${busy ? " btn-disabled" : ""}`} aria-label="Add close-up photos">
                <Plus />
                <input type="file" accept={ACCEPT} multiple disabled={busy} aria-label="Close-up photos"
                  onChange={(e) => { addCloseups(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
            <p className="small muted">
              Step along the wall so each photo overlaps the last by about two thirds. 20–40 photos of the same wall section works best.
              {closeups.length > 0 && ` ${formatBytes(total)} in all.`}
            </p>
            {closeups.length > 0 && !busy && (
              <button type="button" className="glass-btn btn-s" style={{ alignSelf: "flex-start" }} onClick={() => onCloseups([])}>Remove all</button>
            )}
          </section>

          {rejected.length > 0 && (
            <div className="warn-card"><Warn /><p>Skipped, not a PNG or JPEG: {rejected.join(", ")}</p></div>
          )}
          {error && <div className="error-card" role="alert"><Warn color="#FF8A8A" /><p>{error}</p></div>}
          <div style={{ flex: 1 }} />
        </div>
        <footer className="foot">
          {blocker && !busy ? (
            <button type="button" className="btn-xl btn-disabled" disabled>{blocker}</button>
          ) : (
            <button type="button" className="btn-xl glass-tint" disabled={busy} onClick={onStart}>
              {busy ? status ?? "Working…" : <>Find holds <Arrow /></>}
            </button>
          )}
          <p className="small muted" style={{ textAlign: "center", fontSize: 12 }}>
            {busy ? "Finding holds takes about 30 seconds. The close-ups upload right after." : "3D starts right after and keeps running while you pick."}
          </p>
        </footer>
      </div>
    </section>
  );
}
