import { useEffect, useMemo, useState } from "react";
import { formatBytes, isPhoto, MAX_CLOSEUPS, MAX_UPLOAD_BYTES, MIN_CLOSEUPS } from "../files";
import { hasGravityReading } from "../gravity";
import { Arrow, Check, Logo, Plus, Warn } from "./Icons";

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

function Tile({ file }: { file: File }) {
  const url = useObjectUrl(file);
  return <div className="thumb" title={`${file.name} · ${formatBytes(file.size)}`}>{url && <img src={url} alt="" />}</div>;
}

const ACCEPT = ".png,.jpg,.jpeg,image/png,image/jpeg";
const TILES = 7; // as in the design: seven photos and the add tile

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
  const [gravity, setGravity] = useState<boolean | null>(null);
  const frontalUrl = useObjectUrl(frontal);
  const total = useMemo(() => closeups.reduce((s, f) => s + f.size, 0), [closeups]);

  useEffect(() => {
    setGravity(null);
    if (frontal) void hasGravityReading(frontal).then(setGravity, () => setGravity(null));
  }, [frontal]);

  const split = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    setRejected(files.filter((f) => !isPhoto(f)).map((f) => f.name));
    return files.filter(isPhoto);
  };
  const addCloseups = (list: FileList | null) => {
    const seen = new Set(closeups.map((f) => `${f.name}:${f.size}`));
    onCloseups([...closeups, ...split(list).filter((f) => !seen.has(`${f.name}:${f.size}`))]);
  };

  const over = closeups.length > MAX_CLOSEUPS;
  const blocker = !frontal ? "Add the frontal photo to continue."
    : closeups.length < MIN_CLOSEUPS ? `Add at least ${MIN_CLOSEUPS} close-ups to continue (20–40 is best).`
    : over ? `That’s ${closeups.length} close-ups: the 3D step takes at most ${MAX_CLOSEUPS}.`
    : total > MAX_UPLOAD_BYTES ? `The close-ups total ${formatBytes(total)}, over the 200 MB limit.` : null;

  return (
    <section className="screen">
      <div className={`backdrop${frontalUrl ? "" : " plain"}`} aria-hidden="true">{frontalUrl && <img src={frontalUrl} alt="" />}</div>
      <div className="screen scroll light-ui">
        <header className="top-bar" style={{ paddingLeft: 14, paddingRight: 14, paddingTop: 14 }}>
          <div className="logo glass-btn"><Logo /><span>DeMo</span></div>
          <span className="chip glass-btn">Step 1 of 4</span>
        </header>
        <div className="hero" style={{ paddingTop: 26 }}>
          <h1>Scan a wall</h1>
          <p>One frontal photo and a set of close-ups. We find every hold, then you pick your route.</p>
        </div>
        <div className="body" style={{ paddingTop: 22, gap: 12 }}>
          <section className="glass card frontal">
            <div className="thumb">{frontalUrl ? <img src={frontalUrl} alt="Frontal photo" /> : <span className="add-tile"><Plus /></span>}</div>
            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <h2>Frontal photo</h2>
                {frontal && <span className="tag">Added</span>}
              </div>
              <p style={{ fontSize: 14, lineHeight: 1.4, color: "rgba(245,245,247,.78)" }}>Straight on, with every hold of your route in frame.</p>
              {frontal && gravity === true && <p className="ok-line" style={{ marginTop: "auto" }}><Check /> <span>Tilt reading found: up is automatic</span></p>}
              {frontal && gravity === false && <p className="ok-line" style={{ marginTop: "auto", color: "#FFC59E" }}><span>No tilt reading: use an iPhone photo if 3D can’t find up</span></p>}
              <label className="file-label glass-btn btn-s" style={{ alignSelf: "flex-start", marginTop: 2, height: 32, padding: "0 14px", fontSize: 13 }}>
                {frontal ? "Replace" : "Choose photo"}
                <input type="file" accept={ACCEPT} disabled={busy} aria-label="Frontal photo"
                  onChange={(e) => { onFrontal(split(e.target.files)[0] ?? frontal); e.target.value = ""; }} />
              </label>
            </div>
          </section>

          <section className="glass card">
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
              <h2>Close-ups for 3D</h2>
              <span className="num" style={{ fontSize: 14, fontWeight: 600, color: over ? "#FFA266" : undefined }}>
                {closeups.length}<span style={{ color: "rgba(245,245,247,.6)", fontWeight: 500 }}> / {MAX_CLOSEUPS}</span>
              </span>
            </div>
            <div className="bar" role="img" aria-label={`${closeups.length} of ${MAX_CLOSEUPS} close-ups added`}>
              <div style={{ width: `${Math.min(100, (closeups.length / MAX_CLOSEUPS) * 100)}%` }} />
            </div>
            <div className="grid4">
              {closeups.slice(0, TILES).map((f) => <Tile key={`${f.name}:${f.size}`} file={f} />)}
              <label className="file-label glass-btn thumb add-tile" aria-label="Add close-up photos">
                <Plus />
                <input type="file" accept={ACCEPT} multiple disabled={busy} aria-label="Close-up photos"
                  onChange={(e) => { addCloseups(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
            <p style={{ fontSize: 13, lineHeight: 1.4, color: "rgba(245,245,247,.7)" }}>
              Step along the wall so each photo overlaps the last.
              {closeups.length > 0 && !busy && <> <button type="button" className="text-btn" onClick={() => onCloseups([])}>Start over</button></>}
            </p>
          </section>

          {rejected.length > 0 && <div className="warn-card"><Warn /><p>Skipped, not a PNG or JPEG: {rejected.join(", ")}</p></div>}
          {error && <div className="error-card" role="alert"><Warn color="#FF8A8A" /><p>{error}</p></div>}
          <div style={{ flex: 1 }} />
        </div>
        <footer className="foot">
          <button type="button" className="btn-xl glass-tint" disabled={busy || !!blocker} onClick={onStart}>
            {busy ? status ?? "Working…" : <>Find holds <Arrow /></>}
          </button>
          <p style={{ textAlign: "center", fontSize: 12, color: blocker && !busy ? "#FFC59E" : "rgba(245,245,247,.72)" }}>
            {busy ? "Finding holds takes about 30 seconds." : blocker ?? "3D starts now and keeps running while you pick."}
          </p>
        </footer>
      </div>
    </section>
  );
}
