import { useEffect, useMemo, useState } from "react";
import { formatBytes, isPhoto, mayDisplay, MAX_CLOSEUPS, MAX_UPLOAD_BYTES, MIN_CLOSEUPS } from "../files";

function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  const [broken, setBroken] = useState(!mayDisplay(file));
  useEffect(() => {
    if (broken) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, broken]);
  return (
    <figure className="thumb" title={`${file.name} · ${formatBytes(file.size)}`}>
      {url && !broken ? <img src={url} alt="" onError={() => setBroken(true)} /> : <div className="thumb-name">{file.name}</div>}
    </figure>
  );
}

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
  const total = useMemo(() => closeups.reduce((s, f) => s + f.size, 0), [closeups]);

  const pick = (list: FileList | null, multiple: boolean) => {
    const files = Array.from(list ?? []);
    const bad = files.filter((f) => !isPhoto(f)).map((f) => f.name);
    setRejected(bad);
    const good = files.filter(isPhoto);
    if (multiple) onCloseups(good);
    else onFrontal(good[0] ?? null);
  };

  const problems: string[] = [];
  if (!frontal) problems.push("Choose the frontal photo.");
  if (closeups.length < MIN_CLOSEUPS) problems.push(`Choose at least ${MIN_CLOSEUPS} close-ups (20–40 is best).`);
  if (closeups.length > MAX_CLOSEUPS) problems.push(`Choose at most ${MAX_CLOSEUPS} close-ups: the 3D step fails with more for now.`);
  if (total > MAX_UPLOAD_BYTES) problems.push(`The close-ups total ${formatBytes(total)}, over the 200 MB upload limit.`);

  return (
    <section className="screen upload">
      <h2>1. Upload photos of the wall</h2>
      <div className="field">
        <label htmlFor="frontal"><strong>Frontal photo</strong> · one photo, straight on, showing every hold of your route</label>
        <input id="frontal" type="file" accept="image/*" disabled={busy} onChange={(e) => pick(e.target.files, false)} />
        {frontal && <div className="thumbs"><Thumb file={frontal} /></div>}
      </div>
      <div className="field">
        <label htmlFor="closeups"><strong>Close-ups</strong> · 20–40 photos of the same wall section, taken while walking along it, each overlapping the last by about two thirds</label>
        <input id="closeups" type="file" accept="image/*" multiple disabled={busy} onChange={(e) => pick(e.target.files, true)} />
        {closeups.length > 0 && (
          <>
            <p className={closeups.length > MAX_CLOSEUPS ? "warn" : "muted"}>{closeups.length} photos · {formatBytes(total)}</p>
            <div className="thumbs">{closeups.map((f, i) => <Thumb key={`${f.name}-${i}`} file={f} />)}</div>
          </>
        )}
      </div>
      {rejected.length > 0 && <p className="warn">Skipped (not a .heic, .heif, .jpg, .jpeg, .png or .webp photo): {rejected.join(", ")}</p>}
      {!busy && problems.length > 0 && <ul className="muted">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" type="button" disabled={busy || problems.length > 0} onClick={onStart}>
        {busy ? status ?? "Working…" : "Find the holds"}
      </button>
      {busy && <p className="muted">Detecting holds on the frontal photo usually takes about 30 seconds. The close-ups upload as soon as it is done.</p>}
    </section>
  );
}
