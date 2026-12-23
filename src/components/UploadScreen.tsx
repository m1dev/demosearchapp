// Step 1: the frontal photo and the close-ups. Photos are HEIC, HEIF, JPEG, PNG or WebP, checked by
// file extension. Any number of close-ups can be added; at most 48, spread evenly, go to 3D.
import { useEffect, useMemo, useState } from "react";
import { closeupsToSend, formatBytes, isPhoto, mayDisplay, MAX_CLOSEUPS, MAX_UPLOAD_BYTES, MIN_CLOSEUPS, PHOTO_ACCEPT } from "../files";
import { hasGravityReading } from "../gravity";
import { Arrow, Back, Check, Logo, Plus, Warn } from "./Icons";

/**
 * An object URL to preview a photo, revoked when the photo changes.
 *
 * @param file - The photo, or null.
 * @returns The URL, or null without a photo or for a photo this browser can't display (HEIC in Chrome).
 */
function useObjectUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file || !mayDisplay(file)) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}

/**
 * A photo's preview, or its file name when the browser can't display it.
 *
 * @param props.file - The photo.
 * @returns The tile.
 */
function Tile({ file }: { file: File }) {
  const url = useObjectUrl(file);
  return <div className="thumb" title={`${file.name} · ${formatBytes(file.size)}`}>{url ? <img src={url} alt="" /> : <FileName file={file} />}</div>;
}

/**
 * The file name in place of a preview, for HEIC in Chrome, Edge and Firefox.
 *
 * @param props.file - The photo.
 * @returns The name, small and wrapped.
 */
function FileName({ file }: { file: File }) {
  return <span style={{ fontSize: 11, lineHeight: 1.25, padding: 6, textAlign: "center", wordBreak: "break-all", color: "rgba(245,245,247,.8)" }}>{file.name}</span>;
}

const TILES = 7; // as in the design: seven photos and the add tile

/**
 * The upload screen: the frontal photo, the close-ups, and "Find holds".
 *
 * @param props.frontal - The frontal photo, or null.
 * @param props.closeups - Every close-up added so far (any number; 48 at most are sent).
 * @param props.onFrontal - Sets the frontal photo.
 * @param props.onCloseups - Sets the close-ups.
 * @param props.onStart - Starts the 2D analysis, then 3D.
 * @param props.busy - True while the 2D analysis runs.
 * @param props.status - The progress line while busy.
 * @param props.error - The last error, or null.
 * @param props.onBack - Back to the stored routes.
 * @returns The screen.
 */
export function UploadScreen({ frontal, closeups, onFrontal, onCloseups, onStart, busy, status, error, onBack }: {
  frontal: File | null;
  closeups: File[];
  onFrontal: (f: File | null) => void;
  onCloseups: (f: File[]) => void;
  onStart: () => void;
  busy: boolean;
  status: string | null;
  error: string | null;
  onBack: () => void;
}) {
  const [rejected, setRejected] = useState<string[]>([]);
  const [gravity, setGravity] = useState<boolean | null>(null);
  const frontalUrl = useObjectUrl(frontal);
  const sent = useMemo(() => closeupsToSend(closeups), [closeups]);
  const total = useMemo(() => sent.reduce((s, f) => s + f.size, 0), [sent]);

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
    : total > MAX_UPLOAD_BYTES ? `The close-ups total ${formatBytes(total)}, over the 200 MB limit.` : null;

  return (
    <section className="screen">
      <div className={`backdrop${frontalUrl ? "" : " plain"}`} aria-hidden="true">{frontalUrl && <img src={frontalUrl} alt="" />}</div>
      <div className="screen scroll light-ui">
        <header className="top-bar" style={{ paddingLeft: 14, paddingRight: 14, paddingTop: 14 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="glass-btn icon-btn" aria-label="Back to your routes" onClick={onBack} disabled={busy}><Back /></button>
            <div className="logo glass-btn"><Logo /><span>DeMo</span></div>
          </div>
          <span className="chip glass-btn">Step 1 of 4</span>
        </header>
        <div className="hero" style={{ paddingTop: 26 }}>
          <h1>Scan a wall</h1>
          <p>One frontal photo and a set of close-ups. We find every hold, then you pick your route.</p>
        </div>
        <div className="body" style={{ paddingTop: 22, gap: 12 }}>
          <section className="glass card frontal">
            <div className="thumb">{frontalUrl ? <img src={frontalUrl} alt="Frontal photo" /> : frontal ? <FileName file={frontal} /> : <span className="add-tile"><Plus /></span>}</div>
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
                <input type="file" accept={PHOTO_ACCEPT} disabled={busy} aria-label="Frontal photo"
                  onChange={(e) => { onFrontal(split(e.target.files)[0] ?? frontal); e.target.value = ""; }} />
              </label>
            </div>
          </section>

          <section className="glass card">
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
              <h2>Close-ups for 3D</h2>
              <span className="num" style={{ fontSize: 14, fontWeight: 600 }}>
                {closeups.length}<span style={{ color: "rgba(245,245,247,.6)", fontWeight: 500 }}>{over ? ` · ${MAX_CLOSEUPS} used` : ` / ${MAX_CLOSEUPS}`}</span>
              </span>
            </div>
            <div className="bar" role="img" aria-label={`${closeups.length} of ${MAX_CLOSEUPS} close-ups added`}>
              <div style={{ width: `${Math.min(100, (closeups.length / MAX_CLOSEUPS) * 100)}%` }} />
            </div>
            <div className="grid4">
              {closeups.slice(0, TILES).map((f) => <Tile key={`${f.name}:${f.size}`} file={f} />)}
              <label className="file-label glass-btn thumb add-tile" aria-label="Add close-up photos">
                <Plus />
                <input type="file" accept={PHOTO_ACCEPT} multiple disabled={busy} aria-label="Close-up photos"
                  onChange={(e) => { addCloseups(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
            <p style={{ fontSize: 13, lineHeight: 1.4, color: "rgba(245,245,247,.7)" }}>
              Step along the wall so each photo overlaps the last.
              {over && ` 3D uses ${MAX_CLOSEUPS} of your ${closeups.length}, spread evenly along the wall.`}
              {closeups.length > 0 && !busy && <> <button type="button" className="text-btn" onClick={() => onCloseups([])}>Start over</button></>}
            </p>
          </section>

          {rejected.length > 0 && <div className="warn-card"><Warn /><p>Skipped, not a HEIC, JPEG, PNG or WebP photo: {rejected.join(", ")}</p></div>}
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
