// The start screen: the routes stored on this computer, each ready to plan again without scanning,
// and "New route" for a new frontal photo and close-ups. Every card shows its upload date, because
// gyms reset their holds about once a month. Dates and times are in Eastern Time (src/routeTime.ts).
import { useCallback, useEffect, useState } from "react";
import { deleteRoute, listRoutes, type LibraryStatus, type RouteSummary } from "../library";
import { uploadAgeDays, uploadDateTime } from "../routeTime";
import { Logo, Plus, Trash, Warn } from "./Icons";

/** Days after which a card warns that the gym may have reset the holds. */
const STALE_DAYS = 30;

/**
 * One stored route: thumbnail, name, grade, colour, gym and wall, upload date, and delete.
 *
 * @param props.route - The route.
 * @param props.busy - True while this route is opening.
 * @param props.disabled - True while another route is opening.
 * @param props.onOpen - Opens the route for planning.
 * @param props.onDelete - Deletes it after the climber confirms.
 * @returns The card.
 */
function RouteCard({ route, busy, disabled, onOpen, onDelete }: {
  route: RouteSummary;
  busy: boolean;
  disabled: boolean;
  onOpen: () => void;
  onDelete: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = uploadAgeDays(route.uploaded_at);
  const where = [route.gym, route.wall].filter(Boolean).join(" · ");

  const remove = async () => {
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
    } catch (e) {
      setError((e as Error).message);
      setDeleting(false);
    }
  };

  return (
    <li className="glass card route-card">
      <div className="route-row">
        <button type="button" className="route-open" onClick={onOpen} disabled={disabled || deleting} aria-label={`Plan ${route.name}`}>
          <span className="thumb route-thumb"><img src={route.thumb_url} alt="" loading="lazy" /></span>
          <span className="route-info">
            <span className="route-title"><span className="route-name">{route.name}</span>{route.grade && <span className="tag">{route.grade}</span>}</span>
            <span className="small route-line">
              {route.color && <><span className="swatch" style={{ background: route.color }} />{route.color} · </>}{route.hold_count} holds
            </span>
            {where && <span className="small muted route-line">{where}</span>}
            <span className="small muted route-line">Uploaded {uploadDateTime(route.uploaded_at)}{route.uploaded_by ? ` by ${route.uploaded_by}` : ""}</span>
            {busy && <span className="small route-line" style={{ color: "var(--lime)" }}>Opening…</span>}
          </span>
        </button>
        <button type="button" className="glass-btn icon-btn" aria-label={`Delete ${route.name}`} onClick={() => setConfirming(true)}
          disabled={deleting || confirming}><Trash /></button>
      </div>
      {days > STALE_DAYS && (
        <p className="small stale-line"><Warn /> Over a month old: the gym may have reset these holds.</p>
      )}
      {confirming && (
        <div className="confirm-row" role="alertdialog" aria-label={`Delete ${route.name}?`}>
          <p className="small">Delete “{route.name}”? Its photos, route JSON and 3D wall are removed from this computer.</p>
          <div className="two">
            <button type="button" className="btn-l glass-btn dark-fill" onClick={() => setConfirming(false)} disabled={deleting}>Cancel</button>
            <button type="button" className="btn-l danger" onClick={remove} disabled={deleting}>{deleting ? "Deleting…" : "Delete"}</button>
          </div>
        </div>
      )}
      {error && <div className="error-card" role="alert"><Warn color="#FF8A8A" /><p>{error}</p></div>}
    </li>
  );
}

/**
 * The start screen.
 *
 * @param props.status - Whether new routes can be saved here, or null while unknown.
 * @param props.onNew - Starts a new route (the upload screen).
 * @param props.onOpen - Opens a stored route for planning; rejects with a readable error.
 * @returns The screen.
 */
export function StartScreen({ status, onNew, onOpen }: {
  status: LibraryStatus | null;
  onNew: () => void;
  onOpen: (id: string) => Promise<void>;
}) {
  const [routes, setRoutes] = useState<RouteSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRoutes(await listRoutes());
    } catch (e) {
      setError((e as Error).message);
      setRoutes([]);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const open = async (id: string) => {
    setOpening(id);
    setError(null);
    try {
      await onOpen(id);
    } catch (e) {
      setError((e as Error).message);
      setOpening(null);
    }
  };

  return (
    <section className="screen">
      <div className="backdrop plain" aria-hidden="true" />
      <div className="screen scroll light-ui">
        <header className="top-bar" style={{ paddingLeft: 14, paddingRight: 14, paddingTop: 14 }}>
          <div className="logo glass-btn"><Logo /><span>DeMo</span></div>
        </header>
        <div className="hero" style={{ paddingTop: 26 }}>
          <h1>Your routes</h1>
          <p>Plan a stored route again in a minute, or scan a new one.</p>
        </div>
        <div className="body" style={{ paddingTop: 22, gap: 12 }}>
          <button type="button" className="btn-xl glass-tint" onClick={onNew}><Plus size={20} /> New route</button>
          {status && !status.saving && status.reason && <div className="info-card">{status.reason} New routes can still be planned.</div>}
          {error && <div className="error-card" role="alert"><Warn color="#FF8A8A" /><p>{error}</p></div>}
          {routes === null && <p className="small muted" style={{ textAlign: "center" }}>Loading your routes…</p>}
          {routes?.length === 0 && !error && (
            <section className="glass card">
              <h2>No routes yet</h2>
              <p className="small muted">Scan a route with “New route”. It is kept here with its photos, route JSON and 3D wall, so you can plan it again later without scanning.</p>
            </section>
          )}
          {!!routes?.length && (
            <ul className="route-list" aria-label="Stored routes">
              {routes.map((r) => (
                <RouteCard key={r.id} route={r} busy={opening === r.id} disabled={opening !== null} onOpen={() => void open(r.id)}
                  onDelete={async () => {
                    await deleteRoute(r.id);
                    setRoutes((list) => list?.filter((x) => x.id !== r.id) ?? null);
                  }} />
              ))}
            </ul>
          )}
          <div style={{ flex: 1 }} />
        </div>
        {!!routes?.length && (
          <footer className="foot">
            <p className="small muted" style={{ textAlign: "center" }}>Tap a route to plan it with its stored hold features. No scanning needed.</p>
          </footer>
        )}
      </div>
    </section>
  );
}
